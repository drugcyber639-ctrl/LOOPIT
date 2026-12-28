import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { pool } from "./db.js";

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is required");
}

const databaseHost = new URL(process.env.DATABASE_URL).hostname.toLowerCase();
const isSupabaseHost = databaseHost.endsWith(".supabase.co") || databaseHost.endsWith(".supabase.com");
if (isSupabaseHost && process.env.ALLOW_REMOTE_MIGRATIONS !== "true") {
  throw new Error(
    "Refusing to run migrations against Supabase. Review the remote schema and backup first, then set ALLOW_REMOTE_MIGRATIONS=true only after explicit approval."
  );
}

const migrationPath = path.resolve(process.cwd(), "migrations");
const files = fs.readdirSync(migrationPath).filter((file) => file.endsWith(".sql")).sort();
const migrations = files.map((file) => {
  const sql = fs.readFileSync(path.join(migrationPath, file), "utf8");
  const checksum = createHash("sha256").update(sql).digest("hex");
  return { file, sql, checksum };
});

// Optional exact allowlist for an explicitly approved, isolated migration.
// Without MIGRATION_FILES, the normal behavior remains all pending migrations
// in lexical order. Never infer an allowlist from a partial or invalid value.
const migrationFilesSetting = process.env.MIGRATION_FILES;
const selectedMigrations = (() => {
  if (migrationFilesSetting === undefined) return migrations;
  const requested = migrationFilesSetting.split(",").map((file) => file.trim());
  if (requested.some((file) => !file || path.basename(file) !== file || !file.endsWith(".sql"))) {
    throw new Error("MIGRATION_FILES must be a comma-separated list of exact .sql filenames");
  }
  if (new Set(requested).size !== requested.length) {
    throw new Error("MIGRATION_FILES must not contain duplicate filenames");
  }
  const requestedSet = new Set(requested);
  const selected = migrations.filter(({ file }) => requestedSet.has(file));
  const missing = requested.filter((file) => !migrations.some((migration) => migration.file === file));
  if (missing.length > 0) throw new Error(`Unknown migration file(s): ${missing.join(", ")}`);
  return selected;
})();
if (migrationFilesSetting !== undefined) {
  console.log(`Applying only explicitly selected migrations: ${selectedMigrations.map(({ file }) => file).join(", ")}`);
}

let client;
let transactionStarted = false;
try {
  client = await pool.connect();

  // Transaction-scoped advisory locks are retained by PostgreSQL transaction
  // poolers (including Supabase transaction mode). Session-scoped advisory
  // locks are not safe through a transaction pooler.
  await client.query("BEGIN");
  transactionStarted = true;
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", ["loopit:migrations"]);

  const trackedTable = await client.query("SELECT to_regclass('public.loopit_schema_migrations') IS NOT NULL AS tracking_table_exists");
  const migrationTables = [...new Set(migrations.flatMap(({ sql }) => {
    const names = [];
    for (const match of sql.matchAll(/^\s*(?:CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS|ALTER\s+TABLE)\s+([a-zA-Z_][a-zA-Z0-9_]*)/gim)) {
      names.push(match[1]);
    }
    return names;
  }))];

  const historyCount = trackedTable.rows[0].tracking_table_exists
    ? await client.query("SELECT COUNT(*)::int AS count FROM public.loopit_schema_migrations")
    : { rows: [{ count: 0 }] };
  if (historyCount.rows[0].count === 0) {
    const existing = await client.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name=ANY($1::text[])
       ORDER BY table_name`,
      [migrationTables]
    );
    if (existing.rows.length > 0) {
      throw new Error(
        `Existing LOOPIT tables have no migration history (${existing.rows.map((row) => row.table_name).join(", ")}). Refusing to adopt or alter them automatically; establish a reviewed baseline first.`
      );
    }
  }

  await client.query(`
    CREATE TABLE IF NOT EXISTS public.loopit_schema_migrations (
      filename TEXT PRIMARY KEY,
      checksum TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await client.query("ALTER TABLE public.loopit_schema_migrations ENABLE ROW LEVEL SECURITY");
  await client.query("REVOKE ALL ON TABLE public.loopit_schema_migrations FROM PUBLIC");
  await client.query(`
    DO $$
    BEGIN
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        REVOKE ALL ON TABLE public.loopit_schema_migrations FROM anon;
      END IF;
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        REVOKE ALL ON TABLE public.loopit_schema_migrations FROM authenticated;
      END IF;
    END;
    $$;
  `);

  for (const migration of selectedMigrations) {
    const recorded = await client.query(
      "SELECT checksum FROM public.loopit_schema_migrations WHERE filename=$1",
      [migration.file]
    );
    if (recorded.rows[0]) {
      if (recorded.rows[0].checksum !== migration.checksum) {
        throw new Error(`Applied migration ${migration.file} has changed. Create a new forward-only migration instead of editing it.`);
      }
      console.log(`Skipped ${migration.file} (already applied)`);
      continue;
    }

    // The outer transaction owns the advisory lock. Savepoints preserve a
    // clear per-migration failure boundary without releasing that lock.
    await client.query("SAVEPOINT loopit_migration_apply");
    try {
      await client.query(migration.sql);
      await client.query(
        "INSERT INTO public.loopit_schema_migrations (filename,checksum) VALUES ($1,$2)",
        [migration.file, migration.checksum]
      );
      await client.query("RELEASE SAVEPOINT loopit_migration_apply");
      console.log(`Applied ${migration.file}`);
    } catch (error) {
      await client.query("ROLLBACK TO SAVEPOINT loopit_migration_apply").catch(() => {});
      throw new Error(`Migration ${migration.file} failed; its transaction was rolled back.`, { cause: error });
    }
  }

  await client.query("COMMIT");
  transactionStarted = false;
} catch (error) {
  if (client && transactionStarted) {
    await client.query("ROLLBACK").catch(() => {});
    transactionStarted = false;
  }
  throw error;
} finally {
  client?.release();
  await pool.end();
}

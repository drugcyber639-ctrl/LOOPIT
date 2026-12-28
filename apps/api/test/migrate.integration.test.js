import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import test, { after, before } from "node:test";

const databaseUrl = process.env.MIGRATION_TEST_DATABASE_URL;
const parsedUrl = databaseUrl ? new URL(databaseUrl) : null;
const databaseName = parsedUrl?.pathname.replace(/^\//, "");
const safeLocalHost = parsedUrl && ["localhost", "127.0.0.1", "::1"].includes(parsedUrl.hostname);
const explicitlyNamedTestDatabase = databaseName?.endsWith("_test") === true;
const enabled = Boolean(databaseUrl && safeLocalHost && explicitlyNamedTestDatabase);
const skipReason = "Set MIGRATION_TEST_DATABASE_URL to a disposable local PostgreSQL database whose name ends in _test.";
const runnerPath = fileURLToPath(new URL("../src/migrate.js", import.meta.url));
const apiRoot = path.resolve(path.dirname(runnerPath), "..");
let adminPool;

before(() => {
  if (enabled) adminPool = new pg.Pool({ connectionString: databaseUrl, max: 4 });
});

after(async () => {
  await adminPool?.end();
});

async function resetPublicSchema() {
  assert.ok(enabled, skipReason);
  await adminPool.query("DROP SCHEMA IF EXISTS public CASCADE");
  await adminPool.query("CREATE SCHEMA public");
  await adminPool.query("GRANT ALL ON SCHEMA public TO postgres");
  await adminPool.query("GRANT ALL ON SCHEMA public TO public");
}

async function makeWorkspace(migrations) {
  const root = await mkdtemp(path.join(os.tmpdir(), "loopit-migration-test-"));
  const migrationDir = path.join(root, "migrations");
  await mkdir(migrationDir);
  for (const [filename, sql] of Object.entries(migrations)) {
    await writeFile(path.join(migrationDir, filename), sql, "utf8");
  }
  return { root, migrationDir };
}

function runMigration(root) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [runnerPath], {
      cwd: root,
      env: {
        ...process.env,
        DATABASE_URL: databaseUrl,
        ALLOW_REMOTE_MIGRATIONS: "false"
      },
      stdio: ["ignore", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
    child.on("close", (code) => resolve({ code, stdout, stderr }));
    child.on("error", (error) => resolve({ code: -1, stdout, stderr: String(error) }));
  });
}

const migrationTests = { skip: enabled ? false : skipReason, concurrency: false };

test("serializes concurrent migration runners and applies each migration once", migrationTests, async () => {
  await resetPublicSchema();
  const workspace = await makeWorkspace({
    "001_first.sql": "CREATE TABLE migration_first (id integer PRIMARY KEY);",
    "002_second.sql": "CREATE TABLE migration_second (id integer PRIMARY KEY);"
  });
  try {
    const results = await Promise.all([runMigration(workspace.root), runMigration(workspace.root)]);
    assert.deepEqual(results.map(({ code }) => code), [0, 0], results.map((r) => r.stderr).join("\n"));
    const applied = await adminPool.query("SELECT filename FROM public.loopit_schema_migrations ORDER BY filename");
    assert.deepEqual(applied.rows.map(({ filename }) => filename), ["001_first.sql", "002_second.sql"]);
    const tables = await adminPool.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name=ANY($1::text[]) ORDER BY table_name",
      [["migration_first", "migration_second"]]
    );
    assert.equal(tables.rowCount, 2);
  } finally {
    await rm(workspace.root, { recursive: true, force: true });
  }
});

test("is idempotent on repeat runs", migrationTests, async () => {
  await resetPublicSchema();
  const workspace = await makeWorkspace({
    "001_once.sql": "CREATE TABLE migration_once (id integer PRIMARY KEY);"
  });
  try {
    assert.equal((await runMigration(workspace.root)).code, 0);
    const second = await runMigration(workspace.root);
    assert.equal(second.code, 0, second.stderr);
    assert.match(second.stdout, /Skipped 001_once.sql/);
    const count = await adminPool.query("SELECT COUNT(*)::int AS count FROM public.loopit_schema_migrations");
    assert.equal(count.rows[0].count, 1);
  } finally {
    await rm(workspace.root, { recursive: true, force: true });
  }
});

test("rolls back the complete migration batch when a later migration fails", migrationTests, async () => {
  await resetPublicSchema();
  const workspace = await makeWorkspace({
    "001_good.sql": "CREATE TABLE migration_should_rollback (id integer PRIMARY KEY);",
    "002_bad.sql": "THIS IS NOT VALID SQL;"
  });
  try {
    const result = await runMigration(workspace.root);
    assert.notEqual(result.code, 0);
    const table = await adminPool.query("SELECT to_regclass('public.migration_should_rollback') AS name");
    assert.equal(table.rows[0].name, null);
    const tracking = await adminPool.query("SELECT to_regclass('public.loopit_schema_migrations') AS name");
    assert.equal(tracking.rows[0].name, null);
  } finally {
    await rm(workspace.root, { recursive: true, force: true });
  }
});

test("rejects checksum drift after a migration has been applied", migrationTests, async () => {
  await resetPublicSchema();
  const workspace = await makeWorkspace({
    "001_checksum.sql": "CREATE TABLE migration_checksum (id integer PRIMARY KEY);"
  });
  try {
    assert.equal((await runMigration(workspace.root)).code, 0);
    await writeFile(path.join(workspace.migrationDir, "001_checksum.sql"),
      "CREATE TABLE migration_checksum (id integer PRIMARY KEY, changed text);", "utf8");
    const result = await runMigration(workspace.root);
    assert.notEqual(result.code, 0);
    assert.match(result.stderr, /has changed/);
    const columns = await adminPool.query(
      "SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='migration_checksum'"
    );
    assert.deepEqual(columns.rows.map(({ column_name }) => column_name), ["id"]);
  } finally {
    await rm(workspace.root, { recursive: true, force: true });
  }
});

test("refuses to adopt an existing application table without migration history", migrationTests, async () => {
  await resetPublicSchema();
  await adminPool.query("CREATE TABLE users (id uuid PRIMARY KEY)");
  const workspace = await makeWorkspace({
    "001_users.sql": "CREATE TABLE IF NOT EXISTS users (id uuid PRIMARY KEY, email text);"
  });
  try {
    const result = await runMigration(workspace.root);
    assert.notEqual(result.code, 0);
    assert.match(result.stderr, /no migration history/);
    const columns = await adminPool.query(
      "SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='users'"
    );
    assert.deepEqual(columns.rows.map(({ column_name }) => column_name), ["id"]);
  } finally {
    await rm(workspace.root, { recursive: true, force: true });
  }
});

test("does not require session-level state to hold the migration lock", migrationTests, async () => {
  const source = await readFile(runnerPath, "utf8");
  assert.match(source, /pg_advisory_xact_lock/);
  assert.doesNotMatch(source, /pg_advisory_lock\(/);
});


test("MIGRATION_FILES applies 004 alone while 003 remains pending", migrationTests, async () => {
  const databaseName = `loopit_migration_allowlist_test_${process.pid}`;
  await adminPool.query(`CREATE DATABASE ${databaseName}`);
  const target = new URL(databaseUrl);
  target.pathname = `/${databaseName}`;
  const targetUrl = target.toString();
  try {
    const setup = new pg.Client({ connectionString: targetUrl });
    await setup.connect();
    try {
      await setup.query(`
        CREATE TABLE public.loopit_schema_migrations (
          filename TEXT PRIMARY KEY,
          checksum TEXT NOT NULL,
          applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      for (const filename of ["001_init.sql", "002_security_ledger.sql"]) {
        const sql = await readFile(new URL(`../migrations/${filename}`, import.meta.url), "utf8");
        const checksum = createHash("sha256").update(sql).digest("hex");
        await setup.query(
          "INSERT INTO public.loopit_schema_migrations (filename,checksum) VALUES ($1,$2)",
          [filename, checksum]
        );
      }
    } finally {
      await setup.end();
    }

    const run = await new Promise((resolve) => {
      const child = spawn(process.execPath, [runnerPath], {
        cwd: apiRoot,
        env: {
          ...process.env,
          DATABASE_URL: targetUrl,
          ALLOW_REMOTE_MIGRATIONS: "false",
          MIGRATION_FILES: "004_shared_rate_limits.sql"
        },
        stdio: ["ignore", "pipe", "pipe"]
      });
      let stdout = "";
      let stderr = "";
      child.stdout.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
      child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
      child.on("close", (code) => resolve({ code, stdout, stderr }));
      child.on("error", (error) => resolve({ code: -1, stdout, stderr: String(error) }));
    });
    assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}`);

    const verify = new pg.Client({ connectionString: targetUrl });
    await verify.connect();
    try {
      const history = await verify.query("SELECT filename FROM public.loopit_schema_migrations ORDER BY filename");
      assert.deepEqual(history.rows.map((row) => row.filename), [
        "001_init.sql",
        "002_security_ledger.sql",
        "004_shared_rate_limits.sql"
      ]);
      const table = await verify.query("SELECT to_regclass('public.loopit_rate_limit_counters') AS name");
      assert.equal(table.rows[0].name, "loopit_rate_limit_counters");
    } finally {
      await verify.end();
    }
  } finally {
    await adminPool.query(`DROP DATABASE IF EXISTS ${databaseName}`);
  }
});

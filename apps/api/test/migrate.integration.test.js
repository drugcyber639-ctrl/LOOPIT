import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import pg from "pg";
import test, { after, before } from "node:test";

const databaseUrl = process.env.MIGRATION_TEST_DATABASE_URL;
const parsedUrl = databaseUrl ? new URL(databaseUrl) : null;
const enabled = Boolean(parsedUrl && ["localhost", "127.0.0.1", "::1"].includes(parsedUrl.hostname));
const skipReason = "Requires disposable local MIGRATION_TEST_DATABASE_URL.";
const databaseName = `loopit_migration_allowlist_test_${process.pid}`;
let admin;
let targetUrl;

before(async () => {
  if (!enabled) return;
  admin = new pg.Client({ connectionString: databaseUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${databaseName}`);
  const target = new URL(databaseUrl);
  target.pathname = `/${databaseName}`;
  targetUrl = target.toString();
});

after(async () => {
  if (admin) {
    await admin.query(`DROP DATABASE IF EXISTS ${databaseName}`);
    await admin.end();
  }
});

test("MIGRATION_FILES applies 004 alone while 003 remains pending", { skip: !enabled && skipReason }, async () => {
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

  const apiDirectory = fileURLToPath(new URL("..", import.meta.url));
  const run = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["src/migrate.js"], {
      cwd: apiDirectory,
      env: {
        ...process.env,
        DATABASE_URL: targetUrl,
        MIGRATION_FILES: "004_shared_rate_limits.sql"
      },
      stdio: ["ignore", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", (code) => resolve({ code, stdout, stderr }));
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
});

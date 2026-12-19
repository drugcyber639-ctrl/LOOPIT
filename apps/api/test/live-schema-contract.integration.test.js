import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import pg from "pg";
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { inspectLiveSchema } from "../src/live-schema-contract.js";
import { bootstrapApplicationProfile, LegacyProfileClaimRequiredError } from "../src/supabase-identity.js";

const connectionString = process.env.SCHEMA_TEST_DATABASE_URL;
const pool = connectionString ? new pg.Pool({ connectionString }) : null;

after(async () => {
  await pool?.end();
});

test("synthetic Supabase baseline matches the live schema contract", { skip: !pool }, async () => {
  const fixturePath = fileURLToPath(new URL("./fixtures/live-schema.sql", import.meta.url));
  const fixture = await readFile(fixturePath, "utf8");
  await pool.query(fixture);
  await pool.query(`
    INSERT INTO public.users (name,email)
    SELECT 'Legacy profile ' || n, 'legacy-' || n || '@example.test'
    FROM generate_series(1,7) AS n
  `);

  const report = await inspectLiveSchema(pool);
  assert.equal(report.compatible, true, JSON.stringify(report));
  assert.equal(report.checkedTables.length, 11);
  const legacy = await pool.query("SELECT COUNT(*)::int AS count, COUNT(auth_user_id)::int AS linked FROM public.users");
  assert.equal(legacy.rows[0].count, 7);
  assert.equal(legacy.rows[0].linked, 0);
});

test("synthetic schema drift is detected before API queries run", { skip: !pool }, async () => {
  await pool.query("ALTER TABLE public.posts DROP COLUMN body");
  const report = await inspectLiveSchema(pool);
  assert.equal(report.compatible, false);
  assert.ok(report.missingColumns.some(({ schema, table, column }) =>
    schema === "public" && table === "posts" && column === "body"
  ));
});

test("profile bootstrap is idempotent and leaves all seven legacy profiles unlinked", { skip: !pool }, async () => {
  const authUserId = "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11";
  await pool.query("INSERT INTO auth.users (id) VALUES ($1)", [authUserId]);
  const first = await bootstrapApplicationProfile(pool, {
    authUserId,
    email: "new-member@example.test"
  }, "New Member");
  const second = await bootstrapApplicationProfile(pool, {
    authUserId,
    email: "new-member@example.test"
  }, "Ignored Retry Name");

  assert.equal(first.created, true);
  assert.equal(second.created, false);
  assert.equal(second.profile.id, first.profile.id);
  assert.equal(second.profile.name, "New Member");
  const legacy = await pool.query("SELECT COUNT(*)::int AS count, COUNT(auth_user_id)::int AS linked FROM public.users WHERE email LIKE 'legacy-%@example.test'");
  assert.equal(legacy.rows[0].count, 7);
  assert.equal(legacy.rows[0].linked, 0);
});

test("profile bootstrap never links a legacy profile by email equality", { skip: !pool }, async () => {
  const authUserId = "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a12";
  await pool.query("INSERT INTO auth.users (id) VALUES ($1)", [authUserId]);
  await assert.rejects(
    bootstrapApplicationProfile(pool, {
      authUserId,
      email: "legacy-1@example.test"
    }, "Claim Attempt"),
    (error) => error instanceof LegacyProfileClaimRequiredError && error.code === "LEGACY_PROFILE_CLAIM_REQUIRED"
  );
  const row = await pool.query("SELECT auth_user_id FROM public.users WHERE email='legacy-1@example.test'");
  assert.equal(row.rows[0].auth_user_id, null);
});

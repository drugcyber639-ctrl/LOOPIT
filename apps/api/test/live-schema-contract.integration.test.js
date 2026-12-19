import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import pg from "pg";
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { inspectLiveSchema } from "../src/live-schema-contract.js";
import { bootstrapApplicationProfile, LegacyProfileClaimRequiredError } from "../src/supabase-identity.js";
import { listPublishedPosts, listPostComments, createPostComment } from "../src/live-content.js";

const connectionString = process.env.SCHEMA_TEST_DATABASE_URL;
const pool = connectionString ? new pg.Pool({ connectionString }) : null;
const postId = "c0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11";
const hiddenPostId = "c0eebc99-9c0b-4ef8-bb6d-6bb9bd380a12";
const legacyAuthId = "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11";
const claimAuthId = "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a12";
const concurrentAuthId = "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a13";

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
  await pool.query(
    `INSERT INTO public.posts (id,author_id,title,slug,body,published)
     SELECT $1,id,'Welcome post','welcome-post','Existing public content',true
     FROM public.users WHERE email='legacy-1@example.test'`,
    [postId]
  );
  await pool.query(
    `INSERT INTO public.posts (id,author_id,title,slug,body,published)
     SELECT $1,id,'Draft post','draft-post','Not public',false
     FROM public.users WHERE email='legacy-1@example.test'`,
    [hiddenPostId]
  );
  await pool.query(
    `INSERT INTO public.comments (id,post_id,author_id,body)
     SELECT gen_random_uuid(),$1,id,'Existing comment'
     FROM public.users WHERE email='legacy-2@example.test'`,
    [postId]
  );

  const report = await inspectLiveSchema(pool);
  assert.equal(report.compatible, true, JSON.stringify(report));
  assert.equal(report.checkedTables.length, 11);
  const legacy = await pool.query("SELECT COUNT(*)::int AS count, COUNT(auth_user_id)::int AS linked FROM public.users");
  assert.equal(legacy.rows[0].count, 7);
  assert.equal(legacy.rows[0].linked, 0);
});

test("profile bootstrap is idempotent and leaves all seven legacy profiles unlinked", { skip: !pool }, async () => {
  await pool.query("INSERT INTO auth.users (id) VALUES ($1)", [legacyAuthId]);
  const first = await bootstrapApplicationProfile(pool, {
    authUserId: legacyAuthId,
    email: "new-member@example.test"
  }, "New Member");
  const second = await bootstrapApplicationProfile(pool, {
    authUserId: legacyAuthId,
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
  await pool.query("INSERT INTO auth.users (id) VALUES ($1)", [claimAuthId]);
  await assert.rejects(
    bootstrapApplicationProfile(pool, {
      authUserId: claimAuthId,
      email: "LEGACY-1@EXAMPLE.TEST"
    }, "Claim Attempt"),
    (error) => error instanceof LegacyProfileClaimRequiredError && error.code === "LEGACY_PROFILE_CLAIM_REQUIRED"
  );
  const row = await pool.query("SELECT auth_user_id FROM public.users WHERE email='legacy-1@example.test'");
  assert.equal(row.rows[0].auth_user_id, null);
});

test("feed and comments query the actual public.posts and public.comments columns", { skip: !pool }, async () => {
  const posts = await listPublishedPosts(pool, { limit: 20 });
  assert.equal(posts.length, 1);
  assert.equal(posts[0].id, postId);
  assert.equal(posts[0].title, "Welcome post");
  assert.equal(posts[0].author_name, "Legacy profile 1");

  const comments = await listPostComments(pool, postId);
  assert.equal(comments.length, 1);
  assert.equal(comments[0].author_name, "Legacy profile 2");

  const profile = await pool.query("SELECT id FROM public.users WHERE email='new-member@example.test'");
  const created = await createPostComment(pool, {
    postId,
    profileId: profile.rows[0].id,
    body: "A comment using the live schema"
  });
  assert.equal(created.body, "A comment using the live schema");
  assert.equal(created.author_name, "New Member");

  const hidden = await createPostComment(pool, {
    postId: hiddenPostId,
    profileId: profile.rows[0].id,
    body: "This must not be posted"
  });
  assert.equal(hidden, null);
  assert.equal((await listPostComments(pool, hiddenPostId)).length, 0);
});

test("concurrent profile bootstrap retries converge on one profile", { skip: !pool }, async () => {
  await pool.query("INSERT INTO auth.users (id) VALUES ($1)", [concurrentAuthId]);
  const results = await Promise.all(Array.from({ length: 5 }, () =>
    bootstrapApplicationProfile(pool, {
      authUserId: concurrentAuthId,
      email: "concurrent-member@example.test"
    }, "Concurrent Member")
  ));
  assert.equal(new Set(results.map(({ profile }) => profile.id)).size, 1);
  assert.equal(results.filter(({ created }) => created).length, 1);
  const count = await pool.query("SELECT COUNT(*)::int AS count FROM public.users WHERE auth_user_id=$1", [concurrentAuthId]);
  assert.equal(count.rows[0].count, 1);
});

test("synthetic schema drift is detected before API queries run", { skip: !pool }, async () => {
  await pool.query("ALTER TABLE public.posts DROP COLUMN body");
  const report = await inspectLiveSchema(pool);
  assert.equal(report.compatible, false);
  assert.ok(report.missingColumns.some(({ schema, table, column }) =>
    schema === "public" && table === "posts" && column === "body"
  ));
});

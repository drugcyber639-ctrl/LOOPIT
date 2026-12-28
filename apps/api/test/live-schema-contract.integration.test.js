import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import pg from "pg";
import express from "express";
import http from "node:http";
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { inspectLiveSchema, assertLiveSchema } from "../src/live-schema-contract.js";
import { bootstrapApplicationProfile, LegacyProfileClaimRequiredError } from "../src/supabase-identity.js";
import { listPublishedPosts, listPostComments, createPostComment } from "../src/live-content.js";
import { createLiveApiRouter } from "../src/live-api-router.js";

const connectionString = process.env.SCHEMA_TEST_DATABASE_URL;
const pool = connectionString ? new pg.Pool({ connectionString }) : null;
const postId = "c0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11";
const hiddenPostId = "c0eebc99-9c0b-4ef8-bb6d-6bb9bd380a12";
const legacyAuthId = "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11";
const claimAuthId = "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a12";
const concurrentAuthId = "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a13";
const journeyAuthId = "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a14";

after(async () => {
  await pool?.end();
});

test("synthetic Supabase baseline matches the live schema contract", { skip: !pool }, async () => {
  const fixturePath = fileURLToPath(new URL("./fixtures/live-schema.sql", import.meta.url));
  const fixture = await readFile(fixturePath, "utf8");
  await pool.query(fixture);
  const rateLimitMigration = await readFile(new URL("../migrations/004_shared_rate_limits.sql", import.meta.url), "utf8");
  await pool.query(rateLimitMigration);
  await pool.query(`
    INSERT INTO public.users (id,name,email)
    SELECT gen_random_uuid(), 'Legacy profile ' || n, 'legacy-' || n || '@example.test'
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

test("end-to-end registration, verified login, profile bootstrap, feed, comments, refresh and logout", { skip: !pool }, async () => {
  const accessToken = "synthetic-access-token-for-live-api-journey";
  const rotatedAccessToken = "synthetic-rotated-access-token-for-live-api-journey";
  const refreshToken = "synthetic-refresh-token-for-live-api-journey";
  const rotatedRefreshToken = "rotated-refresh-token-for-live-api-journey";
  const sessionSecret = "synthetic-live-api-session-secret-long-enough";
  const email = "journey-member@example.test";
  let signedOutToken = null;
  let recoveredEmail = null;

  const authApi = {
    signUp: async (body) => ({ userId: journeyAuthId, confirmationRequired: true, displayName: body.displayName }),
    signInWithPassword: async () => ({
      accessToken, refreshToken, expiresIn: 3600,
      identity: { authUserId: journeyAuthId, email, emailConfirmedAt: "2026-12-19T00:00:00.000Z" }
    }),
    refreshSession: async () => ({
      accessToken: rotatedAccessToken,
      refreshToken: rotatedRefreshToken,
      expiresIn: 3600,
      identity: { authUserId: journeyAuthId, email, emailConfirmedAt: "2026-12-19T00:00:00.000Z" }
    }),
    signOut: async (token) => { signedOutToken = token; },
    recoverPassword: async (value) => { recoveredEmail = value; return { accepted: true }; },
    updatePassword: async (token, password) => ({ updated: token === accessToken && password === "new-very-strong-password" })
  };
  const verifyUser = async (token) => {
    assert.ok([accessToken, rotatedAccessToken].includes(token));
    return { authUserId: journeyAuthId, email, emailConfirmedAt: "2026-12-19T00:00:00.000Z" };
  };
  const app = express();
  app.use(express.json());
  app.use("/api", createLiveApiRouter({ queryable: pool, authApi, sessionSecret, verifyUser }));
  app.use((error, _req, res, _next) => res.status(error.status || 500).json({ error: error.message }));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = async (path, options = {}) => {
    const response = await fetch(base + path, {
      ...options,
      headers: { "Content-Type": "application/json", ...(options.headers || {}) }
    });
    const body = response.status === 204 ? null : await response.json();
    return { response, body };
  };

  try {
    const profileCountBeforeSignup = await pool.query("SELECT COUNT(*)::int AS count FROM public.users");
    const registration = await request("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ displayName: "Journey Member", email, password: "a-very-strong-password" })
    });
    assert.equal(registration.response.status, 202);
    assert.equal(registration.body.confirmationRequired, true);
    const afterSignup = await pool.query("SELECT COUNT(*)::int AS count FROM public.users");
    assert.equal(afterSignup.rows[0].count, profileCountBeforeSignup.rows[0].count);

    await pool.query("INSERT INTO auth.users (id) VALUES ($1)", [journeyAuthId]);
    const login = await request("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password: "a-very-strong-password" })
    });
    assert.equal(login.response.status, 200);
    assert.equal(login.body.accessToken, accessToken);
    assert.equal(login.body.refreshToken, refreshToken);

    const bootstrap = await request("/api/auth/bootstrap", {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ displayName: "Journey Member" })
    });
    assert.equal(bootstrap.response.status, 201);
    assert.equal(bootstrap.body.created, true);
    assert.notEqual(bootstrap.body.profile.id, journeyAuthId);
    assert.equal(bootstrap.body.profile.auth_user_id, journeyAuthId);

    const me = await request("/api/me", {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    assert.equal(me.response.status, 200);
    assert.equal(me.body.user.id, bootstrap.body.profile.id);

    const feed = await request("/api/feed");
    assert.equal(feed.response.status, 200);
    assert.equal(feed.body.posts.length, 1);
    assert.equal(feed.body.posts[0].media_url, null);
    assert.equal(feed.body.posts[0].author_name, "Legacy profile 1");

    const comment = await request(`/api/posts/${postId}/comments`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ body: "Journey comment" })
    });
    assert.equal(comment.response.status, 201);
    assert.equal(comment.body.comment.body, "Journey comment");

    const refresh = await request("/api/auth/refresh", {
      method: "POST",
      body: JSON.stringify({ refreshToken })
    });
    assert.equal(refresh.response.status, 200);
    assert.equal(refresh.body.refreshToken, rotatedRefreshToken);

    const recovery = await request("/api/auth/recover", {
      method: "POST",
      body: JSON.stringify({ email })
    });
    assert.equal(recovery.response.status, 202);
    assert.equal(recoveredEmail, email);

    const passwordUpdate = await request("/api/auth/password", {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ password: "new-very-strong-password" })
    });
    assert.equal(passwordUpdate.response.status, 200);
    assert.equal(passwordUpdate.body.updated, true);

    const logout = await request("/api/auth/logout", {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    assert.equal(logout.response.status, 204);
    assert.equal(signedOutToken, accessToken);

    const webLogin = await request("/api/auth/login", {
      method: "POST",
      headers: { "X-Loopit-Client": "web" },
      body: JSON.stringify({ email, password: "a-very-strong-password" })
    });
    assert.equal(webLogin.response.status, 200);
    assert.equal(webLogin.body.authenticated, true);
    assert.equal(webLogin.body.accessToken, undefined);
    let webCookie = webLogin.response.headers.get("set-cookie");
    assert.match(webCookie, /HttpOnly/);
    assert.match(webCookie, /SameSite=Strict/);
    assert.match(webCookie, /Max-Age=2592000/);
    webCookie = webCookie.split(";")[0];

    const webMe = await request("/api/me", { headers: { Cookie: webCookie } });
    assert.equal(webMe.response.status, 200);
    assert.equal(webMe.body.user.auth_user_id, journeyAuthId);

    const webRefresh = await request("/api/auth/refresh", {
      method: "POST",
      headers: { Cookie: webCookie, "X-Loopit-Client": "web" }
    });
    assert.equal(webRefresh.response.status, 200);
    assert.equal(webRefresh.body.refreshed, true);
    webCookie = webRefresh.response.headers.get("set-cookie").split(";")[0];

    const webMeAfterRefresh = await request("/api/me", { headers: { Cookie: webCookie } });
    assert.equal(webMeAfterRefresh.response.status, 200);
    const webLogout = await request("/api/auth/logout", {
      method: "POST",
      headers: { Cookie: webCookie, "X-Loopit-Client": "web" }
    });
    assert.equal(webLogout.response.status, 204);
    assert.equal(signedOutToken, rotatedAccessToken);
    assert.match(webLogout.response.headers.get("set-cookie"), /Max-Age=0/);

    const legacy = await pool.query(
      "SELECT COUNT(*)::int AS count, COUNT(auth_user_id)::int AS linked FROM public.users WHERE email LIKE 'legacy-%@example.test'"
    );
    assert.equal(legacy.rows[0].count, 7);
    assert.equal(legacy.rows[0].linked, 0);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("enabled Auth/feed API startup does not require disabled finance schema access", { skip: !pool }, async () => {
  await pool.query("DROP SCHEMA loopit_finance CASCADE");
  const report = await assertLiveSchema(pool);
  assert.equal(report.compatible, true);
  assert.deepEqual(report.checkedTables.sort(), ["public.comments", "public.posts", "public.users"]);
  const fullInventory = await inspectLiveSchema(pool);
  assert.equal(fullInventory.compatible, false);
  assert.ok(fullInventory.missingTables.includes("loopit_finance.wallets"));
});

test("synthetic schema drift is detected before API queries run", { skip: !pool }, async () => {
  await pool.query("ALTER TABLE public.posts DROP COLUMN body");
  const report = await inspectLiveSchema(pool);
  assert.equal(report.compatible, false);
  assert.ok(report.missingColumns.some(({ schema, table, column }) =>
    schema === "public" && table === "posts" && column === "body"
  ));
});

import { readFile } from "node:fs/promises";
import pg from "pg";
import test, { after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { createLiveApiRouter } from "../src/live-api-router.js";
import { isLiveCapability } from "../src/live-capabilities.js";

const url = process.env.MIGRATION_TEST_DATABASE_URL;
// Own database, so parallel test files cannot reset each other's tables.
const database = "loopit_social_test";
let pool = null;

after(async () => { await pool?.end(); });

test("allow-list keeps social writes closed unless enabled", () => {
  const id = "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11";
  assert.equal(isLiveCapability("POST", `/posts/${id}/like`), false);
  assert.equal(isLiveCapability("POST", `/posts/${id}/like`, { social: true }), true);
  assert.equal(isLiveCapability("DELETE", `/users/${id}/follow`, { social: true }), true);
  assert.equal(isLiveCapability("GET", `/users/${id}`), true);
  assert.equal(isLiveCapability("GET", "/wallet", { social: true }), false);
});

test("likes, follows, profiles and search work against PostgreSQL", { skip: !url }, async () => {
  const admin = new pg.Client({ connectionString: url });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${database}`);
  await admin.query(`CREATE DATABASE ${database}`);
  await admin.end();
  const target = new URL(url);
  target.pathname = `/${database}`;
  pool = new pg.Pool({ connectionString: target.toString() });

  const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
  await pool.query(await read("./fixtures/live-schema.sql"));
  const migration = await read("../live-migrations/001_social_likes_follows.sql");
  await pool.query(migration);
  await pool.query(migration); // safe to re-run
  const rateLimitMigration = await read("../migrations/004_shared_rate_limits.sql");
  await pool.query(rateLimitMigration);

  const me = "b0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11";
  const other = "b0eebc99-9c0b-4ef8-bb6d-6bb9bd380a12";
  const auth = "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11";
  const post = "c0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11";
  const draft = "c0eebc99-9c0b-4ef8-bb6d-6bb9bd380a12";
  await pool.query("INSERT INTO auth.users (id) VALUES ($1)", [auth]);
  await pool.query("INSERT INTO public.users (id,name,email,auth_user_id) VALUES ($1,'Me','me@example.test',$2)", [me, auth]);
  await pool.query("INSERT INTO public.users (id,name,email) VALUES ($1,'Other 100%','other@example.test')", [other]);
  await pool.query("INSERT INTO public.posts (id,author_id,title,slug,body,published) VALUES ($1,$2,'Sunset','s','clip',true),($3,$2,'Secret','d','draft',false)", [post, other, draft]);

  const app = express();
  app.use(express.json());
  app.use("/api", createLiveApiRouter({
    queryable: pool, authApi: {}, socialEnabled: true,
    sessionSecret: "a-test-session-secret-that-is-long-enough",
    verifyUser: async () => ({ authUserId: auth, email: "me@example.test", emailConfirmedAt: "2026-12-19T00:00:00Z" })
  }));
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const call = async (path, method = "GET", signedIn = true) => {
    const response = await fetch(base + path, {
      method, headers: signedIn ? { Authorization: "Bearer verified-session-token-1234567890" } : {}
    });
    return { status: response.status, body: await response.json() };
  };

  try {
    assert.equal((await call(`/posts/${post}/like`, "POST", false)).status, 401);
    assert.equal((await call(`/posts/${post}/like`, "POST")).body.likeCount, 1);
    assert.equal((await call(`/posts/${post}/like`, "POST")).body.likeCount, 1);
    assert.equal((await call(`/posts/${draft}/like`, "POST")).status, 404);
    assert.equal((await call("/feed")).body.posts[0].like_count, 1);
    assert.equal((await call(`/users/${me}/follow`, "POST")).status, 400);
    assert.equal((await call(`/users/${other}/follow`, "POST")).status, 200);
    assert.deepEqual((await call("/me/social")).body, { likedPostIds: [post], followingIds: [other] });

    const profile = (await call(`/users/${other}`)).body.profile;
    assert.equal(profile.followers, 1);
    assert.equal(profile.posts.length, 1);
    assert.equal("email" in profile, false);

    const found = (await call("/search?q=100%25")).body;
    assert.equal(found.users.length, 1);
    assert.equal("email" in found.users[0], false);
    assert.equal((await call("/search?q=Secret")).body.posts.length, 0);
    assert.equal((await call("/search?q=a")).status, 400);

    assert.equal((await call(`/posts/${post}/like`, "DELETE")).body.likeCount, 0);
    assert.equal((await call(`/users/${other}/follow`, "DELETE")).body.following, false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

import { readFile } from "node:fs/promises";
import pg from "pg";
import test, { after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { createLiveApiRouter } from "../src/live-api-router.js";
import { createSupabaseStorageApi } from "../src/supabase-storage.js";
import { isLiveCapability } from "../src/live-capabilities.js";

const url = process.env.MIGRATION_TEST_DATABASE_URL;
const database = "loopit_media_test";
const me = "b0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11";
const auth = "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11";
const stranger = "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a99";
const file = "d0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11";
const mp4 = Buffer.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0]);
let pool = null;

after(async () => { await pool?.end(); });

// Stands in for Supabase Storage's HTTP API.
function fakeStorage(bytes = mp4) {
  return createSupabaseStorageApi({
    supabaseUrl: "https://project.supabase.co", secretKey: "server-secret",
    bucket: "videos-private", maxFileBytes: 1_000_000,
    imageBucket: "post-media-private", maxImageBytes: 1_000_000,
    privateBucketConfirmed: true, idFactory: () => file,
    fetchImpl: async (target, options = {}) => {
      const path = new URL(target).pathname;
      if (path.startsWith("/storage/v1/object/upload/sign/")) {
        return Response.json({ url: `${path.replace("/storage/v1", "")}?token=t` });
      }
      if (path.startsWith("/storage/v1/object/sign/")) {
        const bucket = path.split("/").pop();
        return Response.json(JSON.parse(options.body).paths.map((p) => ({ path: p, signedURL: `/object/sign/${bucket}/${p}?token=r` })));
      }
      return new Response(bytes, { status: 206, headers: { "content-range": `bytes 0-15/${bytes.length}` } });
    }
  });
}

test("publishing is reachable through the allow-list", () => {
  assert.equal(isLiveCapability("POST", "/posts"), true);
});

test("signed URLs stay under /storage/v1", async () => {
  const intent = await fakeStorage().createImageUploadIntent({ authUserId: auth, contentType: "image/png", fileSize: 10 });
  assert.equal(intent.signedUrl, `https://project.supabase.co/storage/v1/object/upload/sign/post-media-private/${auth}/${file}.png?token=t`);
  assert.equal(intent.token, "t");
});

test("upload inspection rejects other owners, traversal and mismatched content", async () => {
  const storage = fakeStorage();
  for (const path of [`${stranger}/${file}.mp4`, `${auth}/../${stranger}/${file}.mp4`, `${auth}/notes.txt`]) {
    await assert.rejects(storage.inspectUpload({ authUserId: auth, path }), (error) => error.status === 403);
  }
  await assert.rejects(storage.inspectUpload({ authUserId: auth, path: `${auth}/${file}.png` }), (error) => error.status === 415);
});

test("publishes text and video posts against PostgreSQL", { skip: !url }, async () => {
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
  const migration = await read("../live-migrations/002_post_media.sql");
  await pool.query(migration);
  await pool.query(migration); // safe to re-run
  const rateLimitMigration = await read("../migrations/004_shared_rate_limits.sql");
  await pool.query(rateLimitMigration);
  await pool.query("INSERT INTO auth.users (id) VALUES ($1)", [auth]);
  await pool.query("INSERT INTO public.users (id,name,email,auth_user_id) VALUES ($1,'Me','me@example.test',$2)", [me, auth]);

  const app = express();
  app.use(express.json());
  app.use("/api", createLiveApiRouter({
    queryable: pool, authApi: {}, storageApi: fakeStorage(), mediaPostsEnabled: true, mediaUploadsEnabled: true,
    sessionSecret: "a-test-session-secret-that-is-long-enough",
    verifyUser: async () => ({ authUserId: auth, email: "me@example.test", emailConfirmedAt: "2026-12-19T00:00:00Z" })
  }));
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const publish = (payload) => fetch(`http://127.0.0.1:${server.address().port}/api/posts`, {
    method: "POST",
    headers: { Authorization: "Bearer verified-session-token-1234567890", "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  try {
    assert.equal((await publish({ title: "Hello" })).status, 201);
    assert.equal((await publish({ title: "Hello" })).status, 201); // same title, distinct slug
    assert.equal((await publish({ title: "Clip", mediaPath: `${auth}/${file}.mp4` })).status, 201);
    assert.equal((await publish({ title: "Again", mediaPath: `${auth}/${file}.mp4` })).status, 409);
    assert.equal((await publish({ title: "Theft", mediaPath: `${stranger}/${file}.mp4` })).status, 403);
    // Failed publishes leave no orphan post behind.
    assert.equal((await pool.query("SELECT COUNT(*)::int AS n FROM public.posts")).rows[0].n, 3);

    const feed = await (await fetch(`http://127.0.0.1:${server.address().port}/api/feed`)).json();
    const clip = feed.posts.find((post) => post.title === "Clip");
    assert.equal(clip.media_type, "video");
    assert.equal(clip.media_url, `https://project.supabase.co/storage/v1/object/sign/videos-private/${auth}/${file}.mp4?token=r`);
    assert.equal(feed.features.media, true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

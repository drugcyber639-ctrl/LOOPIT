import test from "node:test";
import assert from "node:assert/strict";
import { createSupabaseStorageApi, SupabaseStorageError } from "../src/supabase-storage.js";

const owner = "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11";
const secret = "server-only-secret-key";

function createApi(fetchImpl, overrides = {}) {
  return createSupabaseStorageApi({
    supabaseUrl: "https://project.supabase.co",
    secretKey: secret,
    bucket: "loopit-private-media",
    maxFileBytes: 50_000_000,
    privateBucketConfirmed: true,
    fetchImpl,
    idFactory: () => "b0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11",
    ...overrides
  });
}

test("signed upload intent uses verified owner path and never returns the service key", async () => {
  let request;
  const storage = createApi(async (url, options) => {
    request = { url: String(url), options };
    return new Response(JSON.stringify({ token: "one-use-signed-token", url: "/storage/v1/object/upload/sign/loopit-private-media/path?token=one-use-signed-token" }), { status: 200 });
  });
  const result = await storage.createVideoUploadIntent({
    authUserId: owner, contentType: "video/mp4", fileSize: 1024
  });
  assert.match(request.url, new RegExp(owner));
  assert.equal(request.options.method, "POST");
  assert.equal(request.options.headers.Authorization, `Bearer ${secret}`);
  assert.equal(JSON.parse(request.options.body).upsert, false);
  assert.equal(result.path, `${owner}/b0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11.mp4`);
  assert.equal(result.token, "one-use-signed-token");
  assert.equal(result.signedUrl, "https://project.supabase.co/storage/v1/object/upload/sign/loopit-private-media/path?token=one-use-signed-token");
  assert.equal(JSON.stringify(result).includes(secret), false);
});

test("rejects unsupported content types before contacting Storage", async () => {
  let called = false;
  const storage = createApi(async () => { called = true; });
  await assert.rejects(
    storage.createVideoUploadIntent({ authUserId: owner, contentType: "application/zip", fileSize: 10 }),
    (error) => error instanceof SupabaseStorageError && error.status === 415
  );
  assert.equal(called, false);
});

test("rejects oversized and invalid file sizes before contacting Storage", async () => {
  let called = false;
  const storage = createApi(async () => { called = true; });
  for (const fileSize of [0, -1, 50_000_001, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    await assert.rejects(storage.createVideoUploadIntent({
      authUserId: owner, contentType: "video/mp4", fileSize
    }));
  }
  assert.equal(called, false);
});

test("rejects invalid owner identifiers", async () => {
  const storage = createApi(async () => { throw new Error("must not call"); });
  await assert.rejects(storage.createVideoUploadIntent({
    authUserId: "not-a-uuid", contentType: "video/mp4", fileSize: 10
  }));
});

test("does not initialize unless the private bucket and server limits are explicitly confirmed", () => {
  assert.throws(() => createSupabaseStorageApi({
    supabaseUrl: "https://project.supabase.co",
    secretKey: secret,
    bucket: "loopit-private-media",
    maxFileBytes: 50_000_000,
    privateBucketConfirmed: false
  }), (error) => error.code === "MEDIA_STORAGE_NOT_CONFIGURED");
});

test("rejects cross-origin signed upload destinations", async () => {
  const storage = createApi(async () => new Response(JSON.stringify({
    token: "signed", url: "https://attacker.example/upload"
  }), { status: 200 }));
  await assert.rejects(storage.createVideoUploadIntent({
    authUserId: owner, contentType: "video/webm", fileSize: 10
  }), (error) => error.code === "MEDIA_UPLOAD_INTENT_FAILED");
});

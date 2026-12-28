import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { createLiveApiRouter } from "../src/live-api-router.js";
import { SupabaseStorageError } from "../src/supabase-storage.js";
import { SupabaseIdentityError } from "../src/supabase-identity.js";
import { verifySupabaseAccessToken } from "../src/supabase-identity.js";

const authUserId = "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11";
const profileId = "b0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11";
const rateLimitWindows = new Map();

async function withServer(storageApi, verifyUser, mediaUploadsEnabled = true) {
  const app = express();
  app.use(express.json());
  app.use("/api", createLiveApiRouter({
    queryable: {
      query: async (sql, values) => {
        if (sql.includes("INSERT INTO public.loopit_rate_limit_counters")) {
          const key = `${values[0].toString("hex")}:${values[1]}`, now = Date.now(), current = rateLimitWindows.get(key);
          const next = !current || current.expiresAt <= now ? { count: 1, expiresAt: now + values[2] } : { count: Math.min(current.count + 1, values[3] + 1), expiresAt: current.expiresAt };
          rateLimitWindows.set(key, next);
          return { rows: [{ request_count: next.count, expires_at: new Date(next.expiresAt) }] };
        }
        return { rows: values?.[0] === authUserId
          ? [{ id: profileId, name: "Member", email: "member@example.test", auth_user_id: authUserId }]
          : [] };
      }
    },
    authApi: {},
    storageApi,
    mediaPostsEnabled: true,
    mediaUploadsEnabled,
    sessionSecret: "a-test-session-secret-that-is-long-enough",
    verifyUser
  }));
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
  };
}

test("upload intent route requires verified identity and derives owner from Auth", async () => {
  let requested;
  const storageApi = {
    async createVideoUploadIntent(input) {
      requested = input;
      return { bucket: "private", path: `${input.authUserId}/object.mp4`, token: "signed", signedUrl: "https://storage.test/signed", contentType: input.contentType, maxFileBytes: 1000, expiresIn: 7200 };
    }
  };
  const server = await withServer(storageApi, async (token) => {
    assert.equal(token, "verified-session-token-1234567890");
    return { authUserId, email: "member@example.test", emailConfirmedAt: "2026-12-19T00:00:00Z" };
  });
  try {
    const response = await fetch(`${server.url}/api/media/upload-intents`, {
      method: "POST",
      headers: { Authorization: "Bearer verified-session-token-1234567890", "Content-Type": "application/json" },
      body: JSON.stringify({ contentType: "video/mp4", fileSize: 512 })
    });
    assert.equal(response.status, 201);
    assert.equal(requested.authUserId, authUserId);
    assert.equal(requested.contentType, "video/mp4");
    assert.equal(requested.fileSize, 512);
    assert.notEqual(requested.authUserId, profileId);
  } finally { await server.close(); }
});

test("upload intent route rejects missing identity before Storage is called", async () => {
  let called = false;
  const server = await withServer({
    async createVideoUploadIntent() { called = true; throw new Error("unexpected"); }
  }, async () => { throw new Error("must not verify missing token"); });
  try {
    const response = await fetch(`${server.url}/api/media/upload-intents`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contentType: "video/mp4", fileSize: 512 })
    });
    assert.equal(response.status, 401);
    assert.equal(called, false);
  } finally { await server.close(); }
});

test("upload intent route does not accept client-supplied owner IDs", async () => {
  let requested;
  const server = await withServer({
    async createVideoUploadIntent(input) {
      requested = input;
      return { bucket: "private", path: `${input.authUserId}/object.mp4`, token: "signed", signedUrl: "https://storage.test/signed", contentType: input.contentType, maxFileBytes: 1000, expiresIn: 7200 };
    }
  }, async () => ({ authUserId, email: "member@example.test", emailConfirmedAt: "2026-12-19T00:00:00Z" }));
  try {
    const response = await fetch(`${server.url}/api/media/upload-intents`, {
      method: "POST",
      headers: { Authorization: "Bearer verified-session-token-1234567890", "Content-Type": "application/json" },
      body: JSON.stringify({ contentType: "video/mp4", fileSize: 512, authUserId: "ffffffff-ffff-4fff-8fff-ffffffffffff", profileId: "ffffffff-ffff-4fff-8fff-ffffffffffff" })
    });
    assert.equal(response.status, 201);
    assert.equal(requested.authUserId, authUserId);
  } finally { await server.close(); }
});


test("upload intent endpoint is completely disabled by the media upload feature switch", async () => {
  let called = false;
  const server = await withServer({ async createVideoUploadIntent() { called = true; } }, async () => ({ authUserId }), false);
  try {
    const response = await fetch(`${server.url}/api/media/upload-intents`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contentType: "video/mp4", fileSize: 512 })
    });
    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /uploads are temporarily disabled/i);
    assert.equal(called, false);
  } finally { await server.close(); }
});

test("Storage upload errors retain safe client-facing status and message", async () => {
  const server = await withServer({ async createVideoUploadIntent() {
    throw new SupabaseStorageError("MEDIA_FILE_TOO_LARGE", "The selected file exceeds the upload limit.", 413);
  } }, async () => ({ authUserId, email: "member@example.test" }));
  try {
    const response = await fetch(`${server.url}/api/media/upload-intents`, {
      method: "POST", headers: { Authorization: "Bearer verified-session-token-1234567890", "Content-Type": "application/json" },
      body: JSON.stringify({ contentType: "video/mp4", fileSize: 512 })
    });
    assert.equal(response.status, 413);
    const body = await response.json();
    assert.equal(body.code, "MEDIA_FILE_TOO_LARGE");
    assert.equal(body.error, "The selected file exceeds the upload limit.");
  } finally { await server.close(); }
});

test("authentication callback endpoint only confirms a server-verified identity", async () => {
  const server = await withServer(null, async (token) => {
    assert.equal(token, "verified-session-token-1234567890");
    return { authUserId, email: "member@example.test", emailConfirmedAt: "2026-12-19T00:00:00Z" };
  });
  try {
    const response = await fetch(`${server.url}/api/auth/verify-callback`, {
      method: "POST", headers: { Authorization: "Bearer verified-session-token-1234567890", "Content-Type": "application/json" },
      body: JSON.stringify({ type: "signup" })
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { verified: true, type: "signup" });
    const invalid = await fetch(`${server.url}/api/auth/verify-callback`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "signup" })
    });
    assert.equal(invalid.status, 401);
  } finally { await server.close(); }
});


test("expired or invalid confirmation tokens never verify successfully", async () => {
  const server = await withServer(null, async () => {
    throw new SupabaseIdentityError("INVALID_TOKEN", "Invalid or expired session.", 401);
  });
  try {
    const response = await fetch(`${server.url}/api/auth/verify-callback`, {
      method: "POST",
      headers: { Authorization: "Bearer expired-session-token-1234567890", "Content-Type": "application/json" },
      body: JSON.stringify({ type: "signup" })
    });
    assert.equal(response.status, 401);
    const body = await response.json();
    assert.equal(body.code, "INVALID_TOKEN");
    assert.equal(body.verified, undefined);
  } finally { await server.close(); }
});


function supabaseAuthVerifier(fetchImpl) {
  return (token) => verifySupabaseAccessToken(token, {
    supabaseUrl: "https://loopit-test.supabase.co",
    publishableKey: "sb_publishable_test_key",
    fetchImpl
  });
}

async function verifyCallback(server, token, type = "signup") {
  return fetch(`${server.url}/api/auth/verify-callback`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ type })
  });
}

test("callback success requires a Supabase Auth user lookup for a confirmed account", async () => {
  const seen = [];
  const server = await withServer(null, supabaseAuthVerifier(async (url, options) => {
    seen.push({ url: String(url), options });
    return new Response(JSON.stringify({
      id: authUserId,
      email: "member@example.test",
      email_confirmed_at: "2026-12-19T00:00:00.000Z"
    }), { status: 200, headers: { "content-type": "application/json" } });
  }));
  try {
    const token = "valid-supabase-access-token-123456";
    const response = await verifyCallback(server, token);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { verified: true, type: "signup" });
    assert.equal(seen.length, 1);
    assert.equal(seen[0].url, "https://loopit-test.supabase.co/auth/v1/user");
    assert.equal(seen[0].options.headers.apikey, "sb_publishable_test_key");
    assert.equal(seen[0].options.headers.Authorization, `Bearer ${token}`);
  } finally { await server.close(); }
});

test("expired Supabase access token cannot verify an authentication callback", async () => {
  const server = await withServer(null, supabaseAuthVerifier(async () =>
    new Response(JSON.stringify({ code: "session_expired", msg: "Session expired" }), {
      status: 401, headers: { "content-type": "application/json" }
    })
  ));
  try {
    const response = await verifyCallback(server, "expired-supabase-access-token-123456");
    assert.equal(response.status, 401);
    const body = await response.json();
    assert.equal(body.code, "INVALID_TOKEN");
    assert.equal(body.verified, undefined);
  } finally { await server.close(); }
});

test("invalid Supabase access token cannot verify an authentication callback", async () => {
  const server = await withServer(null, supabaseAuthVerifier(async () =>
    new Response(JSON.stringify({ code: "invalid_token", msg: "Invalid JWT" }), {
      status: 401, headers: { "content-type": "application/json" }
    })
  ));
  try {
    const response = await verifyCallback(server, "forged-supabase-access-token-123456");
    assert.equal(response.status, 401);
    const body = await response.json();
    assert.equal(body.code, "INVALID_TOKEN");
    assert.equal(body.verified, undefined);
  } finally { await server.close(); }
});

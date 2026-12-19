import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { createLiveApiRouter } from "../src/live-api-router.js";

const authUserId = "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11";
const profileId = "b0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11";

async function withServer(storageApi, verifyUser) {
  const app = express();
  app.use(express.json());
  app.use("/api", createLiveApiRouter({
    queryable: {
      query: async (_sql, values) => ({
        rows: values?.[0] === authUserId
          ? [{ id: profileId, name: "Member", email: "member@example.test", auth_user_id: authUserId }]
          : []
      })
    },
    authApi: {},
    storageApi,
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

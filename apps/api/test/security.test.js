import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { acceptsUploadMime, inspectMediaFile, rateLimit } from "../src/security.js";
import { createHmac } from "node:crypto";
import { verifyStripeSignature } from "../src/payments.js";

test("upload allow-list excludes unapproved content types", () => {
  assert.equal(acceptsUploadMime("video/mp4"), true);
  assert.equal(acceptsUploadMime("image/png"), true);
  assert.equal(acceptsUploadMime("text/html"), false);
});

test("upload signature must match the declared media type", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "loopit-media-test-"));
  const file = path.join(directory, "media");
  try {
    await fs.writeFile(file, Buffer.from([0xff, 0xd8, 0xff, 0x00]));
    assert.equal(await inspectMediaFile(file, "image/jpeg"), true);
    assert.equal(await inspectMediaFile(file, "image/png"), false);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("rate limit rejects requests beyond its window quota", () => {
  const middleware = rateLimit({ windowMs: 60_000, max: 1 });
  const req = { ip: "127.0.0.1", baseUrl: "/api", path: "/test" };
  let nextCount = 0;
  let statusCode;
  const res = {
    setHeader() {},
    status(code) {
      statusCode = code;
      return this;
    },
    json() {
      return this;
    }
  };

  middleware(req, res, () => { nextCount += 1; });
  middleware(req, res, () => { nextCount += 1; });
  assert.equal(nextCount, 1);
  assert.equal(statusCode, 429);
});

test("authenticated rate limits are isolated per user rather than shared by IP", () => {
  const middleware = rateLimit({ windowMs: 60_000, max: 1 });
  const makeRequest = (authUserId, ip = "127.0.0.1") => ({ ip, baseUrl: "/api", path: "/write", authUser: { authUserId } });
  const outcomes = [];
  const invoke = (req) => {
    let statusCode = 200;
    middleware(req, { setHeader() {}, status(code) { statusCode = code; return this; }, json() { return this; } }, () => {});
    outcomes.push(statusCode);
  };
  invoke(makeRequest("user-a"));
  invoke(makeRequest("user-b"));
  invoke(makeRequest("user-a", "10.0.0.2"));
  assert.deepEqual(outcomes, [200, 200, 429]);
});

test("pre-auth API limits isolate bearer sessions sharing the same client IP", () => {
  const middleware = rateLimit({ windowMs: 60_000, max: 1 });
  const outcomes = [];
  const invoke = (token, ip = "127.0.0.1") => {
    let statusCode = 200;
    middleware({ ip, baseUrl: "/api", path: "/feed", headers: { authorization: `Bearer ${token}` } },
      { setHeader() {}, status(code) { statusCode = code; return this; }, json() { return this; } }, () => {});
    outcomes.push(statusCode);
  };
  invoke("user-a-session-token");
  invoke("user-b-session-token");
  invoke("user-a-session-token", "10.0.0.2");
  assert.deepEqual(outcomes, [200, 200, 429]);
});

test("Stripe webhook signature rejects tampering and stale timestamps", () => {
  const secret = "whsec-local-test-secret";
  const payload = Buffer.from('{"id":"evt_local"}');
  const now = Date.now();
  const timestamp = Math.floor(now / 1000);
  const digest = createHmac("sha256", secret).update(`${timestamp}.${payload}`).digest("hex");
  const header = `t=${timestamp},v1=${digest}`;

  assert.equal(verifyStripeSignature(payload, header, secret, now), true);
  assert.equal(verifyStripeSignature(payload, `t=${timestamp},v1=${"0".repeat(64)}`, secret, now), false);
  assert.equal(verifyStripeSignature(payload, `t=${timestamp - 301},v1=${digest}`, secret, now), false);
});

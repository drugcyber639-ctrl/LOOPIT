import test from "node:test";
import assert from "node:assert/strict";
import { verifySupabaseAccessToken, SupabaseIdentityError, createSupabaseIdentityMiddleware } from "../src/supabase-identity.js";

const verifiedUser = {
  id: "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11",
  email: "verified@example.test",
  email_confirmed_at: "2026-12-19T00:00:00.000Z"
};

test("Supabase token verification asks Auth for the user and requires verified email", async () => {
  let request;
  const identity = await verifySupabaseAccessToken("a".repeat(32), {
    supabaseUrl: "https://example.supabase.co",
    publishableKey: "sb_publishable_test",
    fetchImpl: async (url, options) => {
      request = { url: String(url), options };
      return new Response(JSON.stringify(verifiedUser), { status: 200 });
    }
  });

  assert.equal(request.url, "https://example.supabase.co/auth/v1/user");
  assert.equal(request.options.headers.Authorization, `Bearer ${"a".repeat(32)}`);
  assert.equal(request.options.headers.apikey, "sb_publishable_test");
  assert.equal(identity.authUserId, verifiedUser.id);
  assert.equal(identity.email, verifiedUser.email);
});

test("unverified Supabase identities are denied", async () => {
  await assert.rejects(
    verifySupabaseAccessToken("a".repeat(32), {
      supabaseUrl: "https://example.supabase.co",
      publishableKey: "sb_publishable_test",
      fetchImpl: async () => new Response(JSON.stringify({ ...verifiedUser, email_confirmed_at: null, confirmed_at: "2026-12-19T00:00:00.000Z" }), { status: 200 })
    }),
    (error) => error instanceof SupabaseIdentityError && error.code === "EMAIL_NOT_VERIFIED" && error.status === 403
  );
});

test("invalid and unavailable Auth responses fail closed", async () => {
  await assert.rejects(
    verifySupabaseAccessToken("a".repeat(32), {
      supabaseUrl: "https://example.supabase.co",
      publishableKey: "sb_publishable_test",
      fetchImpl: async () => new Response("{}", { status: 401 })
    }),
    (error) => error.code === "INVALID_TOKEN"
  );
  await assert.rejects(
    verifySupabaseAccessToken("a".repeat(32), {
      supabaseUrl: "https://example.supabase.co",
      publishableKey: "sb_publishable_test",
      fetchImpl: async () => { throw new Error("network unavailable"); }
    }),
    (error) => error.code === "AUTH_UNAVAILABLE" && error.status === 503
  );
  await assert.rejects(
    verifySupabaseAccessToken("a".repeat(32), { supabaseUrl: "", publishableKey: "" }),
    (error) => error.code === "AUTH_NOT_CONFIGURED" && error.status === 503
  );
});

test("identity middleware maps Auth UUID only through auth_user_id", async () => {
  let queried;
  const middleware = createSupabaseIdentityMiddleware({
    queryable: {
      query: async (sql, values) => {
        queried = { sql, values };
        return { rows: [{ id: "b0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11", name: "Member", email: "verified@example.test", auth_user_id: verifiedUser.id }] };
      }
    },
    verifyUser: async () => ({ authUserId: verifiedUser.id, email: verifiedUser.email })
  });
  const req = { headers: { authorization: "Bearer verified-session-token" } };
  let nextCalled = false;
  const res = { status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  await middleware(req, res, () => { nextCalled = true; });

  assert.equal(nextCalled, true);
  assert.equal(queried.values[0], verifiedUser.id);
  assert.equal(req.user.sub, "b0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11");
  assert.notEqual(req.user.sub, req.authUser.authUserId);
});

test("unlinked profiles are not silently mapped to the Auth UUID", async () => {
  const middleware = createSupabaseIdentityMiddleware({
    queryable: { query: async () => ({ rows: [] }) },
    verifyUser: async () => ({ authUserId: verifiedUser.id, email: verifiedUser.email })
  });
  const req = { headers: { authorization: "Bearer verified-session-token" } };
  const res = { status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  let nextCalled = false;
  await middleware(req, res, () => { nextCalled = true; });
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 409);
  assert.equal(req.user, undefined);
});

import test from "node:test";
import assert from "node:assert/strict";
import { createSupabaseAuthApi, SupabaseAuthApiError } from "../src/supabase-auth.js";
import {
  sealSupabaseSession, openSupabaseSession, getSupabaseAccessToken,
  getSupabaseRefreshToken, setSupabaseSessionCookie, clearSupabaseSessionCookie
} from "../src/supabase-session.js";

const baseUrl = "https://example.supabase.co";
const publishableKey = "sb_publishable_test";
const accessToken = "access-token-".repeat(4);
const refreshToken = "refresh-token-".repeat(4);
const user = {
  id: "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11",
  email: "member@example.test",
  email_confirmed_at: "2026-12-19T00:00:00.000Z",
  user_metadata: { display_name: "Member Name" }
};

function response(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
}

test("signup sends confirmation flow without creating an application profile", async () => {
  let call;
  const auth = createSupabaseAuthApi({
    supabaseUrl: baseUrl, publishableKey, redirectTo: "https://loopit.example/auth/callback",
    fetchImpl: async (url, options) => {
      call = { url: String(url), options };
      return response({ user: { id: user.id, email: user.email } });
    }
  });
  const result = await auth.signUp({ email: user.email, password: "a-very-strong-password", displayName: "Member" });
  assert.equal(call.url, "https://example.supabase.co/auth/v1/signup?redirect_to=https%3A%2F%2Floopit.example%2Fauth%2Fcallback");
  assert.equal(call.options.headers.apikey, publishableKey);
  assert.equal(JSON.parse(call.options.body).data.display_name, "Member");
  assert.equal(result.userId, user.id);
  assert.equal(result.confirmationRequired, true);
});

test("native callback redirects are accepted only for the registered LOOPIT scheme", async () => {
  let urlSeen;
  const auth = createSupabaseAuthApi({
    supabaseUrl: baseUrl, publishableKey,
    fetchImpl: async (url) => { urlSeen = String(url); return response({ user: { id: user.id } }); }
  });
  await auth.signUp({
    email: user.email,
    password: "a-very-strong-password",
    displayName: "Member",
    redirectTo: "loopit://auth/callback"
  });
  assert.match(urlSeen, /redirect_to=loopit%3A%2F%2Fauth%2Fcallback/);
  for (const redirectTo of ["javascript:alert(1)", "ftp://localhost/callback"]) {
    await assert.rejects(
      auth.signUp({
        email: user.email,
        password: "a-very-strong-password",
        displayName: "Member",
        redirectTo
      }),
      (error) => error.code === "INVALID_REDIRECT"
    );
  }
});

test("GoTrue email-not-confirmed and invalid-credential errors are mapped safely", async () => {
  const unverified = createSupabaseAuthApi({
    supabaseUrl: baseUrl, publishableKey,
    fetchImpl: async () => response({ code: "email_not_confirmed" }, 400)
  });
  await assert.rejects(
    unverified.signInWithPassword({ email: user.email, password: "a-very-strong-password" }),
    (error) => error.code === "EMAIL_NOT_VERIFIED" && error.status === 403
  );
  const invalid = createSupabaseAuthApi({
    supabaseUrl: baseUrl, publishableKey,
    fetchImpl: async () => response({ code: "invalid_credentials" }, 400)
  });
  await assert.rejects(
    invalid.signInWithPassword({ email: user.email, password: "a-very-strong-password" }),
    (error) => error.code === "INVALID_CREDENTIALS" && error.status === 401
  );
});

test("password login validates the returned access token with Supabase Auth", async () => {
  const calls = [];
  const auth = createSupabaseAuthApi({
    supabaseUrl: baseUrl, publishableKey,
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), options });
      if (String(url).includes("grant_type=password")) {
        return response({ access_token: accessToken, refresh_token: refreshToken, expires_in: 3600 });
      }
      return response(user);
    }
  });
  const session = await auth.signInWithPassword({ email: user.email, password: "a-very-strong-password" });
  assert.equal(calls.length, 2);
  assert.equal(calls[1].url, "https://example.supabase.co/auth/v1/user");
  assert.equal(session.accessToken, accessToken);
  assert.equal(session.refreshToken, refreshToken);
  assert.equal(session.identity.authUserId, user.id);
  assert.equal(session.identity.displayName, "Member Name");
});

test("password login rejects sessions without explicit email verification", async () => {
  const auth = createSupabaseAuthApi({
    supabaseUrl: baseUrl, publishableKey,
    fetchImpl: async (url) => String(url).includes("grant_type=password")
      ? response({ access_token: accessToken, refresh_token: refreshToken })
      : response({ ...user, email_confirmed_at: null, confirmed_at: "2026-12-19T00:00:00.000Z" })
  });
  await assert.rejects(
    auth.signInWithPassword({ email: user.email, password: "a-very-strong-password" }),
    (error) => error.code === "EMAIL_NOT_VERIFIED" && error.status === 403
  );
});

test("refresh validates the rotated session and logout sends the bearer token", async () => {
  const calls = [];
  const auth = createSupabaseAuthApi({
    supabaseUrl: baseUrl, publishableKey,
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), options });
      if (String(url).includes("grant_type=refresh_token")) {
        return response({ access_token: accessToken, refresh_token: "rotated-refresh-token".repeat(2), expires_in: 1800 });
      }
      if (String(url).endsWith("/auth/v1/user")) return response(user);
      return response({});
    }
  });
  const session = await auth.refreshSession(refreshToken);
  assert.equal(session.refreshToken, "rotated-refresh-token".repeat(2));
  await auth.signOut(session.accessToken);
  assert.equal(calls.at(-1).url, "https://example.supabase.co/auth/v1/logout");
  assert.equal(calls.at(-1).options.headers.Authorization, `Bearer ${session.accessToken}`);
});

test("password recovery completion verifies the recovery token and updates the Auth user", async () => {
  const calls = [];
  const auth = createSupabaseAuthApi({
    supabaseUrl: baseUrl, publishableKey,
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), options });
      if (String(url).endsWith("/auth/v1/user") && options.method === "GET") return response(user);
      if (String(url).endsWith("/auth/v1/user") && options.method === "PUT") return response({ id: user.id });
      return response({}, 404);
    }
  });
  const result = await auth.updatePassword(accessToken, "new-very-strong-password");
  assert.equal(result.updated, true);
  assert.equal(calls[1].options.method, "PUT");
  assert.equal(calls[1].options.headers.Authorization, `Bearer ${accessToken}`);
  assert.equal(JSON.parse(calls[1].options.body).password, "new-very-strong-password");
});

test("logout refreshes an expired access token before revoking the session", async () => {
  const calls = [];
  const auth = createSupabaseAuthApi({
    supabaseUrl: baseUrl, publishableKey,
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), options });
      if (String(url).endsWith("/auth/v1/logout") && options.headers.Authorization === `Bearer ${accessToken}`) {
        return response({ code: "session_not_found" }, 401);
      }
      if (String(url).includes("grant_type=refresh_token")) {
        return response({ access_token: "fresh-access-token-after-refresh", refresh_token: "fresh-refresh-token-after-refresh", expires_in: 3600 });
      }
      if (String(url).endsWith("/auth/v1/user")) return response(user);
      if (String(url).endsWith("/auth/v1/logout")) return response({});
      return response({}, 404);
    }
  });
  await auth.signOut(accessToken, refreshToken);
  const logoutCalls = calls.filter((call) => call.url.endsWith("/auth/v1/logout"));
  assert.equal(logoutCalls.length, 2);
  assert.equal(logoutCalls[1].options.headers.Authorization, "Bearer fresh-access-token-after-refresh");
});

test("recovery requests are sent to Supabase without revealing account existence", async () => {
  let call;
  const auth = createSupabaseAuthApi({
    supabaseUrl: baseUrl, publishableKey,
    fetchImpl: async (url, options) => { call = { url: String(url), options }; return response({}); }
  });
  assert.deepEqual(await auth.recoverPassword(user.email), { accepted: true });
  assert.equal(call.url, "https://example.supabase.co/auth/v1/recover");
  assert.equal(JSON.parse(call.options.body).email, user.email);
});

test("encrypted web sessions round-trip and reject tampering", () => {
  const secret = "unit-test-session-secret-that-is-long-enough";
  const session = { accessToken, refreshToken, expiresIn: 3600 };
  const sealed = sealSupabaseSession(session, secret);
  const opened = openSupabaseSession(sealed, secret);
  assert.equal(opened.accessToken, accessToken);
  assert.equal(opened.refreshToken, refreshToken);
  assert.equal(openSupabaseSession(sealed, "different-secret-that-is-long-enough"), null);
  assert.equal(openSupabaseSession(sealed.slice(0, -2) + "xx", secret), null);
});

test("identity token resolver reads bearer first and otherwise decrypts HttpOnly cookie value", () => {
  const secret = "unit-test-session-secret-that-is-long-enough";
  const sealed = sealSupabaseSession({ accessToken, refreshToken, expiresIn: 3600 }, secret);
  const req = { headers: { cookie: `other=value; loopit_session=${sealed}` } };
  assert.equal(getSupabaseAccessToken(req, secret), accessToken);
  assert.equal(getSupabaseRefreshToken(req, secret), refreshToken);
  req.headers.authorization = "Bearer explicit-bearer-token";
  assert.equal(getSupabaseAccessToken(req, secret), "explicit-bearer-token");
});

test("session cookie is HttpOnly, SameSite strict, and can be cleared", () => {
  const secret = "unit-test-session-secret-that-is-long-enough";
  const headers = [];
  const res = { append(name, value) { headers.push([name, value]); } };
  setSupabaseSessionCookie(res, { accessToken, refreshToken, expiresIn: 3600 }, secret, { secure: true });
  clearSupabaseSessionCookie(res, { secure: true });
  assert.equal(headers.length, 2);
  assert.match(headers[0][1], /HttpOnly/);
  assert.match(headers[0][1], /SameSite=Strict/);
  assert.match(headers[0][1], /Secure/);
  assert.match(headers[1][1], /Max-Age=0/);
});

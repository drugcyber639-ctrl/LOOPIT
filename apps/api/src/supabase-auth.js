import { z } from "zod";
import { verifySupabaseAccessToken } from "./supabase-identity.js";

const emailSchema = z.string().trim().email().max(320);
const passwordSchema = z.string().min(8).max(128);

export class SupabaseAuthApiError extends Error {
  constructor(code, message, status = 502) {
    super(message);
    this.name = "SupabaseAuthApiError";
    this.code = code;
    this.status = status;
  }
}

function configuration({ supabaseUrl, publishableKey }) {
  if (!supabaseUrl || !publishableKey) {
    throw new SupabaseAuthApiError("AUTH_NOT_CONFIGURED", "Authentication is not configured.", 503);
  }
  let base;
  try {
    base = new URL(supabaseUrl);
  } catch {
    throw new SupabaseAuthApiError("AUTH_NOT_CONFIGURED", "Authentication is not configured.", 503);
  }
  if (base.protocol !== "https:" && !(base.protocol === "http:" && base.hostname === "localhost")) {
    throw new SupabaseAuthApiError("AUTH_NOT_CONFIGURED", "Authentication requires HTTPS.", 503);
  }
  return { base, publishableKey };
}

function redirectUrl(value) {
  if (!value) return undefined;
  let url;
  try { url = new URL(value); } catch {
    throw new SupabaseAuthApiError("INVALID_REDIRECT", "The authentication redirect URL is invalid.", 400);
  }
  const secureWebUrl = url.protocol === "https:";
  const localDevelopmentUrl = url.protocol === "http:" && url.hostname === "localhost";
  const registeredMobileCallback = url.protocol === "loopit:" && url.hostname === "auth" && url.pathname === "/callback";
  if (!secureWebUrl && !localDevelopmentUrl && !registeredMobileCallback) {
    throw new SupabaseAuthApiError("INVALID_REDIRECT", "The authentication redirect URL must be HTTPS or the registered LOOPIT mobile callback.", 400);
  }
  return url.toString();
}

export function createSupabaseAuthApi({
  supabaseUrl = process.env.SUPABASE_URL,
  publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY,
  redirectTo = process.env.SUPABASE_AUTH_REDIRECT_URL,
  fetchImpl = fetch
} = {}) {
  const { base, publishableKey: apiKey } = configuration({ supabaseUrl, publishableKey });
  const configuredRedirect = redirectUrl(redirectTo);

  async function request(path, { body, token, method = "POST" } = {}) {
    let response;
    try {
      response = await fetchImpl(new URL(`/auth/v1/${path}`, base), {
        method,
        headers: {
          apikey: apiKey,
          Accept: "application/json",
          ...(body ? { "Content-Type": "application/json" } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(8000)
      });
    } catch {
      throw new SupabaseAuthApiError("AUTH_UNAVAILABLE", "Authentication service is unavailable.", 503);
    }

    let data = {};
    try { data = await response.json(); } catch { /* non-JSON error body */ }
    if (!response.ok) {
      const providerCode = String(data.code || data.error_code || data.error || "").toLowerCase();
      const providerMessage = String(data.msg || data.message || "").toLowerCase();
      if (providerCode.includes("email_not_confirmed") || providerMessage.includes("email not confirmed")) {
        throw new SupabaseAuthApiError("EMAIL_NOT_VERIFIED", "Verify your email before signing in.", 403);
      }
      if (providerCode.includes("invalid_credentials") || providerMessage.includes("invalid login credentials")) {
        throw new SupabaseAuthApiError("INVALID_CREDENTIALS", "Invalid email or password.", 401);
      }
      if (response.status === 401) {
        throw new SupabaseAuthApiError("INVALID_SESSION", "Session expired. Sign in again.", 401);
      }
      const status = response.status === 429 ? 429 : response.status >= 500 ? 503 : 400;
      throw new SupabaseAuthApiError(
        "AUTH_REQUEST_REJECTED",
        status === 429 ? "Too many authentication attempts. Try again later." :
          status === 503 ? "Authentication service is unavailable." :
            "The authentication request could not be completed.",
        status
      );
    }
    return data;
  }

  return Object.freeze({
    async signUp({ email, password, displayName, redirectTo }) {
      const validEmail = emailSchema.parse(email).toLowerCase();
      const validPassword = passwordSchema.parse(password);
      const name = z.string().trim().min(1).max(80).parse(displayName);
      const query = new URLSearchParams();
      const targetRedirect = redirectUrl(redirectTo) || configuredRedirect;
      if (targetRedirect) query.set("redirect_to", targetRedirect);
      const suffix = query.size ? `?${query.toString()}` : "";
      const result = await request(`signup${suffix}`, {
        body: { email: validEmail, password: validPassword, data: { display_name: name } }
      });
      return {
        userId: result.user?.id || result.id || null,
        confirmationRequired: !result.user?.email_confirmed_at,
        message: "Check your email for a verification link before signing in."
      };
    },

    async signInWithPassword({ email, password }) {
      const validEmail = emailSchema.parse(email).toLowerCase();
      const validPassword = passwordSchema.parse(password);
      const result = await request("token?grant_type=password", {
        body: { email: validEmail, password: validPassword }
      });
      if (typeof result.access_token !== "string" || typeof result.refresh_token !== "string") {
        throw new SupabaseAuthApiError("INVALID_SESSION", "Authentication did not return a valid session.");
      }
      const identity = await verifySupabaseAccessToken(result.access_token, {
        supabaseUrl: base.toString(),
        publishableKey: apiKey,
        fetchImpl
      });
      return {
        accessToken: result.access_token,
        refreshToken: result.refresh_token,
        expiresIn: Number.isSafeInteger(result.expires_in) ? result.expires_in : 3600,
        tokenType: result.token_type || "bearer",
        identity
      };
    },

    async refreshSession(refreshToken) {
      if (typeof refreshToken !== "string" || refreshToken.length < 20 || refreshToken.length > 8192) {
        throw new SupabaseAuthApiError("INVALID_REFRESH_TOKEN", "Session expired. Sign in again.", 401);
      }
      const result = await request("token?grant_type=refresh_token", {
        body: { refresh_token: refreshToken }
      });
      if (typeof result.access_token !== "string" || typeof result.refresh_token !== "string") {
        throw new SupabaseAuthApiError("INVALID_SESSION", "Authentication did not return a valid session.");
      }
      const identity = await verifySupabaseAccessToken(result.access_token, {
        supabaseUrl: base.toString(),
        publishableKey: apiKey,
        fetchImpl
      });
      return {
        accessToken: result.access_token,
        refreshToken: result.refresh_token,
        expiresIn: Number.isSafeInteger(result.expires_in) ? result.expires_in : 3600,
        tokenType: result.token_type || "bearer",
        identity
      };
    },

    async updatePassword(accessToken, password) {
      const validPassword = passwordSchema.parse(password);
      const identity = await verifySupabaseAccessToken(accessToken, {
        supabaseUrl: base.toString(),
        publishableKey: apiKey,
        fetchImpl
      });
      await request("user", {
        method: "PUT",
        token: accessToken,
        body: { password: validPassword }
      });
      return { updated: true, email: identity.email };
    },

    async signOut(accessToken, refreshToken) {
      let token = accessToken;
      if ((typeof token !== "string" || token.length < 20 || token.length > 8192) &&
          typeof refreshToken === "string" && refreshToken.length >= 20 && refreshToken.length <= 8192) {
        token = (await this.refreshSession(refreshToken)).accessToken;
      }
      if (typeof token !== "string" || token.length < 20 || token.length > 8192) return;
      try {
        await request("logout", { token });
      } catch (error) {
        if (error?.status !== 401 || typeof refreshToken !== "string") throw error;
        const refreshed = await this.refreshSession(refreshToken);
        await request("logout", { token: refreshed.accessToken });
      }
    },

    async recoverPassword(email, redirectToOverride) {
      const validEmail = emailSchema.parse(email).toLowerCase();
      const query = new URLSearchParams();
      const targetRedirect = redirectUrl(redirectToOverride) || configuredRedirect;
      if (targetRedirect) query.set("redirect_to", targetRedirect);
      const suffix = query.size ? `?${query.toString()}` : "";
      await request(`recover${suffix}`, {
        body: { email: validEmail }
      });
      return { accepted: true };
    }
  });
}

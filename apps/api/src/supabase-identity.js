import { z } from "zod";
import { randomUUID } from "node:crypto";

const uuidSchema = z.string().uuid();
const emailSchema = z.string().email();

export class SupabaseIdentityError extends Error {
  constructor(code, message, status = 401) {
    super(message);
    this.name = "SupabaseIdentityError";
    this.code = code;
    this.status = status;
  }
}

export class LegacyProfileClaimRequiredError extends Error {
  constructor() {
    super("An existing profile requires independent ownership review before it can be claimed.");
    this.name = "LegacyProfileClaimRequiredError";
    this.code = "LEGACY_PROFILE_CLAIM_REQUIRED";
    this.status = 409;
  }
}

/**
 * Verifies the bearer token by asking Supabase Auth for the user record.
 * No locally decoded JWT claim is accepted as proof of identity.
 */
export async function verifySupabaseAccessToken(token, {
  supabaseUrl = process.env.SUPABASE_URL,
  publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY,
  fetchImpl = fetch
} = {}) {
  if (!supabaseUrl || !publishableKey) {
    throw new SupabaseIdentityError("AUTH_NOT_CONFIGURED", "Authentication is not configured.", 503);
  }
  if (typeof token !== "string" || token.length < 20 || token.length > 8192) {
    throw new SupabaseIdentityError("INVALID_TOKEN", "Invalid or expired session.");
  }

  let response;
  try {
    response = await fetchImpl(new URL("/auth/v1/user", supabaseUrl), {
      method: "GET",
      headers: {
        apikey: publishableKey,
        Authorization: `Bearer ${token}`,
        Accept: "application/json"
      },
      signal: AbortSignal.timeout(5000)
    });
  } catch {
    throw new SupabaseIdentityError("AUTH_UNAVAILABLE", "Authentication service is unavailable.", 503);
  }

  if (response.status === 401 || response.status === 403) {
    throw new SupabaseIdentityError("INVALID_TOKEN", "Invalid or expired session.");
  }
  if (!response.ok) {
    throw new SupabaseIdentityError("AUTH_UNAVAILABLE", "Authentication service is unavailable.", 503);
  }

  let user;
  try {
    user = await response.json();
  } catch {
    throw new SupabaseIdentityError("AUTH_UNAVAILABLE", "Authentication service returned an invalid response.", 503);
  }

  if (!uuidSchema.safeParse(user?.id).success || !emailSchema.safeParse(user?.email).success) {
    throw new SupabaseIdentityError("INVALID_IDENTITY", "Authenticated identity is incomplete.");
  }
  if (!user.email_confirmed_at) {
    throw new SupabaseIdentityError("EMAIL_NOT_VERIFIED", "Verify your email before accessing LOOPIT.", 403);
  }
  const metadataName = z.string().trim().min(1).max(80).safeParse(user.user_metadata?.display_name);
  return Object.freeze({
    authUserId: user.id,
    email: user.email,
    emailConfirmedAt: user.email_confirmed_at,
    displayName: metadataName.success ? metadataName.data : null
  });
}

/**
 * Resolves an existing application profile or creates a new one.
 * It never links an unclaimed legacy row by email equality.
 * Caller supplies a dedicated transaction-capable PostgreSQL client.
 */
export async function bootstrapApplicationProfile(client, authUser, displayName) {
  const authUserId = uuidSchema.parse(authUser?.authUserId);
  const email = emailSchema.parse(authUser?.email).trim().toLowerCase();
  const name = z.string().trim().min(1).max(80).parse(displayName);

  await client.query("BEGIN");
  try {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [authUserId]);
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`email:${email}`]);

    const linked = await client.query(
      "SELECT id,name,email,auth_user_id FROM public.users WHERE auth_user_id=$1 FOR UPDATE",
      [authUserId]
    );
    if (linked.rows[0]) {
      await client.query("COMMIT");
      return { profile: linked.rows[0], created: false };
    }

    const legacyCollision = await client.query(
      "SELECT id FROM public.users WHERE lower(email)=lower($1) LIMIT 1",
      [email]
    );
    if (legacyCollision.rows[0]) throw new LegacyProfileClaimRequiredError();

    const profileId = randomUUID();
    const inserted = await client.query(
      `INSERT INTO public.users (id,name,email,auth_user_id)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (auth_user_id) DO NOTHING
       RETURNING id,name,email,auth_user_id`,
      [profileId, name, email, authUserId]
    );
    if (inserted.rows[0]) {
      await client.query("COMMIT");
      return { profile: inserted.rows[0], created: true };
    }

    const raced = await client.query(
      "SELECT id,name,email,auth_user_id FROM public.users WHERE auth_user_id=$1 FOR UPDATE",
      [authUserId]
    );
    if (!raced.rows[0]) throw new Error("Profile bootstrap did not create or resolve a profile.");
    await client.query("COMMIT");
    return { profile: raced.rows[0], created: false };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    if (error?.code === "23505" && error?.constraint === "users_email_key") {
      throw new LegacyProfileClaimRequiredError();
    }
    throw error;
  }
}

/**
 * Express middleware for the verified Supabase identity. Profile IDs are
 * resolved only through auth_user_id; the Auth UUID is never used as a
 * public.users primary key.
 */
export function createSupabaseIdentityMiddleware({
  queryable,
  allowUnlinkedProfile = false,
  verifyUser = verifySupabaseAccessToken,
  getToken = (req) => {
    const authorization = req.headers.authorization;
    return typeof authorization === "string" && authorization.startsWith("Bearer ") ? authorization.slice(7) : null;
  }
}) {
  return async function supabaseIdentityMiddleware(req, res, next) {
    const token = getToken(req);
    if (!token) return res.status(401).json({ error: "Authentication required" });

    try {
      const identity = await verifyUser(token);
      req.authUser = identity;
      if (allowUnlinkedProfile) return next();

      const result = await queryable.query(
        "SELECT id,name,email,auth_user_id FROM public.users WHERE auth_user_id=$1",
        [identity.authUserId]
      );
      if (!result.rows[0]) {
        return res.status(409).json({ error: "Profile setup or ownership review is required." });
      }
      req.user = {
        ...result.rows[0],
        sub: result.rows[0].id,
        authUserId: identity.authUserId
      };
      return next();
    } catch (error) {
      if (error instanceof SupabaseIdentityError) {
        return res.status(error.status).json({ error: error.message, code: error.code });
      }
      return next(error);
    }
  };
}

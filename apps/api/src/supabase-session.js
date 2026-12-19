import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const COOKIE_NAME = "loopit_session";

function encryptionKey(secret) {
  if (typeof secret !== "string" || secret.length < 32 || /replace-with|change-me|example/i.test(secret)) {
    throw new Error("SUPABASE_SESSION_SECRET must be a non-placeholder value of at least 32 characters");
  }
  return createHash("sha256").update(secret, "utf8").digest();
}

export function sealSupabaseSession(session, secret) {
  const key = encryptionKey(secret);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const plaintext = Buffer.from(JSON.stringify({
    accessToken: session.accessToken,
    refreshToken: session.refreshToken,
    expiresIn: session.expiresIn,
    savedAt: Date.now()
  }));
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv, tag, ciphertext].map((part) => part.toString("base64url")).join(".");
}

export function openSupabaseSession(value, secret) {
  if (typeof value !== "string" || value.length > 12000) return null;
  try {
    const [ivText, tagText, ciphertextText, extra] = value.split(".");
    if (!ivText || !tagText || !ciphertextText || extra !== undefined) return null;
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey(secret), Buffer.from(ivText, "base64url"));
    decipher.setAuthTag(Buffer.from(tagText, "base64url"));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(ciphertextText, "base64url")),
      decipher.final()
    ]);
    const session = JSON.parse(plaintext.toString("utf8"));
    if (typeof session.accessToken !== "string" || typeof session.refreshToken !== "string" ||
        !Number.isSafeInteger(session.expiresIn) || !Number.isSafeInteger(session.savedAt)) return null;
    return session;
  } catch {
    return null;
  }
}

function cookieValue(req, name) {
  const header = req.headers.cookie;
  if (typeof header !== "string") return null;
  for (const item of header.split(";")) {
    const separator = item.indexOf("=");
    if (separator < 0) continue;
    if (item.slice(0, separator).trim() === name) {
      return item.slice(separator + 1).trim();
    }
  }
  return null;
}

export function getSupabaseAccessToken(req, secret = process.env.SUPABASE_SESSION_SECRET) {
  const authorization = req.headers.authorization;
  if (typeof authorization === "string" && authorization.startsWith("Bearer ")) {
    return authorization.slice(7);
  }
  const sealed = cookieValue(req, COOKIE_NAME);
  return sealed ? openSupabaseSession(sealed, secret)?.accessToken || null : null;
}

export function getSupabaseRefreshToken(req, secret = process.env.SUPABASE_SESSION_SECRET) {
  const sealed = cookieValue(req, COOKIE_NAME);
  return sealed ? openSupabaseSession(sealed, secret)?.refreshToken || null : null;
}

export function setSupabaseSessionCookie(res, session, secret, { secure = process.env.NODE_ENV === "production" } = {}) {
  const value = sealSupabaseSession(session, secret);
  const maxAge = Math.max(0, Math.min(60 * 60 * 24 * 30, session.expiresIn || 3600));
  const attributes = [
    `${COOKIE_NAME}=${value}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${maxAge}`
  ];
  if (secure) attributes.push("Secure");
  res.append("Set-Cookie", attributes.join("; "));
}

export function clearSupabaseSessionCookie(res, { secure = process.env.NODE_ENV === "production" } = {}) {
  const attributes = [`${COOKIE_NAME}=`, "Path=/", "HttpOnly", "SameSite=Strict", "Max-Age=0"];
  if (secure) attributes.push("Secure");
  res.append("Set-Cookie", attributes.join("; "));
}

export const SUPABASE_SESSION_COOKIE_NAME = COOKIE_NAME;

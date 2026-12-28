import fs from "node:fs";
import http from "node:http";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import bcrypt from "bcryptjs";
import multer from "multer";
import { z } from "zod";
import { Server as SocketServer } from "socket.io";
import { pool } from "./db.js";
import { optionalAuth, requireAdmin, requireAuth, signToken, verifyToken } from "./auth.js";
import { config, validateConfig } from "./config.js";
import { acceptsUploadMime, inspectMediaFile, rateLimit, consumeRateLimit, assertRateLimitSchema, startRateLimitCleanup } from "./security.js";
import { verifyStripeSignature } from "./payments.js";
import { assertApplicationSchema } from "./schema-guard.js";
import { assertLiveSchema } from "./live-schema-contract.js";
import { assertMediaSchema } from "./live-media.js";
import { createLiveApiRouter } from "./live-api-router.js";
import { isLiveCapability } from "./live-capabilities.js";
import { createSupabaseStorageApi, SupabaseStorageError } from "./supabase-storage.js";
import { listPublishedPosts, listPostComments, createPostComment } from "./live-content.js";
import {
  createSupabaseIdentityMiddleware, verifySupabaseAccessToken,
  bootstrapApplicationProfile, LegacyProfileClaimRequiredError, SupabaseIdentityError
} from "./supabase-identity.js";
import { createSupabaseAuthApi, SupabaseAuthApiError } from "./supabase-auth.js";
import {
  getSupabaseAccessToken, getSupabaseRefreshToken,
  setSupabaseSessionCookie, clearSupabaseSessionCookie
} from "./supabase-session.js";

validateConfig();
const app = express();
const rateLimitHashSecret = process.env.RATE_LIMIT_HASH_SECRET || process.env.SUPABASE_SESSION_SECRET || config.jwtSecret;
const limit = (options) => rateLimit({ queryable: pool, hashSecret: rateLimitHashSecret, ...options });
const server = http.createServer(app);
const allowedOrigins = (process.env.WEB_ORIGIN || "http://localhost:5173").split(",").map((origin) => origin.trim());
const corsOrigin = (origin, callback) => {
  if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
  return callback(new Error("Origin is not allowed"));
};
const io = new SocketServer(server, { cors: { origin: corsOrigin, credentials: true } });
const supabaseAuth = config.supabaseAuthEnabled ? createSupabaseAuthApi() : null;
const supabaseStorageEnabled = config.supabaseAuthEnabled && process.env.SUPABASE_MEDIA_PRIVATE_BUCKET_CONFIRMED === "true";
const supabaseStorage = supabaseStorageEnabled ? createSupabaseStorageApi() : null;
const socialEnabled = process.env.SOCIAL_FEATURES_ENABLED === "true";
const mediaPostsEnabled = supabaseStorageEnabled && process.env.MEDIA_POSTS_ENABLED === "true";
const mediaUploadsEnabled = process.env.MEDIA_UPLOADS_ENABLED === "true";
const supabaseTokenResolver = (req) => getSupabaseAccessToken(req);
const supabaseIdentity = createSupabaseIdentityMiddleware({
  queryable: pool,
  getToken: supabaseTokenResolver
});
const supabaseBootstrapIdentity = createSupabaseIdentityMiddleware({
  queryable: pool,
  allowUnlinkedProfile: true,
  getToken: supabaseTokenResolver
});
const requireLiveSupabaseIdentity = (req, res, next) =>
  config.supabaseAuthEnabled ? supabaseIdentity(req, res, next) : next();
const requireLiveSupabaseBootstrapIdentity = (req, res, next) =>
  config.supabaseAuthEnabled ? supabaseBootstrapIdentity(req, res, next) : next();

app.use(helmet({ crossOriginResourcePolicy: false }));
app.use(cors({ origin: corsOrigin, credentials: true }));
app.use("/api/payments/stripe/webhook", express.raw({ type: "application/json", limit: "1mb" }));
app.use(express.json({ limit: "2mb" }));
// Coarse anonymous/IP protection; authenticated routes add stable user-ID quotas.
app.use("/api", limit({ windowMs: 60_000, max: 600, scope: "api:global" }));
app.use("/api/auth", limit({ windowMs: 60_000, max: 10, scope: "api:auth" }));

if (config.supabaseAuthEnabled) {
  app.use("/api", (req, res, next) => {
    const options = { storage: supabaseStorageEnabled, social: socialEnabled };
    if (!isLiveCapability(req.method, req.path, options)) {
      return res.status(404).json({ error: "This API capability is not enabled for the verified live schema." });
    }
    return next();
  });
  app.use("/api", createLiveApiRouter({
    queryable: pool,
    authApi: supabaseAuth,
    storageApi: supabaseStorage,
    socialEnabled,
    mediaPostsEnabled,
    mediaUploadsEnabled,
    sessionSecret: process.env.SUPABASE_SESSION_SECRET
  }));
}

if (!config.supabaseAuthEnabled) {
  fs.mkdirSync(config.mediaRoot, { recursive: true });
  app.use("/media", express.static(config.mediaRoot));
}

const upload = multer({
  dest: config.mediaRoot,
  limits: { fileSize: config.maxUploadBytes, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (!acceptsUploadMime(file.mimetype)) return callback(new Error("Unsupported media MIME type"));
    return callback(null, true);
  }
});

app.post("/api/payments/stripe/webhook", async (req, res, next) => {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  const signature = req.headers["stripe-signature"];
  if (!secret) return res.status(503).json({ error: "Payment webhook is not configured" });
  if (!Buffer.isBuffer(req.body) || typeof signature !== "string" || !verifyStripeSignature(req.body, signature, secret)) {
    return res.status(400).json({ error: "Invalid payment signature" });
  }

  let event;
  try {
    event = JSON.parse(req.body.toString("utf8"));
  } catch {
    return res.status(400).json({ error: "Invalid payment event" });
  }
  if (!["checkout.session.completed", "checkout.session.async_payment_succeeded"].includes(event.type) ||
      event.data?.object?.payment_status !== "paid") {
    return res.status(200).json({ received: true });
  }

  const signedSession = event.data.object;
  const userId = z.string().uuid().safeParse(signedSession.client_reference_id);
  const packageId = z.string().regex(/^[a-z0-9_-]{1,40}$/).safeParse(signedSession.metadata?.package_id);
  if (!userId.success || !packageId.success || !event.id || !signedSession.id) {
    return res.status(400).json({ error: "Payment event is missing valid purchase metadata" });
  }
  const expectedLivemode = process.env.STRIPE_LIVEMODE;
  const stripeKey = process.env.STRIPE_SECRET_KEY;
  if (!stripeKey || !["true", "false"].includes(expectedLivemode)) {
    return res.status(503).json({ error: "Payment verification is not fully configured" });
  }
  if (typeof event.livemode !== "boolean" || event.livemode !== (expectedLivemode === "true")) {
    return res.status(400).json({ error: "Payment environment does not match server configuration" });
  }

  let packages;
  try { packages = JSON.parse(process.env.STRIPE_COIN_PACKAGES || "{}"); }
  catch { return res.status(503).json({ error: "Coin purchases are not configured" }); }
  const purchase = z.object({
    priceId: z.string().regex(/^price_[A-Za-z0-9]+$/),
    coins: z.number().int().positive().safe()
  }).safeParse(packages[packageId.data]);
  if (!purchase.success) return res.status(400).json({ error: "Unknown payment package" });

  let session;
  try {
    const response = await fetch(
      `https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(signedSession.id)}?expand%5B%5D=line_items`,
      { headers: { Authorization: `Bearer ${stripeKey}` } }
    );
    if (!response.ok) return res.status(502).json({ error: "Payment provider verification failed" });
    session = await response.json();
  } catch (error) {
    return next(error);
  }
  const lineItem = session.line_items?.data?.[0];
  if (session.status !== "complete" || session.mode !== "payment" || session.payment_status !== "paid" ||
      session.client_reference_id !== userId.data || session.metadata?.package_id !== packageId.data ||
      session.metadata?.user_id !== userId.data || Number(session.metadata?.coins) !== purchase.data.coins ||
      lineItem?.price?.id !== purchase.data.priceId || lineItem.quantity !== 1 ||
      !Number.isSafeInteger(session.amount_total) || session.amount_total <= 0 ||
      typeof session.currency !== "string") {
    return res.status(400).json({ error: "Payment details do not match the configured package" });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const recorded = await client.query(
      `INSERT INTO payment_events (provider,event_id,payment_id,user_id,coin_amount,currency,amount_minor)
       VALUES ('stripe',$1,$2,$3,$4,$5,$6)
       ON CONFLICT DO NOTHING
       RETURNING id`,
      [event.id, session.id, userId.data, purchase.data.coins, session.currency, session.amount_total]
    );
    if (recorded.rows[0]) {
      const wallet = await client.query("UPDATE wallets SET coin_balance=coin_balance+$1,updated_at=NOW() WHERE user_id=$2 RETURNING user_id", [purchase.data.coins, userId.data]);
      if (!wallet.rows[0]) throw new Error("Payment references a user without a wallet");
      await client.query(
        `INSERT INTO wallet_ledger (user_id,kind,asset,amount,description,reference_type,reference_id,idempotency_key)
         VALUES ($1,'coin_purchase','coins',$2,'Verified Stripe coin purchase','stripe_session',$3,$4)`,
        [userId.data, purchase.data.coins, session.id, `stripe:${session.id}`]
      );
    }
    await client.query("COMMIT");
    return res.json({ received: true });
  } catch (error) {
    await client.query("ROLLBACK");
    return next(error);
  } finally {
    client.release();
  }
});

app.get("/api/health", (_req, res) => res.json({ ok: true, service: "loopit-api" }));

app.post("/api/auth/register", async (req, res, next) => {
  try {
    if (config.supabaseAuthEnabled) {
      const body = z.object({
        displayName: z.string().trim().min(1).max(80),
        email: z.string().email(),
        password: z.string().min(8).max(128)
      }).parse(req.body);
      const result = await supabaseAuth.signUp(body);
      return res.status(202).json(result);
    }
    const body = z.object({
      handle: z.string().regex(/^[a-zA-Z0-9_]{3,30}$/),
      displayName: z.string().min(1).max(80),
      email: z.string().email(),
      password: z.string().min(8).max(128)
    }).parse(req.body);
    const passwordHash = await bcrypt.hash(body.password, 12);
    const handle = body.handle.replace(/^@/, "").toLowerCase();
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const existing = await client.query(
        "SELECT 1 FROM users WHERE handle=$1 OR email=$2 LIMIT 1",
        [handle, body.email.toLowerCase()]
      );
      if (existing.rows[0]) {
        await client.query("ROLLBACK");
        return res.status(409).json({ error: "Handle or email already exists" });
      }
      const result = await client.query(
        `INSERT INTO users (handle, display_name, email, password_hash)
         VALUES ($1,$2,$3,$4)
         ON CONFLICT DO NOTHING
         RETURNING id, handle, display_name, email, avatar_url, bio, verified, role`,
        [handle, body.displayName, body.email.toLowerCase(), passwordHash]
      );
      if (!result.rows[0]) {
        await client.query("ROLLBACK");
        return res.status(409).json({ error: "Handle or email already exists" });
      }
      await client.query("INSERT INTO wallets (user_id) VALUES ($1)", [result.rows[0].id]);
      await client.query("COMMIT");
      return res.status(201).json({ token: signToken(result.rows[0]), user: result.rows[0] });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  } catch (error) { next(error); }
});

app.post("/api/auth/login", async (req, res, next) => {
  try {
    if (config.supabaseAuthEnabled) {
      const body = z.object({ email: z.string().email(), password: z.string().min(1).max(128) }).parse(req.body);
      const session = await supabaseAuth.signInWithPassword(body);
      if (req.get("x-loopit-client") === "web") {
        setSupabaseSessionCookie(res, session, process.env.SUPABASE_SESSION_SECRET);
        return res.json({ authenticated: true, user: { email: session.identity.email } });
      }
      return res.json({
        token: session.accessToken,
        accessToken: session.accessToken,
        refreshToken: session.refreshToken,
        expiresIn: session.expiresIn,
        user: { email: session.identity.email, authUserId: session.identity.authUserId }
      });
    }
    const body = z.object({ email: z.string().email(), password: z.string() }).parse(req.body);
    const result = await pool.query(
      "SELECT id, handle, display_name, email, avatar_url, bio, verified, role, password_hash FROM users WHERE email=$1",
      [body.email.toLowerCase()]
    );
    const user = result.rows[0];
    if (!user || !(await bcrypt.compare(body.password, user.password_hash))) {
      return res.status(401).json({ error: "Invalid email or password" });
    }
    delete user.password_hash;
    return res.json({ token: signToken(user), user });
  } catch (error) { next(error); }
});

app.post("/api/auth/logout", async (req, res, next) => {
  if (!config.supabaseAuthEnabled) return res.status(404).json({ error: "Not found" });
  const token = getSupabaseAccessToken(req);
  try {
    if (token) await supabaseAuth.signOut(token);
    clearSupabaseSessionCookie(res);
    return res.status(204).end();
  } catch (error) {
    clearSupabaseSessionCookie(res);
    return next(error);
  }
});

app.post("/api/auth/recover", async (req, res, next) => {
  try {
    if (!config.supabaseAuthEnabled) return res.status(404).json({ error: "Not found" });
    const body = z.object({ email: z.string().email() }).parse(req.body);
    await supabaseAuth.recoverPassword(body.email);
    return res.status(202).json({ accepted: true, message: "If the account exists, recovery instructions will be sent." });
  } catch (error) { return next(error); }
});

app.post("/api/auth/refresh", async (req, res, next) => {
  try {
    if (!config.supabaseAuthEnabled) return res.status(404).json({ error: "Not found" });
    const webClient = req.get("x-loopit-client") === "web";
    const refreshToken = webClient
      ? getSupabaseRefreshToken(req)
      : z.string().min(20).max(8192).parse(req.body?.refreshToken);
    if (!refreshToken) {
      clearSupabaseSessionCookie(res);
      return res.status(401).json({ error: "Session expired. Sign in again." });
    }
    const session = await supabaseAuth.refreshSession(refreshToken);
    if (webClient) {
      setSupabaseSessionCookie(res, session, process.env.SUPABASE_SESSION_SECRET);
      return res.json({ refreshed: true });
    }
    return res.json({
      token: session.accessToken,
      accessToken: session.accessToken,
      refreshToken: session.refreshToken,
      expiresIn: session.expiresIn
    });
  } catch (error) {
    if (error instanceof SupabaseAuthApiError && error.status === 401) clearSupabaseSessionCookie(res);
    return next(error);
  }
});

app.post("/api/auth/bootstrap", requireLiveSupabaseBootstrapIdentity, async (req, res, next) => {
  try {
    if (!config.supabaseAuthEnabled) return res.status(404).json({ error: "Not found" });
    const existing = await pool.query(
      "SELECT id,name,email,auth_user_id FROM public.users WHERE auth_user_id=$1",
      [req.authUser.authUserId]
    );
    if (existing.rows[0]) return res.json({ profile: existing.rows[0], created: false });
    const displayName = z.string().trim().min(1).max(80).parse(req.body?.displayName);
    const client = await pool.connect();
    try {
      const result = await bootstrapApplicationProfile(client, req.authUser, displayName);
      return res.status(result.created ? 201 : 200).json(result);
    } finally { client.release(); }
  } catch (error) {
    if (error instanceof LegacyProfileClaimRequiredError) {
      return res.status(409).json({ code: error.code, error: error.message });
    }
    return next(error);
  }
});

app.get("/api/me", requireLiveSupabaseIdentity, (req, res, next) => {
  if (!config.supabaseAuthEnabled) return next();
  return res.json({ user: req.user });
});

app.get("/api/feed", async (_req, res, next) => {
  if (!config.supabaseAuthEnabled) return next();
  try {
    const posts = await listPublishedPosts(pool, { limit: 50 });
    return res.json({
      posts: posts.map((post) => ({
        ...post,
        caption: post.body,
        media_url: null,
        like_count: null
      }))
    });
  } catch (error) { return next(error); }
});

app.get("/api/posts/:id/comments", async (req, res, next) => {
  if (!config.supabaseAuthEnabled) return next();
  try {
    const comments = await listPostComments(pool, req.params.id);
    return res.json({ comments });
  } catch (error) { return next(error); }
});

app.post("/api/posts/:id/comments", requireLiveSupabaseIdentity, limit({ windowMs: 60_000, max: 20 }), async (req, res, next) => {
  if (!config.supabaseAuthEnabled) return next();
  try {
    const body = z.object({ body: z.string().trim().min(1).max(2000) }).parse(req.body);
    const comment = await createPostComment(pool, {
      postId: req.params.id,
      profileId: req.user.id,
      body: body.body
    });
    if (!comment) return res.status(404).json({ error: "Published post not found" });
    return res.status(201).json({ comment });
  } catch (error) { return next(error); }
});

app.post("/api/payments/checkout", requireAuth, limit({ windowMs: 60_000, max: 5 }), async (req, res, next) => {
  try {
    const body = z.object({
      packageId: z.string().regex(/^[a-z0-9_-]{1,40}$/),
      idempotencyKey: z.string().uuid()
    }).parse(req.body);
    let packages;
    try { packages = JSON.parse(process.env.STRIPE_COIN_PACKAGES || "{}"); }
    catch { return res.status(503).json({ error: "Coin purchases are not configured" }); }
    const purchase = z.object({
      priceId: z.string().regex(/^price_[A-Za-z0-9]+$/),
      coins: z.number().int().positive().safe()
    }).safeParse(packages[body.packageId]);
    if (!purchase.success) return res.status(503).json({ error: "Coin purchases are not configured" });
    const stripeKey = process.env.STRIPE_SECRET_KEY;
    const publicUrl = process.env.PUBLIC_APP_URL;
    if (!stripeKey || !publicUrl) return res.status(503).json({ error: "Checkout is not configured" });
    let appUrl;
    try { appUrl = new URL(publicUrl); }
    catch { return res.status(503).json({ error: "Checkout application URL is invalid" }); }
    if (appUrl.protocol !== "https:" && appUrl.hostname !== "localhost") {
      return res.status(503).json({ error: "Checkout requires an HTTPS application URL" });
    }

    const form = new URLSearchParams({
      mode: "payment",
      "line_items[0][price]": purchase.data.priceId,
      "line_items[0][quantity]": "1",
      success_url: `${appUrl.origin}/wallet?checkout=success`,
      cancel_url: `${appUrl.origin}/wallet?checkout=cancelled`,
      client_reference_id: req.user.sub,
      "metadata[user_id]": req.user.sub,
      "metadata[coins]": String(purchase.data.coins),
      "metadata[package_id]": body.packageId
    });
    const stripeResponse = await fetch("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${stripeKey}`,
        "Content-Type": "application/x-www-form-urlencoded",
        "Idempotency-Key": `loopit:${req.user.sub}:${body.idempotencyKey}`
      },
      body: form
    });
    const session = await stripeResponse.json();
    if (!stripeResponse.ok) {
      console.error("Stripe checkout request failed", stripeResponse.status);
      return res.status(502).json({ error: "Payment provider could not start checkout" });
    }
    const checkoutUrl = z.string().url().safeParse(session.url);
    if (!checkoutUrl.success || new URL(checkoutUrl.data).hostname !== "checkout.stripe.com") {
      return res.status(502).json({ error: "Payment provider returned an invalid checkout URL" });
    }
    return res.status(201).json({ checkoutUrl: checkoutUrl.data });
  } catch (error) { next(error); }
});

app.get("/api/me", requireAuth, async (req, res, next) => {
  try {
    const user = await pool.query(
      "SELECT id, handle, display_name, email, avatar_url, bio, verified, role FROM users WHERE id=$1",
      [req.user.sub]
    );
    const wallet = await pool.query("SELECT coin_balance, earnings_cents FROM wallets WHERE user_id=$1", [req.user.sub]);
    res.json({ user: user.rows[0], wallet: wallet.rows[0] || { coin_balance: 0, earnings_cents: 0 } });
  } catch (error) { next(error); }
});

app.patch("/api/me", requireAuth, limit({ windowMs: 60_000, max: 10 }), async (req, res, next) => {
  try {
    const body = z.object({
      displayName: z.string().trim().min(1).max(80).optional(),
      bio: z.string().max(300).nullable().optional(),
      avatarUrl: z.string().url().nullable().optional()
    }).parse(req.body);
    if (Object.keys(body).length === 0) return res.status(400).json({ error: "No profile fields supplied" });

    if (body.avatarUrl) {
      const avatar = await pool.query(
        "SELECT 1 FROM media_uploads WHERE uploader_id=$1 AND public_url=$2 AND media_type LIKE 'image/%'",
        [req.user.sub, body.avatarUrl]
      );
      if (!avatar.rows[0]) return res.status(403).json({ error: "Avatar must be an image uploaded by this account" });
    }

    const assignments = ["updated_at=NOW()"];
    const values = [];
    if (body.displayName !== undefined) {
      values.push(body.displayName);
      assignments.push(`display_name=$${values.length}`);
    }
    if (body.bio !== undefined) {
      values.push(body.bio);
      assignments.push(`bio=$${values.length}`);
    }
    if (body.avatarUrl !== undefined) {
      values.push(body.avatarUrl);
      assignments.push(`avatar_url=$${values.length}`);
    }
    values.push(req.user.sub);
    const result = await pool.query(
      `UPDATE users SET ${assignments.join(",")} WHERE id=$${values.length}
       RETURNING id,handle,display_name,email,avatar_url,bio,verified,role`,
      values
    );
    if (!result.rows[0]) return res.status(404).json({ error: "Account not found" });
    return res.json({ user: result.rows[0] });
  } catch (error) { return next(error); }
});

app.get("/api/feed", optionalAuth, async (req, res, next) => {
  try {
    const mode = req.query.mode === "following" ? "following" : "for-you";
    const params = [];
    let where = "";
    if (mode === "following" && !req.user?.sub) return res.status(401).json({ error: "Sign in to view your following feed" });
    if (mode === "following") {
      params.push(req.user.sub);
      where = "WHERE p.author_id IN (SELECT following_id FROM follows WHERE follower_id=$1)";
    }
    const result = await pool.query(
      `SELECT p.*, u.handle, u.display_name, u.avatar_url, u.verified
       FROM posts p JOIN users u ON u.id=p.author_id ${where}
       ORDER BY p.created_at DESC LIMIT 50`,
      params
    );
    res.json({ posts: result.rows });
  } catch (error) { next(error); }
});

app.post("/api/upload", requireAuth, limit({ windowMs: 60_000, max: 5 }), upload.single("media"), async (req, res, next) => {
  if (!req.file) return res.status(400).json({ error: "Media file required" });
  try {
    if (!await inspectMediaFile(req.file.path, req.file.mimetype)) {
      await fs.promises.unlink(req.file.path);
      return res.status(415).json({ error: "File content does not match an allowed image or video type" });
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [req.user.sub]);
      const usage = await client.query(
        "SELECT COALESCE(SUM(size_bytes),0)::bigint AS bytes FROM media_uploads WHERE uploader_id=$1 AND created_at>=date_trunc('day',NOW())",
        [req.user.sub]
      );
      if (Number(usage.rows[0].bytes) + req.file.size > config.dailyUploadBytes) {
        await client.query("ROLLBACK");
        await fs.promises.unlink(req.file.path);
        return res.status(413).json({ error: "Daily media upload quota exceeded" });
      }
      const publicUrl = `${process.env.MEDIA_PUBLIC_URL || "/media"}/${req.file.filename}`;
      await client.query(
        "INSERT INTO media_uploads (uploader_id,storage_key,public_url,media_type,size_bytes) VALUES ($1,$2,$3,$4,$5)",
        [req.user.sub, req.file.filename, publicUrl, req.file.mimetype, req.file.size]
      );
      await client.query("COMMIT");
      return res.status(201).json({ url: publicUrl, name: req.file.originalname, mimeType: req.file.mimetype });
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      await fs.promises.unlink(req.file.path).catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  } catch (error) { next(error); }
});

app.post("/api/posts", requireAuth, async (req, res, next) => {
  try {
    const body = z.object({ mediaUrl: z.string().min(1), mediaType: z.string().default("video"), caption: z.string().max(2200).optional(), thumbnailUrl: z.string().optional() }).parse(req.body);
    const media = await pool.query(
      "SELECT id,media_type FROM media_uploads WHERE uploader_id=$1 AND public_url=$2",
      [req.user.sub, body.mediaUrl]
    );
    if (!media.rows[0]) return res.status(403).json({ error: "Post media must be uploaded by this account" });
    const result = await pool.query(
      `INSERT INTO posts (author_id, media_url, media_type, caption, thumbnail_url, media_upload_id)
       VALUES ($1,$2,$3,$4,$5,$6)
       RETURNING *`,
      [req.user.sub, body.mediaUrl, media.rows[0].media_type, body.caption || null, body.thumbnailUrl || null, media.rows[0].id]
    );
    res.status(201).json({ post: result.rows[0] });
  } catch (error) { next(error); }
});

app.get("/api/posts/:id/comments", async (req, res, next) => {
  try {
    const postId = z.string().uuid().safeParse(req.params.id);
    if (!postId.success) return res.status(400).json({ error: "Invalid post id" });
    const comments = await pool.query(
      `SELECT c.id,c.body,c.created_at,u.id AS author_id,u.handle,u.display_name,u.avatar_url
       FROM comments c JOIN users u ON u.id=c.author_id
       WHERE c.post_id=$1 ORDER BY c.created_at ASC LIMIT 100`,
      [postId.data]
    );
    return res.json({ comments: comments.rows });
  } catch (error) { return next(error); }
});

app.get("/api/search", limit({ windowMs: 60_000, max: 30 }), async (req, res, next) => {
  try {
    const query = z.string().trim().min(2).max(40).safeParse(req.query.q);
    if (!query.success) return res.status(400).json({ error: "Search query must be 2–40 characters" });
    const pattern = `%${query.data.replace(/[\\%_]/g, "\\$&")}%`;
    const users = await pool.query(
      `SELECT id,handle,display_name,avatar_url,verified FROM users
       WHERE handle ILIKE $1 ESCAPE '\\' OR display_name ILIKE $1 ESCAPE '\\'
       ORDER BY handle LIMIT 20`,
      [pattern]
    );
    return res.json({ users: users.rows });
  } catch (error) { return next(error); }
});

app.post("/api/posts/:id/comments", requireAuth, limit({ windowMs: 60_000, max: 20 }), async (req, res, next) => {
  try {
    const postId = z.string().uuid().safeParse(req.params.id);
    const body = z.object({ body: z.string().trim().min(1).max(2000) }).parse(req.body);
    if (!postId.success) return res.status(400).json({ error: "Invalid post id" });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const comment = await client.query(
        "INSERT INTO comments (post_id,author_id,body) VALUES ($1,$2,$3) RETURNING id,post_id,author_id,body,created_at",
        [postId.data, req.user.sub, body.body]
      );
      await client.query("UPDATE posts SET comment_count=comment_count+1 WHERE id=$1", [postId.data]);
      await client.query("COMMIT");
      return res.status(201).json({ comment: comment.rows[0] });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  } catch (error) { return next(error); }
});

app.post("/api/posts/:id/like", requireAuth, limit({ windowMs: 60_000, max: 60 }), async (req, res, next) => {
  try {
    await pool.query("INSERT INTO likes (user_id, post_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [req.user.sub, req.params.id]);
    await pool.query("UPDATE posts SET like_count=(SELECT COUNT(*) FROM likes WHERE post_id=$1) WHERE id=$1", [req.params.id]);
    res.json({ ok: true });
  } catch (error) { next(error); }
});

app.delete("/api/posts/:id/like", requireAuth, limit({ windowMs: 60_000, max: 60 }), async (req, res, next) => {
  try {
    await pool.query("DELETE FROM likes WHERE user_id=$1 AND post_id=$2", [req.user.sub, req.params.id]);
    await pool.query("UPDATE posts SET like_count=(SELECT COUNT(*) FROM likes WHERE post_id=$1) WHERE id=$1", [req.params.id]);
    res.json({ ok: true });
  } catch (error) { next(error); }
});

app.get("/api/users/:handle", async (req, res, next) => {
  try {
    const user = await pool.query(
      `SELECT u.id,u.handle,u.display_name,u.avatar_url,u.bio,u.verified,
       (SELECT COUNT(*) FROM follows WHERE following_id=u.id)::int AS followers,
       (SELECT COUNT(*) FROM follows WHERE follower_id=u.id)::int AS following
       FROM users u WHERE u.handle=$1`,
      [req.params.handle.replace(/^@/, "").toLowerCase()]
    );
    if (!user.rows[0]) return res.status(404).json({ error: "User not found" });
    res.json({ user: user.rows[0] });
  } catch (error) { next(error); }
});

app.post("/api/users/:id/follow", requireAuth, async (req, res, next) => {
  try {
    const target = z.string().uuid().safeParse(req.params.id);
    if (!target.success) return res.status(400).json({ error: "Invalid user id" });
    if (target.data === req.user.sub) return res.status(400).json({ error: "You cannot follow yourself" });
    const user = await pool.query("SELECT 1 FROM users WHERE id=$1", [target.data]);
    if (!user.rows[0]) return res.status(404).json({ error: "User not found" });
    await pool.query("INSERT INTO follows (follower_id, following_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [req.user.sub, target.data]);
    res.json({ following: true });
  } catch (error) { next(error); }
});

app.delete("/api/users/:id/follow", requireAuth, async (req, res, next) => {
  try {
    const target = z.string().uuid().safeParse(req.params.id);
    if (!target.success) return res.status(400).json({ error: "Invalid user id" });
    await pool.query("DELETE FROM follows WHERE follower_id=$1 AND following_id=$2", [req.user.sub, target.data]);
    res.json({ following: false });
  } catch (error) { next(error); }
});

app.get("/api/gifts", requireAuth, async (_req, res, next) => {
  try { res.json({ gifts: (await pool.query("SELECT * FROM gifts WHERE active=true ORDER BY coin_cost")).rows }); }
  catch (error) { next(error); }
});

app.post("/api/gifts/send", requireAuth, limit({ windowMs: 60_000, max: 30 }), async (req, res, next) => {
  let client;
  try {
    const body = z.object({ giftId: z.string().uuid(), recipientId: z.string().uuid(), quantity: z.number().int().min(1).max(100).default(1), liveRoomId: z.string().optional() }).parse(req.body);
    const requestKey = z.string().uuid().safeParse(req.get("Idempotency-Key"));
    if (!requestKey.success) return res.status(400).json({ error: "A UUID Idempotency-Key header is required" });
    if (config.creatorEarningsCentsPerCoin <= 0) return res.status(503).json({ error: "Creator earnings conversion is not configured" });
    if (body.recipientId === req.user.sub) return res.status(400).json({ error: "You cannot send a gift to yourself" });

    client = await pool.connect();
    await client.query("BEGIN");
    const wallets = await client.query(
      "SELECT user_id FROM wallets WHERE user_id = ANY($1::uuid[]) ORDER BY user_id FOR UPDATE",
      [[req.user.sub, body.recipientId]]
    );
    if (wallets.rows.length !== 2) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Recipient wallet not found" });
    }

    const duplicate = await client.query(
      "SELECT id,gift_id,recipient_id,quantity FROM gift_transactions WHERE sender_id=$1 AND idempotency_key=$2",
      [req.user.sub, requestKey.data]
    );
    if (duplicate.rows[0]) {
      const previous = duplicate.rows[0];
      await client.query("COMMIT");
      if (previous.gift_id !== body.giftId || previous.recipient_id !== body.recipientId || previous.quantity !== body.quantity) {
        return res.status(409).json({ error: "Idempotency key was already used for a different gift" });
      }
      const wallet = await pool.query("SELECT coin_balance FROM wallets WHERE user_id=$1", [req.user.sub]);
      return res.json({ ok: true, duplicate: true, coinBalance: wallet.rows[0]?.coin_balance });
    }

    const gift = await client.query("SELECT * FROM gifts WHERE id=$1 AND active=true", [body.giftId]);
    if (!gift.rows[0]) { await client.query("ROLLBACK"); return res.status(404).json({ error: "Gift not found" }); }
    const totalCoins = BigInt(gift.rows[0].coin_cost) * BigInt(body.quantity);
    const earningsCents = totalCoins * BigInt(config.creatorEarningsCentsPerCoin);
    const wallet = await client.query("UPDATE wallets SET coin_balance=coin_balance-$1, updated_at=NOW() WHERE user_id=$2 AND coin_balance>= $1 RETURNING coin_balance", [totalCoins.toString(), req.user.sub]);
    if (!wallet.rows[0]) { await client.query("ROLLBACK"); return res.status(400).json({ error: "Insufficient coin balance" }); }
    const transaction = await client.query(
      `INSERT INTO gift_transactions (sender_id, recipient_id, gift_id, quantity, coin_cost, live_room_id, idempotency_key)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [req.user.sub, body.recipientId, body.giftId, body.quantity, totalCoins.toString(), body.liveRoomId || null, requestKey.data]
    );
    await client.query("UPDATE wallets SET earnings_cents=earnings_cents+$1, updated_at=NOW() WHERE user_id=$2", [earningsCents.toString(), body.recipientId]);
    await client.query(
      `INSERT INTO wallet_ledger (user_id,kind,asset,amount,description,reference_type,reference_id,idempotency_key)
       VALUES ($1,'gift_sent','coins',$2,'Gift sent','gift_transaction',$3,$4),
              ($5,'creator_earning','earnings_cents',$6,'Gift received','gift_transaction',$3,$7)`,
      [req.user.sub, (-totalCoins).toString(), transaction.rows[0].id, `gift:${transaction.rows[0].id}:sender`,
        body.recipientId, earningsCents.toString(), `gift:${transaction.rows[0].id}:recipient`]
    );
    await client.query("COMMIT");
    return res.status(201).json({ ok: true, coinBalance: wallet.rows[0].coin_balance });
  } catch (error) {
    if (client) await client.query("ROLLBACK").catch(() => {});
    return next(error);
  } finally {
    client?.release();
  }
});

app.get("/api/wallet", requireAuth, async (req, res, next) => {
  try {
    const wallet = await pool.query(
      "SELECT coin_balance,earnings_cents,reserved_earnings_cents,(earnings_cents-reserved_earnings_cents) AS available_earnings_cents FROM wallets WHERE user_id=$1",
      [req.user.sub]
    );
    const ledger = await pool.query("SELECT * FROM wallet_ledger WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100", [req.user.sub]);
    res.json({ wallet: wallet.rows[0], ledger: ledger.rows });
  } catch (error) { next(error); }
});

app.post("/api/withdrawals", requireAuth, limit({ windowMs: 60_000, max: 5 }), async (req, res, next) => {
  const client = await pool.connect();
  try {
    const body = z.object({ cents: z.number().int().safe().min(500), payoutDestination: z.string().min(3).max(500) }).parse(req.body);
    const requestKey = z.string().uuid().safeParse(req.get("Idempotency-Key"));
    if (!requestKey.success) return res.status(400).json({ error: "A UUID Idempotency-Key header is required" });
    await client.query("BEGIN");
    await client.query("SELECT user_id FROM wallets WHERE user_id=$1 FOR UPDATE", [req.user.sub]);
    const duplicate = await client.query(
      "SELECT * FROM withdrawal_requests WHERE user_id=$1 AND idempotency_key=$2",
      [req.user.sub, requestKey.data]
    );
    if (duplicate.rows[0]) {
      await client.query("COMMIT");
      return res.json({ withdrawal: duplicate.rows[0], duplicate: true });
    }
    const wallet = await client.query(
      "SELECT earnings_cents,reserved_earnings_cents FROM wallets WHERE user_id=$1",
      [req.user.sub]
    );
    const available = BigInt(wallet.rows[0]?.earnings_cents || 0) - BigInt(wallet.rows[0]?.reserved_earnings_cents || 0);
    if (available < BigInt(body.cents)) {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: "Insufficient available creator earnings" });
    }
    const result = await client.query(
      "INSERT INTO withdrawal_requests (user_id,cents,payout_destination,idempotency_key) VALUES ($1,$2,$3,$4) RETURNING *",
      [req.user.sub, body.cents, body.payoutDestination, requestKey.data]
    );
    await client.query(
      "UPDATE wallets SET reserved_earnings_cents=reserved_earnings_cents+$1,updated_at=NOW() WHERE user_id=$2",
      [body.cents, req.user.sub]
    );
    await client.query(
      `INSERT INTO wallet_ledger (user_id,kind,asset,amount,description,reference_type,reference_id,idempotency_key)
       VALUES ($1,'withdrawal_reserved','earnings_cents',$2,'Creator earnings reserved for withdrawal','withdrawal',$3,$4)`,
      [req.user.sub, -body.cents, result.rows[0].id, `withdrawal:${result.rows[0].id}:reserved`]
    );
    await client.query("COMMIT");
    return res.status(201).json({ withdrawal: result.rows[0] });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    return next(error);
  } finally { client.release(); }
});

app.get("/api/live", async (_req, res, next) => {
  try { res.json({ rooms: (await pool.query("SELECT lr.*,u.handle,u.display_name,u.avatar_url FROM live_rooms lr JOIN users u ON u.id=lr.host_id WHERE lr.status='live' ORDER BY lr.started_at DESC")).rows }); }
  catch (error) { next(error); }
});

app.post("/api/live", requireAuth, async (req, res, next) => {
  try {
    const body = z.object({ title: z.string().min(1).max(100) }).parse(req.body);
    const roomName = `loopit-${req.user.sub}-${Date.now()}`;
    const result = await pool.query("INSERT INTO live_rooms (host_id,title,livekit_room_name,status) VALUES ($1,$2,$3,'live') RETURNING *", [req.user.sub, body.title, roomName]);
    res.status(201).json({ room: result.rows[0], livekitUrl: process.env.LIVEKIT_URL || null });
  } catch (error) { next(error); }
});

app.get("/api/notifications", requireAuth, async (req, res, next) => {
  try { res.json({ notifications: (await pool.query("SELECT * FROM notifications WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100", [req.user.sub])).rows }); }
  catch (error) { next(error); }
});

app.post("/api/push/register", requireAuth, limit({ windowMs: 60_000, max: 10 }), async (req, res, next) => {
  try {
    const body = z.object({
      token: z.string().regex(/^(?:Exponent|Expo)PushToken\[[A-Za-z0-9._-]{10,}\]$/),
      platform: z.enum(["ios", "android"])
    }).parse(req.body);
    const result = await pool.query(
      `INSERT INTO push_devices (user_id,push_token,platform) VALUES ($1,$2,$3)
       ON CONFLICT (push_token) DO UPDATE SET platform=EXCLUDED.platform,updated_at=NOW()
       WHERE push_devices.user_id=EXCLUDED.user_id
       RETURNING id`,
      [req.user.sub, body.token, body.platform]
    );
    if (!result.rows[0]) return res.status(409).json({ error: "Push token is registered to another account" });
    return res.status(201).json({ registered: true });
  } catch (error) { return next(error); }
});

app.delete("/api/push/register", requireAuth, async (req, res, next) => {
  try {
    const body = z.object({ token: z.string().regex(/^(?:Exponent|Expo)PushToken\[[A-Za-z0-9._-]{10,}\]$/) }).parse(req.body);
    await pool.query("DELETE FROM push_devices WHERE push_token=$1 AND user_id=$2", [body.token, req.user.sub]);
    return res.json({ registered: false });
  } catch (error) { return next(error); }
});

app.post("/api/conversations", requireAuth, async (req, res, next) => {
  const client = await pool.connect();
  try {
    const body = z.object({ recipientId: z.string().uuid() }).parse(req.body);
    if (body.recipientId === req.user.sub) return res.status(400).json({ error: "Cannot start a conversation with yourself" });
    await client.query("BEGIN");
    const [firstUserId, secondUserId] = [req.user.sub, body.recipientId].sort();
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))", [firstUserId, secondUserId]);
    const recipient = await client.query("SELECT 1 FROM users WHERE id=$1", [body.recipientId]);
    if (!recipient.rows[0]) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Recipient not found" });
    }
    const existing = await client.query(
      `SELECT c.id FROM conversations c
       JOIN conversation_members a ON a.conversation_id=c.id AND a.user_id=$1
       JOIN conversation_members b ON b.conversation_id=c.id AND b.user_id=$2
       WHERE (SELECT COUNT(*) FROM conversation_members cm WHERE cm.conversation_id=c.id)=2
       LIMIT 1`,
      [req.user.sub, body.recipientId]
    );
    if (existing.rows[0]) {
      await client.query("COMMIT");
      return res.json({ conversation: existing.rows[0] });
    }
    const conversation = await client.query("INSERT INTO conversations DEFAULT VALUES RETURNING id");
    await client.query(
      "INSERT INTO conversation_members (conversation_id,user_id) VALUES ($1,$2),($1,$3)",
      [conversation.rows[0].id, req.user.sub, body.recipientId]
    );
    await client.query("COMMIT");
    return res.status(201).json({ conversation: conversation.rows[0] });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    return next(error);
  } finally { client.release(); }
});

app.get("/api/conversations", requireAuth, async (req, res, next) => {
  try {
    const conversations = await pool.query(
      `SELECT c.id,c.created_at,
         (SELECT jsonb_build_object('id',u.id,'handle',u.handle,'displayName',u.display_name,'avatarUrl',u.avatar_url)
          FROM conversation_members peer JOIN users u ON u.id=peer.user_id
          WHERE peer.conversation_id=c.id AND peer.user_id<>$1 LIMIT 1) AS peer,
         (SELECT jsonb_build_object('body',m.body,'createdAt',m.created_at)
          FROM messages m WHERE m.conversation_id=c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message
       FROM conversations c JOIN conversation_members mine ON mine.conversation_id=c.id
       WHERE mine.user_id=$1 ORDER BY c.created_at DESC`,
      [req.user.sub]
    );
    return res.json({ conversations: conversations.rows });
  } catch (error) { return next(error); }
});

app.get("/api/conversations/:id/messages", requireAuth, async (req, res, next) => {
  try {
    const conversationId = z.string().uuid().safeParse(req.params.id);
    if (!conversationId.success) return res.status(400).json({ error: "Invalid conversation id" });
    const membership = await pool.query(
      "SELECT 1 FROM conversation_members WHERE conversation_id=$1 AND user_id=$2",
      [conversationId.data, req.user.sub]
    );
    if (!membership.rows[0]) return res.status(404).json({ error: "Conversation not found" });
    const messages = await pool.query(
      `SELECT id,sender_id,body,media_url,created_at FROM messages
       WHERE conversation_id=$1 ORDER BY created_at DESC LIMIT 100`,
      [conversationId.data]
    );
    return res.json({ messages: messages.rows.reverse() });
  } catch (error) { return next(error); }
});

app.post("/api/conversations/:id/messages", requireAuth, limit({ windowMs: 60_000, max: 30 }), async (req, res, next) => {
  try {
    const conversationId = z.string().uuid().safeParse(req.params.id);
    const body = z.object({ body: z.string().trim().min(1).max(2000) }).parse(req.body);
    if (!conversationId.success) return res.status(400).json({ error: "Invalid conversation id" });
    const membership = await pool.query(
      "SELECT 1 FROM conversation_members WHERE conversation_id=$1 AND user_id=$2",
      [conversationId.data, req.user.sub]
    );
    if (!membership.rows[0]) return res.status(404).json({ error: "Conversation not found" });
    const message = await pool.query(
      "INSERT INTO messages (conversation_id,sender_id,body) VALUES ($1,$2,$3) RETURNING id,conversation_id,sender_id,body,created_at",
      [conversationId.data, req.user.sub, body.body]
    );
    io.to(`conversation:${conversationId.data}`).emit("message", message.rows[0]);
    return res.status(201).json({ message: message.rows[0] });
  } catch (error) { return next(error); }
});

io.use((socket, next) => {
  if (config.supabaseAuthEnabled) return next(new Error("Realtime messaging is not enabled for the current live-schema API mode"));
  const token = socket.handshake.auth?.token;
  if (typeof token !== "string") return next(new Error("Authentication required"));
  try {
    const user = verifyToken(token);
    socket.data.userId = user.sub;
    return next();
  } catch {
    return next(new Error("Invalid or expired session"));
  }
});

io.on("connection", (socket) => {
  const consumeSocketQuota = async () => {
    try {
      return await consumeRateLimit({
        queryable: pool,
        hashSecret: rateLimitHashSecret,
        identity: `user:${socket.data.userId}`,
        scope: "socket:events",
        windowMs: 60_000,
        max: 40
      });
    } catch {
      return { allowed: false, retryAfter: 5, unavailable: true };
    }
  };
  socket.on("join:conversation", async (conversationId, acknowledge) => {
    const reply = typeof acknowledge === "function" ? acknowledge : () => {};
    const quota = await consumeSocketQuota();
    if (!quota.allowed) return reply({
      error: quota.unavailable ? "Realtime request protection is temporarily unavailable" : "Too many events; try again later",
      retryAfter: quota.retryAfter
    });
    try {
      const parsed = z.string().uuid().safeParse(conversationId);
      if (!parsed.success) return reply({ error: "Invalid conversation id" });
      const membership = await pool.query(
        "SELECT 1 FROM conversation_members WHERE conversation_id=$1 AND user_id=$2",
        [parsed.data, socket.data.userId]
      );
      if (!membership.rows[0]) return reply({ error: "Conversation not found" });
      socket.join(`conversation:${parsed.data}`);
      return reply({ ok: true });
    } catch (error) {
      console.error("Could not authorize conversation socket join", error);
      return reply({ error: "Could not join conversation" });
    }
  });
  socket.on("message", async (payload, acknowledge) => {
    const reply = typeof acknowledge === "function" ? acknowledge : () => {};
    const quota = await consumeSocketQuota();
    if (!quota.allowed) return reply({
      error: quota.unavailable ? "Realtime request protection is temporarily unavailable" : "Too many events; try again later",
      retryAfter: quota.retryAfter
    });
    try {
      const body = z.object({
        conversationId: z.string().uuid(),
        body: z.string().trim().min(1).max(2000)
      }).parse(payload);
      const membership = await pool.query(
        "SELECT 1 FROM conversation_members WHERE conversation_id=$1 AND user_id=$2",
        [body.conversationId, socket.data.userId]
      );
      if (!membership.rows[0]) return reply({ error: "Conversation not found" });
      const message = await pool.query(
        "INSERT INTO messages (conversation_id,sender_id,body) VALUES ($1,$2,$3) RETURNING id,conversation_id,sender_id,body,created_at",
        [body.conversationId, socket.data.userId, body.body]
      );
      io.to(`conversation:${body.conversationId}`).emit("message", message.rows[0]);
      return reply({ ok: true, message: message.rows[0] });
    } catch (error) {
      if (error?.name !== "ZodError") console.error("Could not persist socket message", error);
      return reply({ error: "Message could not be sent" });
    }
  });
});

app.post("/api/admin/withdrawals/:id/reject", requireAuth, requireAdmin, async (req, res, next) => {
  const client = await pool.connect();
  try {
    const withdrawalId = z.string().uuid().safeParse(req.params.id);
    if (!withdrawalId.success) return res.status(400).json({ error: "Invalid withdrawal id" });
    await client.query("BEGIN");
    const request = await client.query("SELECT * FROM withdrawal_requests WHERE id=$1 FOR UPDATE", [withdrawalId.data]);
    if (!request.rows[0]) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Withdrawal request not found" });
    }
    if (request.rows[0].status !== "pending") {
      await client.query("ROLLBACK");
      return res.status(409).json({ error: "Withdrawal request is no longer pending" });
    }
    const amount = BigInt(request.rows[0].cents);
    const released = await client.query(
      "UPDATE wallets SET reserved_earnings_cents=reserved_earnings_cents-$1,updated_at=NOW() WHERE user_id=$2 AND reserved_earnings_cents >= $1",
      [amount.toString(), request.rows[0].user_id]
    );
    if (!released.rowCount) throw new Error("Withdrawal reservation invariant failed");
    await client.query(
      "INSERT INTO wallet_ledger (user_id,kind,asset,amount,description,reference_type,reference_id,idempotency_key) VALUES ($1,'withdrawal_released','earnings_cents',$2,'Rejected withdrawal released to available balance','withdrawal',$3,$4)",
      [request.rows[0].user_id, amount.toString(), request.rows[0].id, `withdrawal:${request.rows[0].id}:released`]
    );
    const updated = await client.query(
      "UPDATE withdrawal_requests SET status='rejected',resolved_at=NOW() WHERE id=$1 RETURNING *",
      [request.rows[0].id]
    );
    await client.query("COMMIT");
    return res.json({ withdrawal: updated.rows[0] });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    return next(error);
  } finally { client.release(); }
});

app.get("/api/admin/stats", requireAuth, requireAdmin, async (_req, res, next) => {
  try {
    const [users, posts, live, withdrawals] = await Promise.all([
      pool.query("SELECT COUNT(*)::int FROM users"),
      pool.query("SELECT COUNT(*)::int FROM posts"),
      pool.query("SELECT COUNT(*)::int FROM live_rooms WHERE status='live'"),
      pool.query("SELECT COUNT(*)::int FROM withdrawal_requests WHERE status='pending'")
    ]);
    res.json({ users: users.rows[0].count, posts: posts.rows[0].count, live: live.rows[0].count, pendingWithdrawals: withdrawals.rows[0].count });
  } catch (error) { next(error); }
});

app.use((error, _req, res, _next) => {
  if (error instanceof SupabaseStorageError) {
    return res.status(error.status).json({ error: error.message, code: error.code });
  }
  if (error instanceof SupabaseIdentityError || error instanceof SupabaseAuthApiError) {
    return res.status(error.status).json({ error: error.message, code: error.code });
  }
  if (error?.name === "ZodError") return res.status(400).json({ error: "Invalid request", details: error.issues });
  if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") {
    return res.status(413).json({ error: "Media file exceeds the configured file-size limit" });
  }
  if (error instanceof multer.MulterError) return res.status(400).json({ error: "Invalid media upload" });
  if (error?.message === "Unsupported media MIME type") return res.status(415).json({ error: error.message });
  console.error(error);
  res.status(500).json({ error: "Internal server error" });
});

const port = Number(process.env.PORT || 4000);
try {
  const schema = config.supabaseAuthEnabled
    ? await assertLiveSchema(pool)
    : await assertApplicationSchema(pool);
  if (mediaPostsEnabled) await assertMediaSchema(pool);
  await assertRateLimitSchema(pool);
  startRateLimitCleanup(pool);
  console.info(`Validated ${schema.checkedTables.length} database tables and shared rate-limit storage before accepting traffic`);
  server.listen(port, "0.0.0.0", () => console.log(`LOOPIT API listening on http://0.0.0.0:${port}`));
} catch (error) {
  console.error("LOOPIT API startup blocked by database schema compatibility check:", error.message);
  await pool.end();
  process.exitCode = 1;
}

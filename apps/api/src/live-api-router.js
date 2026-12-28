import express from "express";
import { z } from "zod";
import { rateLimit } from "./security.js";
import { SupabaseStorageError } from "./supabase-storage.js";
import {
  createSupabaseIdentityMiddleware, bootstrapApplicationProfile,
  LegacyProfileClaimRequiredError
} from "./supabase-identity.js";
import {
  getSupabaseAccessToken, getSupabaseRefreshToken,
  setSupabaseSessionCookie, clearSupabaseSessionCookie
} from "./supabase-session.js";
import { listPublishedPosts, listPostComments, createPostComment } from "./live-content.js";
import { createPost, attachMedia } from "./live-media.js";
import { countLikes, setLike, setFollow, viewerState, getPublicProfile, search } from "./live-social.js";

export function createLiveApiRouter({
  queryable,
  authApi,
  storageApi = null,
  socialEnabled = false,
  mediaPostsEnabled = false,
  mediaUploadsEnabled = false,
  sessionSecret,
  verifyUser,
  secureCookies = process.env.NODE_ENV === "production"
}) {
  if (!queryable || !authApi || !sessionSecret) {
    throw new Error("Live API router requires a database, Supabase Auth client, and session secret");
  }
  const router = express.Router();
  const limit = (options) => rateLimit({ queryable, hashSecret: process.env.RATE_LIMIT_HASH_SECRET || sessionSecret, ...options });
  const getToken = (req) => getSupabaseAccessToken(req, sessionSecret);
  const identityOptions = { queryable, getToken, ...(verifyUser ? { verifyUser } : {}) };
  const requireIdentity = createSupabaseIdentityMiddleware(identityOptions);
  const requireBootstrapIdentity = createSupabaseIdentityMiddleware({
    ...identityOptions,
    allowUnlinkedProfile: true
  });

  router.post("/auth/register", limit({ windowMs: 60_000, max: 5 }), async (req, res, next) => {
    try {
      const body = z.object({
        displayName: z.string().trim().min(1).max(80),
        email: z.string().email(),
        password: z.string().min(8).max(128)
      }).parse(req.body);
      const redirectTo = req.get("x-loopit-client") === "mobile"
        ? process.env.SUPABASE_MOBILE_REDIRECT_URL
        : process.env.SUPABASE_WEB_REDIRECT_URL;
      const result = await authApi.signUp({ ...body, redirectTo });
      return res.status(202).json(result);
    } catch (error) { return next(error); }
  });

  router.post("/auth/login", limit({ windowMs: 60_000, max: 10 }), async (req, res, next) => {
    try {
      const body = z.object({
        email: z.string().email(),
        password: z.string().min(1).max(128)
      }).parse(req.body);
      const session = await authApi.signInWithPassword(body);
      if (req.get("x-loopit-client") === "web") {
        setSupabaseSessionCookie(res, session, sessionSecret, { secure: secureCookies });
        return res.json({ authenticated: true, user: { email: session.identity.email } });
      }
      return res.json({
        token: session.accessToken,
        accessToken: session.accessToken,
        refreshToken: session.refreshToken,
        expiresIn: session.expiresIn,
        user: { email: session.identity.email, authUserId: session.identity.authUserId }
      });
    } catch (error) { return next(error); }
  });

  router.post("/auth/logout", async (req, res, next) => {
    const token = getToken(req);
    const refreshToken = getSupabaseRefreshToken(req, sessionSecret) || req.body?.refreshToken;
    try {
      if (token || refreshToken) await authApi.signOut(token, refreshToken);
      clearSupabaseSessionCookie(res, { secure: secureCookies });
      return res.status(204).end();
    } catch (error) {
      clearSupabaseSessionCookie(res, { secure: secureCookies });
      return next(error);
    }
  });

  router.post("/auth/recover", limit({ windowMs: 60_000, max: 5 }), async (req, res, next) => {
    try {
      const body = z.object({ email: z.string().email() }).parse(req.body);
      const redirectTo = req.get("x-loopit-client") === "mobile"
        ? (process.env.SUPABASE_MOBILE_RECOVERY_REDIRECT_URL || process.env.SUPABASE_MOBILE_REDIRECT_URL)
        : (process.env.SUPABASE_WEB_RECOVERY_REDIRECT_URL || process.env.SUPABASE_WEB_REDIRECT_URL);
      await authApi.recoverPassword(body.email, redirectTo);
      return res.status(202).json({
        accepted: true,
        message: "If the account exists, password recovery instructions will be sent."
      });
    } catch (error) { return next(error); }
  });

  router.post("/auth/password", requireBootstrapIdentity, limit({ windowMs: 60_000, max: 5 }), async (req, res, next) => {
    try {
      const body = z.object({ password: z.string().min(8).max(128) }).parse(req.body);
      const token = getToken(req);
      const result = await authApi.updatePassword(token, body.password);
      clearSupabaseSessionCookie(res, { secure: secureCookies });
      return res.json(result);
    } catch (error) { return next(error); }
  });

  router.post("/auth/refresh", limit({ windowMs: 60_000, max: 20 }), async (req, res, next) => {
    try {
      const webClient = req.get("x-loopit-client") === "web";
      const refreshToken = webClient
        ? getSupabaseRefreshToken(req, sessionSecret)
        : z.string().min(20).max(8192).parse(req.body?.refreshToken);
      if (!refreshToken) {
        clearSupabaseSessionCookie(res, { secure: secureCookies });
        return res.status(401).json({ error: "Session expired. Sign in again." });
      }
      const session = await authApi.refreshSession(refreshToken);
      if (webClient) {
        setSupabaseSessionCookie(res, session, sessionSecret, { secure: secureCookies });
        return res.json({ refreshed: true });
      }
      return res.json({
        token: session.accessToken,
        accessToken: session.accessToken,
        refreshToken: session.refreshToken,
        expiresIn: session.expiresIn
      });
    } catch (error) {
      if (error?.status === 401) clearSupabaseSessionCookie(res, { secure: secureCookies });
      return next(error);
    }
  });

  router.post("/auth/bootstrap", requireBootstrapIdentity, async (req, res, next) => {
    try {
      const existing = await queryable.query(
        "SELECT id,name,email,auth_user_id FROM public.users WHERE auth_user_id=$1",
        [req.authUser.authUserId]
      );
      if (existing.rows[0]) return res.json({ profile: existing.rows[0], created: false });
      const suppliedName = z.string().trim().min(1).max(80).safeParse(req.body?.displayName);
      const displayName = suppliedName.success ? suppliedName.data : req.authUser.displayName;
      if (!displayName) return res.status(400).json({ error: "A display name is required to create your profile." });
      const client = await queryable.connect();
      try {
        const result = await bootstrapApplicationProfile(client, req.authUser, displayName);
        return res.status(result.created ? 201 : 200).json(result);
      } finally { client.release(); }
    } catch (error) {
      if (error instanceof LegacyProfileClaimRequiredError) {
        clearSupabaseSessionCookie(res, { secure: secureCookies });
        return res.status(409).json({ code: error.code, error: error.message });
      }
      return next(error);
    }
  });

  router.get("/me", requireIdentity, (_req, res) => {
    return res.json({ user: _req.user });
  });

  router.post("/auth/verify-callback", requireBootstrapIdentity, (req, res) => {
    const body = z.object({ type: z.enum(["signup", "recovery", "email_change"]) }).safeParse(req.body);
    if (!body.success) return res.status(400).json({ verified: false, error: "Invalid authentication callback." });
    return res.json({ verified: true, type: body.data.type });
  });

  const mediaEnabled = Boolean(storageApi) && mediaPostsEnabled && mediaUploadsEnabled;

  router.post("/media/upload-intents", (req, res, next) => {
    if (!mediaEnabled) return res.status(503).json({ error: "Photo and video uploads are temporarily disabled." });
    return requireIdentity(req, res, next);
  }, limit({ windowMs: 60_000, max: 5 }), async (req, res, next) => {
      try {
        const body = z.object({
          contentType: z.string().max(100),
          fileSize: z.number().int().positive().max(Number.MAX_SAFE_INTEGER)
        }).parse(req.body);
        const input = { authUserId: req.authUser.authUserId, contentType: body.contentType, fileSize: body.fileSize };
        const intent = body.contentType.startsWith("image/")
          ? await storageApi.createImageUploadIntent(input)
          : await storageApi.createVideoUploadIntent(input);
        return res.status(201).json({ upload: intent });
      } catch (error) {
        if (error instanceof SupabaseStorageError) return res.status(error.status).json({ error: error.message, code: error.code });
        return next(error);
      }
  });

  router.post("/posts", requireIdentity, limit({ windowMs: 60_000, max: 10 }), async (req, res, next) => {
    try {
      const body = z.object({
        title: z.string().trim().min(1).max(120),
        body: z.string().trim().max(2200).default(""),
        mediaPath: z.string().max(200).optional()
      }).parse(req.body);
      let media = null;
      if (body.mediaPath) {
        if (!mediaEnabled) return res.status(503).json({ error: "Photo and video posts are not enabled yet." });
        media = await storageApi.inspectUpload({ authUserId: req.authUser.authUserId, path: body.mediaPath });
      }
      const post = await createPost(queryable, { profileId: req.user.id, title: body.title, body: body.body, media });
      return res.status(201).json({ post });
    } catch (error) {
      if (error?.code === "23505") return res.status(409).json({ error: "That upload is already published." });
      if (error instanceof SupabaseStorageError) return res.status(error.status).json({ error: error.message, code: error.code });
      return next(error);
    }
  });

  router.get("/feed", async (_req, res, next) => {
    try {
      const posts = await listPublishedPosts(queryable, { limit: 50 });
      const likes = socialEnabled ? await countLikes(queryable, posts.map((post) => post.id)) : null;
      return res.json({
        features: { social: socialEnabled, media: mediaEnabled },
        posts: await attachMedia(queryable, mediaEnabled ? storageApi : null, posts.map((post) => ({
          ...post,
          caption: post.body,
          like_count: likes ? likes.get(post.id) || 0 : null
        })))
      });
    } catch (error) { return next(error); }
  });

  router.get("/search", limit({ windowMs: 60_000, max: 30 }), async (req, res, next) => {
    try {
      const term = z.string().trim().min(2).max(60).safeParse(req.query.q);
      if (!term.success) return res.status(400).json({ error: "Enter 2 to 60 characters to search." });
      return res.json(await search(queryable, term.data));
    } catch (error) { return next(error); }
  });

  router.get("/users/:id", async (req, res, next) => {
    try {
      if (!z.string().uuid().safeParse(req.params.id).success) return res.status(404).json({ error: "Profile not found" });
      const profile = await getPublicProfile(queryable, req.params.id, { follows: socialEnabled });
      if (!profile) return res.status(404).json({ error: "Profile not found" });
      profile.posts = await attachMedia(queryable, mediaEnabled ? storageApi : null, profile.posts);
      return res.json({ profile });
    } catch (error) { return next(error); }
  });

  if (socialEnabled) {
    const writeLimit = limit({ windowMs: 60_000, max: 60 });
    const validId = (value) => z.string().uuid().safeParse(value).success;

    router.get("/me/social", requireIdentity, async (req, res, next) => {
      try { return res.json(await viewerState(queryable, req.user.id)); }
      catch (error) { return next(error); }
    });

    const like = (liked) => async (req, res, next) => {
      try {
        if (!validId(req.params.id)) return res.status(404).json({ error: "Published post not found" });
        const result = await setLike(queryable, { postId: req.params.id, profileId: req.user.id, liked });
        if (!result) return res.status(404).json({ error: "Published post not found" });
        return res.json(result);
      } catch (error) { return next(error); }
    };
    router.post("/posts/:id/like", requireIdentity, writeLimit, like(true));
    router.delete("/posts/:id/like", requireIdentity, writeLimit, like(false));

    const follow = (following) => async (req, res, next) => {
      try {
        if (!validId(req.params.id)) return res.status(404).json({ error: "Profile not found" });
        const result = await setFollow(queryable, { targetId: req.params.id, profileId: req.user.id, following });
        if (result.error === "self") return res.status(400).json({ error: "You cannot follow yourself." });
        if (result.error) return res.status(404).json({ error: "Profile not found" });
        return res.json(result);
      } catch (error) { return next(error); }
    };
    router.post("/users/:id/follow", requireIdentity, writeLimit, follow(true));
    router.delete("/users/:id/follow", requireIdentity, writeLimit, follow(false));
  }

  router.get("/posts/:id/comments", async (req, res, next) => {
    try {
      const comments = await listPostComments(queryable, req.params.id);
      return res.json({ comments });
    } catch (error) { return next(error); }
  });

  router.post("/posts/:id/comments", requireIdentity, limit({ windowMs: 60_000, max: 20 }), async (req, res, next) => {
    try {
      const body = z.object({ body: z.string().trim().min(1).max(2000) }).parse(req.body);
      const comment = await createPostComment(queryable, {
        postId: req.params.id,
        profileId: req.user.id,
        body: body.body
      });
      if (!comment) return res.status(404).json({ error: "Published post not found" });
      return res.status(201).json({ comment });
    } catch (error) { return next(error); }
  });

  return router;
}

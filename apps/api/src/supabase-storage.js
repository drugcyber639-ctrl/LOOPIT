import { randomUUID } from "node:crypto";
import { z } from "zod";
import { matchesMediaSignature } from "./security.js";

// Mirrors the MIME types each private bucket accepts.
const VIDEO_TYPES = Object.freeze({ "video/mp4": "mp4", "video/webm": "webm" });
const IMAGE_TYPES = Object.freeze({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" });
const MEDIA_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(mp4|webm|jpg|png|webp)$/;

export class SupabaseStorageError extends Error {
  constructor(code, message, status = 503) {
    super(message);
    this.name = "SupabaseStorageError";
    this.code = code;
    this.status = status;
  }
}

/**
 * Creates one-use, non-upsert signed upload intents for a private bucket.
 * The service-role key stays on the API server. The caller must pass an
 * Auth UUID obtained from server-side Supabase verification, never request data.
 */
export function createSupabaseStorageApi({
  supabaseUrl = process.env.SUPABASE_URL,
  secretKey = process.env.SUPABASE_SECRET_KEY,
  bucket = process.env.SUPABASE_MEDIA_BUCKET,
  maxFileBytes = Number(process.env.SUPABASE_MEDIA_MAX_FILE_BYTES || 0),
  privateBucketConfirmed = process.env.SUPABASE_MEDIA_PRIVATE_BUCKET_CONFIRMED === "true",
  imageBucket = process.env.SUPABASE_IMAGE_BUCKET,
  maxImageBytes = Number(process.env.SUPABASE_IMAGE_MAX_FILE_BYTES || 0),
  fetchImpl = fetch,
  idFactory = randomUUID
} = {}) {
  if (!supabaseUrl || !secretKey || !bucket || !privateBucketConfirmed ||
      !Number.isSafeInteger(maxFileBytes) || maxFileBytes <= 0) {
    throw new SupabaseStorageError(
      "MEDIA_STORAGE_NOT_CONFIGURED",
      "Private media storage is not enabled until its bucket and limits are verified."
    );
  }
  let base;
  try { base = new URL(supabaseUrl); } catch {
    throw new SupabaseStorageError("MEDIA_STORAGE_NOT_CONFIGURED", "Private media storage is not configured.");
  }
  if (base.protocol !== "https:" && !(base.protocol === "http:" && base.hostname === "localhost")) {
    throw new SupabaseStorageError("MEDIA_STORAGE_NOT_CONFIGURED", "Private media storage requires HTTPS.", 503);
  }
  if (!/^[a-z0-9][a-z0-9_-]{1,62}$/.test(bucket)) {
    throw new SupabaseStorageError("MEDIA_STORAGE_NOT_CONFIGURED", "Private media bucket name is invalid.");
  }

  const imagesConfigured = Boolean(imageBucket) && /^[a-z0-9][a-z0-9_-]{1,62}$/.test(imageBucket) &&
    Number.isSafeInteger(maxImageBytes) && maxImageBytes > 0;
  const encodePath = (path) => path.split("/").map(encodeURIComponent).join("/");
  const authHeaders = { apikey: secretKey, Authorization: `Bearer ${secretKey}` };

  async function call(path, options) {
    try {
      return await fetchImpl(new URL(`/storage/v1${path}`, base), { ...options, signal: AbortSignal.timeout(8000) });
    } catch {
      throw new SupabaseStorageError("MEDIA_STORAGE_UNAVAILABLE", "Media storage is temporarily unavailable.");
    }
  }

  // Storage returns signed paths relative to /storage/v1.
  function absoluteUrl(signedPath) {
    const relative = signedPath.startsWith("/") && !signedPath.startsWith("/storage/v1/") && !signedPath.startsWith("//")
      ? `/storage/v1${signedPath}` : signedPath;
    const url = new URL(relative, base);
    if (url.origin !== base.origin) {
      throw new SupabaseStorageError("MEDIA_UPLOAD_INTENT_FAILED", "Storage returned an invalid destination.");
    }
    return url.toString();
  }

  async function createIntent({ authUserId, contentType, fileSize }, { types, targetBucket, limit, label }) {
    const ownerId = z.string().uuid().parse(authUserId);
    const extension = types[contentType];
    if (!extension) {
      throw new SupabaseStorageError("UNSUPPORTED_MEDIA_TYPE",
        `Unsupported ${label} type. Use ${Object.values(types).join(", ")}.`, 415);
    }
    if (!Number.isSafeInteger(fileSize) || fileSize <= 0 || fileSize > limit) {
      throw new SupabaseStorageError("MEDIA_SIZE_LIMIT", `That ${label} is outside the upload size limit.`, 413);
    }
    const objectPath = `${ownerId}/${idFactory()}.${extension}`;
    const response = await call(`/object/upload/sign/${encodeURIComponent(targetBucket)}/${encodePath(objectPath)}`, {
      method: "POST",
      headers: { ...authHeaders, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ upsert: false })
    });
    let result = {};
    try { result = await response.json(); } catch { /* invalid provider response */ }
    const signedPath = result.url || result.signedURL;
    if (!response.ok || typeof signedPath !== "string") {
      throw new SupabaseStorageError("MEDIA_UPLOAD_INTENT_FAILED", "A secure upload could not be authorized.");
    }
    const signedUrl = absoluteUrl(signedPath);
    const token = typeof result.token === "string" ? result.token : new URL(signedUrl).searchParams.get("token");
    if (!token) throw new SupabaseStorageError("MEDIA_UPLOAD_INTENT_FAILED", "A secure upload could not be authorized.");
    return Object.freeze({
      bucket: targetBucket, path: objectPath, token, signedUrl, contentType,
      maxFileBytes: limit, expiresIn: 7200
    });
  }

  function requireImages() {
    if (!imagesConfigured) {
      throw new SupabaseStorageError("MEDIA_STORAGE_NOT_CONFIGURED", "Image uploads are not configured.");
    }
  }

  return Object.freeze({
    async createVideoUploadIntent(input) {
      return createIntent(input, { types: VIDEO_TYPES, targetBucket: bucket, limit: maxFileBytes, label: "video" });
    },

    async createImageUploadIntent(input) {
      requireImages();
      return createIntent(input, { types: IMAGE_TYPES, targetBucket: imageBucket, limit: maxImageBytes, label: "image" });
    },

    // Confirms the object exists, belongs to the caller and really is the media type its name claims.
    async inspectUpload({ authUserId, path }) {
      const invalid = (message, status = 400) => new SupabaseStorageError("MEDIA_INVALID", message, status);
      const [owner, name, ...rest] = String(path).split("/");
      const match = MEDIA_NAME.exec(name || "");
      if (rest.length || !match || owner !== z.string().uuid().parse(authUserId)) {
        throw invalid("That upload does not belong to your account.", 403);
      }
      const extension = match[1];
      const videoType = Object.keys(VIDEO_TYPES).find((type) => VIDEO_TYPES[type] === extension);
      const kind = videoType ? "video" : "image";
      if (kind === "image") requireImages();
      const contentType = videoType || Object.keys(IMAGE_TYPES).find((type) => IMAGE_TYPES[type] === extension);
      const targetBucket = kind === "video" ? bucket : imageBucket;
      const response = await call(`/object/${encodeURIComponent(targetBucket)}/${encodePath(path)}`, {
        headers: { ...authHeaders, Range: "bytes=0-31" }
      });
      if (!response.ok) throw invalid("The upload was not found. Upload the file again.");
      const total = response.headers.get("content-range")?.split("/")[1] ?? response.headers.get("content-length");
      const sizeBytes = Number(total);
      const reader = response.body?.getReader();
      let head = Buffer.alloc(0);
      while (reader && head.length < 16) {
        const { done, value } = await reader.read();
        if (done) break;
        head = Buffer.concat([head, Buffer.from(value)]);
      }
      await reader?.cancel().catch(() => {});
      const limit = kind === "video" ? maxFileBytes : maxImageBytes;
      if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0 || sizeBytes > limit) {
        throw invalid("That file is outside the upload size limit.", 413);
      }
      if (!matchesMediaSignature(head, contentType)) throw invalid("The file content does not match its type.", 415);
      return { kind, bucket: targetBucket, path, contentType, sizeBytes };
    },

    // Short-lived playback URLs for private objects, keyed by object path.
    async createReadUrls(targetBucket, paths) {
      if (!paths.length) return new Map();
      const response = await call(`/object/sign/${encodeURIComponent(targetBucket)}`, {
        method: "POST",
        headers: { ...authHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({ expiresIn: 3600, paths })
      });
      let result = null;
      try { result = await response.json(); } catch { /* invalid provider response */ }
      if (!response.ok || !Array.isArray(result)) {
        throw new SupabaseStorageError("MEDIA_STORAGE_UNAVAILABLE", "Media storage is temporarily unavailable.");
      }
      return new Map(result
        .filter((item) => typeof item.signedURL === "string")
        .map((item) => [item.path, absoluteUrl(item.signedURL)]));
    }
  });
}

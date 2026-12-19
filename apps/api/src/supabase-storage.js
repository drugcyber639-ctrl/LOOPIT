import { randomUUID } from "node:crypto";
import { z } from "zod";

const VIDEO_TYPES = Object.freeze({
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov"
});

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

  return Object.freeze({
    async createVideoUploadIntent({ authUserId, contentType, fileSize }) {
      const ownerId = z.string().uuid().parse(authUserId);
      const extension = VIDEO_TYPES[contentType];
      if (!extension) {
        throw new SupabaseStorageError("UNSUPPORTED_MEDIA_TYPE", "Only MP4, WebM, and QuickTime video uploads are supported.", 415);
      }
      if (!Number.isSafeInteger(fileSize) || fileSize <= 0 || fileSize > maxFileBytes) {
        throw new SupabaseStorageError("MEDIA_SIZE_LIMIT", "Video file size is outside the configured upload limit.", 413);
      }

      const objectPath = `${ownerId}/${idFactory()}.${extension}`;
      const endpoint = new URL(
        `/storage/v1/object/upload/sign/${encodeURIComponent(bucket)}/${objectPath.split("/").map(encodeURIComponent).join("/")}`,
        base
      );
      let response;
      try {
        response = await fetchImpl(endpoint, {
          method: "POST",
          headers: {
            apikey: secretKey,
            Authorization: `Bearer ${secretKey}`,
            "Content-Type": "application/json",
            Accept: "application/json"
          },
          body: JSON.stringify({ upsert: false }),
          signal: AbortSignal.timeout(8000)
        });
      } catch {
        throw new SupabaseStorageError("MEDIA_STORAGE_UNAVAILABLE", "Media storage is temporarily unavailable.");
      }
      let result = {};
      try { result = await response.json(); } catch { /* invalid provider response */ }
      if (!response.ok || typeof result.token !== "string" ||
          typeof (result.url || result.signedURL) !== "string") {
        throw new SupabaseStorageError("MEDIA_UPLOAD_INTENT_FAILED", "A secure upload could not be authorized.");
      }
      const signedPath = result.url || result.signedURL;
      const signedUrl = new URL(signedPath, base).toString();
      if (new URL(signedUrl).origin !== base.origin) {
        throw new SupabaseStorageError("MEDIA_UPLOAD_INTENT_FAILED", "Storage returned an invalid upload destination.");
      }
      return Object.freeze({
        bucket,
        path: objectPath,
        token: result.token,
        signedUrl,
        contentType,
        maxFileBytes,
        expiresIn: 7200
      });
    }
  });
}

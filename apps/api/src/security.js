import fs from "node:fs/promises";
import { createHash } from "node:crypto";

const uploadMimeTypes = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "video/mp4",
  "video/quicktime",
  "video/webm"
]);

export function rateLimit({ windowMs, max }) {
  const windows = new Map();
  let lastCleanup = Date.now();

  return (req, res, next) => {
    const now = Date.now();
    if (now - lastCleanup > windowMs) {
      for (const [key, window] of windows) {
        if (now - window.startedAt >= windowMs) windows.delete(key);
      }
      lastCleanup = now;
    }

    const identity = req.authUser?.authUserId || req.user?.id;
    const bearer = typeof req.headers?.authorization === "string" && req.headers.authorization.startsWith("Bearer ")
      ? req.headers.authorization.slice(7) : null;
    const cookie = typeof req.headers?.cookie === "string"
      ? req.headers.cookie.match(/(?:^|;\\s*)loopit_session=([^;]+)/)?.[1] : null;
    const credential = bearer || cookie;
    const credentialId = credential ? createHash("sha256").update(credential).digest("hex") : null;
    const subject = identity ? `user:${identity}` : credentialId ? `session:${credentialId}` : `ip:${req.ip}`;
    const key = `${subject}:${req.baseUrl}${req.path}`;
    const current = windows.get(key);
    if (!current || now - current.startedAt >= windowMs) {
      windows.set(key, { startedAt: now, count: 1 });
      return next();
    }

    current.count += 1;
    if (current.count > max) {
      res.setHeader("Retry-After", String(Math.ceil((windowMs - (now - current.startedAt)) / 1000)));
      return res.status(429).json({ error: "Too many requests; try again later" });
    }
    return next();
  };
}

export function acceptsUploadMime(mimeType) {
  return uploadMimeTypes.has(mimeType);
}

export async function inspectMediaFile(filePath, declaredMimeType) {
  const file = await fs.open(filePath, "r");
  try {
    const header = Buffer.alloc(16);
    const { bytesRead } = await file.read(header, 0, header.length, 0);
    return matchesMediaSignature(header.subarray(0, bytesRead), declaredMimeType);
  } finally {
    await file.close();
  }
}

export function matchesMediaSignature(bytes, declaredMimeType) {
  return (
      (declaredMimeType === "image/jpeg" && bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) ||
      (declaredMimeType === "image/png" && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) ||
      (declaredMimeType === "image/webp" && bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") ||
      ((declaredMimeType === "video/mp4" || declaredMimeType === "video/quicktime") && bytes.length >= 12 && bytes.toString("ascii", 4, 8) === "ftyp") ||
      (declaredMimeType === "video/webm" && bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])))
  );
}

import { api } from "./api";

// Uploads straight to private Storage with a one-use URL, then publishes the post.
export async function publishVideo(uri: string, mimeType: string, caption: string) {
  if (mimeType === "video/quicktime") {
    throw new Error("QuickTime (.mov) videos are not accepted yet. Record on Android or upload an MP4 on the web.");
  }
  const file = await (await fetch(uri)).blob();
  const { upload } = await api("/api/media/upload-intents", {
    method: "POST",
    body: JSON.stringify({ contentType: mimeType, fileSize: file.size })
  });
  const sent = await fetch(upload.signedUrl, { method: "PUT", headers: { "Content-Type": mimeType }, body: file });
  if (!sent.ok) throw new Error("The video upload failed. Try again.");
  const text = caption.trim();
  return api("/api/posts", {
    method: "POST",
    body: JSON.stringify({ title: text.slice(0, 120) || "Video", body: text, mediaPath: upload.path })
  });
}

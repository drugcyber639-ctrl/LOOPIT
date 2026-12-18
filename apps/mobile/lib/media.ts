import { api } from "./api";

export async function publishVideo(uri: string, fileName: string, mimeType: string, caption: string) {
  const form = new FormData();
  form.append("media", { uri, name: fileName, type: mimeType } as unknown as Blob);
  const uploaded = await api("/api/upload", { method: "POST", body: form });
  return api("/api/posts", {
    method: "POST",
    body: JSON.stringify({ mediaUrl: uploaded.url, mediaType: "video", caption })
  });
}

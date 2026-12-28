const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const comments = new RegExp(`^/posts/${UUID}/comments$`, "i");
const profile = new RegExp(`^/users/${UUID}$`, "i");
const like = new RegExp(`^/posts/${UUID}/like$`, "i");
const follow = new RegExp(`^/users/${UUID}/follow$`, "i");

// Allow-list of routes backed by the verified live schema. Paths are relative to /api.
export function isLiveCapability(method, path, { storage = false, social = false } = {}) {
  if (method === "GET") {
    if (["/health", "/feed", "/me", "/search"].includes(path) || profile.test(path)) return true;
    if (social && path === "/me/social") return true;
    return comments.test(path);
  }
  if (method === "POST") {
    if ([
      "/auth/register", "/auth/login", "/auth/logout", "/auth/recover",
      "/auth/refresh", "/auth/bootstrap", "/auth/password", "/auth/verify-callback", "/posts"
    ].includes(path)) return true;
    if (storage && path === "/media/upload-intents") return true;
    if (social && (like.test(path) || follow.test(path))) return true;
    return comments.test(path);
  }
  if (method === "DELETE") return social && (like.test(path) || follow.test(path));
  return false;
}

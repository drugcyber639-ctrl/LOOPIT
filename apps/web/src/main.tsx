import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:4000";
let webRefreshInFlight: Promise<boolean> | null = null;

async function refreshWebSession() {
  if (webRefreshInFlight) return webRefreshInFlight;
  webRefreshInFlight = (async () => {
    try {
      const response = await fetch(`${API_URL}/api/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Loopit-Client": "web" },
        credentials: "include"
      });
      return response.ok;
    } catch {
      return false;
    }
  })();
  try { return await webRefreshInFlight; }
  finally { webRefreshInFlight = null; }
}

type Post = {
  id: string;
  author_name: string;
  title: string;
  caption?: string;
  media_url?: string | null;
  created_at: string;
};
type Profile = { id: string; name: string; email: string; auth_user_id: string };
type Comment = { id: string; body: string; author_name: string; created_at: string };

type AuthMode = "login" | "register" | "recover" | "reset";

function App() {
  const [posts, setPosts] = useState<Post[]>([]);
  const [commentsByPost, setCommentsByPost] = useState<Record<string, Comment[]>>({});
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [mode, setMode] = useState<AuthMode>("login");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [profile, setProfile] = useState<Profile | null>(null);
  const [recoveryToken, setRecoveryToken] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  async function request(path: string, options: RequestInit = {}) {
    const headers = new Headers(options.headers);
    if (!(options.body instanceof FormData) && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    const send = () => fetch(`${API_URL}${path}`, {
      ...options,
      headers,
      credentials: "include"
    });
    let response = await send();
    const publicAuthPaths = [
      "/api/auth/login", "/api/auth/register", "/api/auth/recover",
      "/api/auth/refresh", "/api/auth/logout", "/api/auth/password"
    ];
    if (response.status === 401 && !publicAuthPaths.includes(path)) {
      if (await refreshWebSession()) response = await send();
    }
    const text = await response.text();
    const data = text ? JSON.parse(text) : {};
    if (!response.ok) throw new Error(data.error || "Request failed");
    return data;
  }

  async function loadFeed() {
    try {
      const feed = await request("/api/feed");
      setPosts(feed.posts);
      const entries = await Promise.all(feed.posts.map(async (post: Post) => {
        try {
          const result = await request(`/api/posts/${post.id}/comments`);
          return [post.id, result.comments] as const;
        } catch {
          return [post.id, []] as const;
        }
      }));
      setCommentsByPost(Object.fromEntries(entries));
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not load published posts");
    }
  }

  async function submitComment(postId: string, event: React.FormEvent) {
    event.preventDefault();
    const body = (commentDrafts[postId] || "").trim();
    if (!body) return;
    try {
      const result = await request(`/api/posts/${postId}/comments`, {
        method: "POST",
        body: JSON.stringify({ body })
      });
      setCommentsByPost((current) => ({
        ...current,
        [postId]: [...(current[postId] || []), result.comment]
      }));
      setCommentDrafts((current) => ({ ...current, [postId]: "" }));
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Comment could not be posted");
    }
  }

  useEffect(() => {
    if (window.location.pathname === "/auth/callback") {
      const callback = new URLSearchParams(window.location.hash.slice(1));
      if (callback.get("type") === "recovery" && callback.get("access_token")) {
        setRecoveryToken(callback.get("access_token") || "");
        setProfile(null);
        setMode("reset");
        setStatus("Choose a new password to finish account recovery.");
      } else {
        setStatus("Email verification completed. Sign in to continue.");
      }
    }
    void loadFeed();
    void request("/api/me").then((data) => setProfile(data.user)).catch(() => setProfile(null));
  }, []);

  async function submitAuth(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setStatus("");
    try {
      if (mode === "register") {
        await request("/api/auth/register", {
          method: "POST",
          headers: { "X-Loopit-Client": "web" },
          body: JSON.stringify({ displayName, email, password })
        });
        setStatus("Account created. Verify your email using the link we sent, then sign in.");
        setMode("login");
        setPassword("");
        return;
      }
      if (mode === "reset") {
        await request("/api/auth/password", {
          method: "POST",
          headers: { Authorization: `Bearer ${recoveryToken}` },
          body: JSON.stringify({ password })
        });
        window.history.replaceState(null, "", window.location.pathname);
        setRecoveryToken("");
        setProfile(null);
        setPassword("");
        setMode("login");
        setStatus("Password updated. Sign in with your new password.");
        return;
      }
      if (mode === "recover") {
        await request("/api/auth/recover", {
          method: "POST",
          headers: { "X-Loopit-Client": "web" },
          body: JSON.stringify({ email })
        });
        setStatus("If the account exists, password recovery instructions will be sent.");
        setMode("login");
        return;
      }

      await request("/api/auth/login", {
        method: "POST",
        headers: { "X-Loopit-Client": "web" },
        body: JSON.stringify({ email, password })
      });
      await request("/api/auth/bootstrap", {
        method: "POST",
        headers: { "X-Loopit-Client": "web" },
        body: JSON.stringify(displayName.trim() ? { displayName: displayName.trim() } : {})
      });
      const data = await request("/api/me");
      setProfile(data.user);
      setStatus(`Signed in as ${data.user.name}`);
    } catch (error) {
      setProfile(null);
      setStatus(error instanceof Error ? error.message : "Authentication failed");
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    try {
      await request("/api/auth/logout", {
        method: "POST",
        headers: { "X-Loopit-Client": "web" }
      });
    } finally {
      setProfile(null);
      setStatus("Signed out");
    }
  }

  const submitLabel = mode === "login" ? "Sign in" : mode === "register" ? "Create account" : mode === "recover" ? "Send recovery email" : "Update password";

  return (
    <main>
      <nav>
        <strong>LOOPIT</strong>
        <div>Home · Discover · LIVE</div>
        {profile && mode !== "reset" ? (
          <div className="login">
            <span>{profile.name}</span>
            <button onClick={logout}>Sign out</button>
          </div>
        ) : (
          <form onSubmit={submitAuth} className="login">
            {mode === "register" ? (
              <input value={displayName} onChange={(event) => setDisplayName(event.target.value)} placeholder="Display name" required />
            ) : null}
            <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="Email" required />
            {mode !== "recover" ? (
              <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder={mode === "reset" ? "New password (8+ characters)" : "Password"} minLength={mode === "reset" ? 8 : undefined} required />
            ) : null}
            <button type="submit" disabled={busy}>{busy ? "Please wait…" : submitLabel}</button>
            <div className="auth-links">
              <button type="button" onClick={() => setMode("login")}>Sign in</button>
              <button type="button" onClick={() => setMode("register")}>Register</button>
              <button type="button" onClick={() => setMode("recover")}>Forgot password</button>
            </div>
          </form>
        )}
      </nav>
      {status ? <p className="status">{status}</p> : null}
      <section className="feed">
        {posts.length === 0 ? (
          <div className="empty">
            <h1>Social media, live and in the loop.</h1>
            <p>No published posts are available yet.</p>
          </div>
        ) : posts.map((post) => (
          <article key={post.id}>
            {post.media_url ? <video src={post.media_url.startsWith("/") ? `${API_URL}${post.media_url}` : post.media_url} controls /> : null}
            <h2>{post.author_name}</h2>
            <h3>{post.title}</h3>
            {post.caption ? <p>{post.caption}</p> : null}
            <small>{new Date(post.created_at).toLocaleString()}</small>
            <section className="comments">
              <strong>Comments</strong>
              {(commentsByPost[post.id] || []).map((comment) => (
                <p key={comment.id}><b>{comment.author_name}</b> {comment.body}</p>
              ))}
              {profile ? (
                <form onSubmit={(event) => submitComment(post.id, event)}>
                  <input value={commentDrafts[post.id] || ""} onChange={(event) => setCommentDrafts((current) => ({ ...current, [post.id]: event.target.value }))} placeholder="Write a comment" maxLength={2000} />
                  <button type="submit">Comment</button>
                </form>
              ) : <small>Sign in to comment.</small>}
            </section>
          </article>
        ))}
      </section>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<App />);

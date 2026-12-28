import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";

const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:4000";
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
  author_id: string;
  like_count?: number | null;
  body?: string;
  author_name: string;
  title: string;
  caption?: string;
  media_url?: string | null;
  media_type?: "video" | "image" | null;
  created_at: string;
};
type Profile = { id: string; name: string; email: string; auth_user_id: string };
type Comment = { id: string; body: string; author_name: string; created_at: string };

type PublicProfile = { id: string; name: string; followers?: number; following?: number; posts: Post[] };
type SearchResults = { users: { id: string; name: string }[]; posts: Post[] };

type AuthMode = "login" | "register" | "recover" | "reset";

function Media({ post }: { post: Post }) {
  if (!post.media_url) return null;
  const src = post.media_url.startsWith("/") ? `${API_URL}${post.media_url}` : post.media_url;
  return post.media_type === "image"
    ? <img className="media" src={src} alt={post.title} loading="lazy" />
    : <video className="media" src={src} controls playsInline preload="metadata" />;
}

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
  const [feedState, setFeedState] = useState<"loading" | "ready" | "error">("loading");
  const [social, setSocial] = useState(false);
  const [liked, setLiked] = useState<string[]>([]);
  const [followingIds, setFollowingIds] = useState<string[]>([]);
  const [view, setView] = useState<"home" | "discover" | "profile" | "create">("home");
  const [mediaEnabled, setMediaEnabled] = useState(false);
  const [draft, setDraft] = useState<{ title: string; body: string; file: File | null }>({ title: "", body: "", file: null });
  const [publishStep, setPublishStep] = useState("");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResults | null>(null);
  const [viewed, setViewed] = useState<PublicProfile | null>(null);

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
    let data: any = {};
    try { data = text ? JSON.parse(text) : {}; }
    catch { if (response.ok) throw new Error("The server sent an unreadable response"); }
    if (!response.ok) throw new Error(data.error || "Request failed");
    return data;
  }

  async function loadFeed() {
    setFeedState("loading");
    try {
      const feed = await request("/api/feed");
      setPosts(feed.posts);
      setSocial(Boolean(feed.features?.social));
      setMediaEnabled(Boolean(feed.features?.media));
      setFeedState("ready");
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
      setFeedState("error");
      setStatus(error instanceof Error ? error.message : "Could not load published posts");
    }
  }

  function report(error: unknown, fallback: string) {
    setStatus(error instanceof Error ? error.message : fallback);
  }

  async function openProfile(id: string) {
    setView("profile");
    setViewed(null);
    setStatus("");
    try { setViewed((await request(`/api/users/${id}`)).profile); }
    catch (error) { report(error, "Could not load this profile"); setView("home"); }
  }

  async function runSearch(event: React.FormEvent) {
    event.preventDefault();
    if (query.trim().length < 2) return setStatus("Enter at least 2 characters to search.");
    setStatus("");
    try { setResults(await request(`/api/search?q=${encodeURIComponent(query.trim())}`)); }
    catch (error) { report(error, "Search failed"); }
  }

  async function publish(event: React.FormEvent) {
    event.preventDefault();
    if (publishStep || !draft.title.trim()) return;
    setStatus("");
    try {
      let mediaPath: string | undefined;
      if (draft.file) {
        setPublishStep("Uploading…");
        const { upload } = await request("/api/media/upload-intents", {
          method: "POST",
          body: JSON.stringify({ contentType: draft.file.type, fileSize: draft.file.size })
        });
        // Direct to private Storage with a one-use URL; no LOOPIT cookies are sent.
        const sent = await fetch(upload.signedUrl, { method: "PUT", headers: { "Content-Type": draft.file.type }, body: draft.file });
        if (!sent.ok) throw new Error("The file upload failed. Try again.");
        mediaPath = upload.path;
      }
      setPublishStep("Publishing…");
      await request("/api/posts", {
        method: "POST",
        body: JSON.stringify({ title: draft.title.trim(), body: draft.body.trim(), mediaPath })
      });
      setDraft({ title: "", body: "", file: null });
      setView("home");
      await loadFeed();
      setStatus("Published.");
    } catch (error) { report(error, "Could not publish your post"); }
    finally { setPublishStep(""); }
  }

  async function toggleLike(postId: string) {
    const next = !liked.includes(postId);
    try {
      const result = await request(`/api/posts/${postId}/like`, { method: next ? "POST" : "DELETE" });
      setLiked((current) => next ? [...current, postId] : current.filter((id) => id !== postId));
      setPosts((current) => current.map((post) => post.id === postId ? { ...post, like_count: result.likeCount } : post));
    } catch (error) { report(error, "Could not update your like"); }
  }

  async function toggleFollow(userId: string) {
    const next = !followingIds.includes(userId);
    try {
      await request(`/api/users/${userId}/follow`, { method: next ? "POST" : "DELETE" });
      setFollowingIds((current) => next ? [...current, userId] : current.filter((id) => id !== userId));
      if (viewed?.id === userId) await openProfile(userId);
    } catch (error) { report(error, "Could not update follow"); }
  }

  useEffect(() => {
    if (!profile || !social) { setLiked([]); setFollowingIds([]); return; }
    void request("/api/me/social")
      .then((data) => { setLiked(data.likedPostIds); setFollowingIds(data.followingIds); })
      .catch((error) => report(error, "Could not load your likes and follows"));
  }, [profile?.id, social]);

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
    void (async () => {
      if (window.location.pathname === "/auth/callback") {
        const callback = new URLSearchParams(window.location.hash.slice(1));
        const query = new URLSearchParams(window.location.search);
        const providerError = query.get("error_description") || query.get("error") || callback.get("error_description") || callback.get("error");
        const accessToken = callback.get("access_token");
        const callbackType = callback.get("type");
        window.history.replaceState(null, "", window.location.pathname);
        if (providerError || !accessToken || !["signup", "recovery", "email_change"].includes(callbackType || "")) {
          setStatus(providerError ? "This authentication link is invalid or has expired. Request a new link and try again." : "The authentication link is incomplete or invalid. Request a new link and try again.");
        } else {
          try {
            await request("/api/auth/verify-callback", {
              method: "POST",
              headers: { Authorization: `Bearer ${accessToken}` },
              body: JSON.stringify({ type: callbackType })
            });
            if (callbackType === "recovery") {
              setRecoveryToken(accessToken);
              setProfile(null);
              setMode("reset");
              setStatus("Choose a new password to finish account recovery.");
            } else {
              setStatus("Email verified. Sign in to continue.");
            }
          } catch {
            setRecoveryToken("");
            setMode("login");
            setStatus("This authentication link is invalid or has expired. Request a new link and try again.");
          }
        }
      }
      void loadFeed();
      void request("/api/me").then((data) => setProfile(data.user)).catch(() => setProfile(null));
    })();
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
        <div className="tabs">
          <button type="button" aria-current={view === "home"} onClick={() => setView("home")}>Home</button>
          <button type="button" aria-current={view === "discover"} onClick={() => setView("discover")}>Discover</button>
          {profile ? <button type="button" aria-current={view === "create"} onClick={() => setView("create")}>Create</button> : null}
          {profile ? <button type="button" aria-current={view === "profile" && viewed?.id === profile.id} onClick={() => openProfile(profile.id)}>Profile</button> : null}
        </div>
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
      {view === "home" ? (
        <section className="feed">
          {feedState === "loading" ? <div className="empty"><p>Loading posts…</p></div>
          : feedState === "error" ? <div className="empty"><p>Could not load the feed.</p><button onClick={loadFeed}>Try again</button></div>
          : posts.length === 0 ? (
            <div className="empty">
              <h1>Social media, live and in the loop.</h1>
              <p>No published posts are available yet.</p>
            </div>
          ) : posts.map((post) => (
            <article key={post.id}>
              <Media post={post} />
              <header>
                <button className="link" onClick={() => openProfile(post.author_id)}>{post.author_name}</button>
                {social && profile && profile.id !== post.author_id ? (
                  <button onClick={() => toggleFollow(post.author_id)}>{followingIds.includes(post.author_id) ? "Following" : "Follow"}</button>
                ) : null}
              </header>
              <h3>{post.title}</h3>
              {post.caption ? <p>{post.caption}</p> : null}
              <small>{new Date(post.created_at).toLocaleString()}</small>
              {social ? (
                <button className="like" aria-pressed={liked.includes(post.id)} disabled={!profile} onClick={() => toggleLike(post.id)}>
                  {liked.includes(post.id) ? "♥" : "♡"} {post.like_count ?? 0}
                </button>
              ) : null}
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
      ) : view === "create" && profile ? (
        <section className="feed">
          <form className="compose" onSubmit={publish}>
            <input value={draft.title} onChange={(event) => setDraft((d) => ({ ...d, title: event.target.value }))} placeholder="Title" maxLength={120} required />
            <textarea value={draft.body} onChange={(event) => setDraft((d) => ({ ...d, body: event.target.value }))} placeholder="Say something" maxLength={2200} rows={4} />
            {mediaEnabled ? (
              <input type="file" accept="video/mp4,video/webm,image/jpeg,image/png,image/webp" onChange={(event) => setDraft((d) => ({ ...d, file: event.target.files?.[0] || null }))} />
            ) : <small>Photo and video uploads are not enabled on this server yet.</small>}
            <button type="submit" disabled={Boolean(publishStep)}>{publishStep || "Publish"}</button>
          </form>
        </section>
      ) : view === "discover" ? (
        <section className="feed">
          <form className="search" onSubmit={runSearch}>
            <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search people and posts" maxLength={60} />
            <button type="submit">Search</button>
          </form>
          {results ? (
            <>
              {results.users.length + results.posts.length === 0 ? <p className="status">No matches.</p> : null}
              {results.users.map((user) => <button key={user.id} className="row" onClick={() => openProfile(user.id)}>{user.name}</button>)}
              {results.posts.map((post) => (
                <button key={post.id} className="row" onClick={() => openProfile(post.author_id)}>
                  <b>{post.title}</b> · {post.author_name}
                </button>
              ))}
            </>
          ) : null}
        </section>
      ) : (
        <section className="feed">
          {viewed ? (
            <>
              <header>
                <h1>{viewed.name}</h1>
                {social && profile && profile.id !== viewed.id ? (
                  <button onClick={() => toggleFollow(viewed.id)}>{followingIds.includes(viewed.id) ? "Following" : "Follow"}</button>
                ) : null}
              </header>
              <p className="status">
                {viewed.posts.length} posts{social ? ` · ${viewed.followers} followers · ${viewed.following} following` : ""}
              </p>
              {viewed.posts.map((post) => <article key={post.id}><Media post={post} /><h3>{post.title}</h3><p>{post.body}</p></article>)}
            </>
          ) : <p className="status">Loading profile…</p>}
        </section>
      )}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<App />);

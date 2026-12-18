import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:4000";

type Post = { id: string; handle: string; display_name: string; media_url: string; caption?: string; like_count: number };

function App() {
  const [posts, setPosts] = useState<Post[]>([]);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [token, setToken] = useState(localStorage.getItem("loopit_web_token") || "");
  const [status, setStatus] = useState("");

  async function request(path: string, options: RequestInit = {}) {
    const headers = new Headers(options.headers);
    if (token) headers.set("Authorization", `Bearer ${token}`);
    headers.set("Content-Type", "application/json");
    const response = await fetch(`${API_URL}${path}`, { ...options, headers });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Request failed");
    return data;
  }

  async function load() {
    try { setPosts((await request("/api/feed")).posts); }
    catch (error) { setStatus(error instanceof Error ? error.message : "Could not load feed"); }
  }

  useEffect(() => { load(); }, []);

  async function login(event: React.FormEvent) {
    event.preventDefault();
    try {
      const data = await request("/api/auth/login", { method: "POST", body: JSON.stringify({ email, password }) });
      localStorage.setItem("loopit_web_token", data.token);
      setToken(data.token);
      setStatus(`Signed in as @${data.user.handle}`);
    } catch (error) { setStatus(error instanceof Error ? error.message : "Login failed"); }
  }

  return (
    <main>
      <nav>
        <strong>LOOPIT</strong>
        <div>Home · Discover · LIVE</div>
        {token ? <button onClick={() => { localStorage.removeItem("loopit_web_token"); setToken(""); }}>Sign out</button> :
          <form onSubmit={login} className="login">
            <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="Email" required />
            <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Password" required />
            <button type="submit">Sign in</button>
          </form>}
      </nav>
      {status ? <p className="status">{status}</p> : null}
      <section className="feed">
        {posts.length === 0 ? <div className="empty"><h1>Social media, live and in the loop.</h1><p>Sign in and publish to start the shared LOOPIT feed.</p></div> :
          posts.map((post) => (
            <article key={post.id}>
              {post.media_url && <video src={post.media_url.startsWith("/") ? `${API_URL}${post.media_url}` : post.media_url} controls />}
              <h2>@{post.handle}</h2>
              {post.caption && <p>{post.caption}</p>}
              <small>{post.like_count} likes</small>
            </article>
          ))}
      </section>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<App />);

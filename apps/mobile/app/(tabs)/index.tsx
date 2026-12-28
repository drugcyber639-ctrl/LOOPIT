import { useEffect, useState } from "react";
import { ActivityIndicator, Image, Pressable, RefreshControl, ScrollView, Text, TextInput, View } from "react-native";
import { ResizeMode, Video } from "expo-av";
import { Link } from "expo-router";
import { api } from "../../lib/api";

type Comment = { id: string; body: string; author_name: string; created_at: string };
type Post = {
  id: string;
  author_name: string;
  title: string;
  caption?: string;
  media_url?: string | null;
  media_type?: "video" | "image" | null;
  created_at: string;
};

export default function HomeScreen() {
  const [posts, setPosts] = useState<Post[]>([]);
  const [commentsByPost, setCommentsByPost] = useState<Record<string, Comment[]>>({});
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [signedIn, setSignedIn] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function load() {
    setLoading(true);
    setError("");
    try {
      const data = await api("/api/feed");
      setPosts(data.posts);
      const profile = await api("/api/me").catch(() => null);
      setSignedIn(Boolean(profile?.user));
      const commentEntries = await Promise.all(data.posts.map(async (post: Post) => {
        const result = await api(`/api/posts/${post.id}/comments`).catch(() => ({ comments: [] }));
        return [post.id, result.comments] as const;
      }));
      setCommentsByPost(Object.fromEntries(commentEntries));
    } catch (reason) {
      setPosts([]);
      setError(reason instanceof Error ? reason.message : "Could not load published posts");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, []);

  async function submitComment(postId: string) {
    const body = (commentDrafts[postId] || "").trim();
    if (!body) return;
    try {
      const result = await api(`/api/posts/${postId}/comments`, {
        method: "POST",
        body: JSON.stringify({ body })
      });
      setCommentsByPost((current) => ({
        ...current,
        [postId]: [...(current[postId] || []), result.comment]
      }));
      setCommentDrafts((current) => ({ ...current, [postId]: "" }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Comment could not be posted");
    }
  }

  return (
    <View style={{ flex: 1, backgroundColor: "#09090b" }}>
      <View style={{ alignItems: "center", paddingTop: 10, paddingBottom: 12 }}>
        <Text style={{ color: "#fff", fontWeight: "900", fontSize: 18 }}>LOOPIT · Published</Text>
      </View>
      {loading ? <ActivityIndicator style={{ marginTop: 40 }} color="#c084fc" /> : (
        <ScrollView refreshControl={<RefreshControl refreshing={loading} onRefresh={load} tintColor="#c084fc" />}>
          {posts.length === 0 ? (
            <View style={{ alignItems: "center", padding: 48 }}>
              <Text style={{ color: "#a1a1aa", textAlign: "center" }}>
                {error || "No published posts yet."}
              </Text>
              <Link href="/auth" style={{ color: "#c084fc", marginTop: 16, fontWeight: "800" }}>Sign in or create an account</Link>
            </View>
          ) : posts.map((post) => (
            <View key={post.id} style={{ marginBottom: 12, padding: 16, backgroundColor: "#18181b", borderRadius: 16 }}>
              {post.media_url && post.media_type === "image" ? (
                <Image source={{ uri: post.media_url }} style={{ width: "100%", height: 420, borderRadius: 12 }} resizeMode="contain" />
              ) : post.media_url ? (
                <Video source={{ uri: post.media_url }} style={{ width: "100%", height: 420, backgroundColor: "#09090b", borderRadius: 12 }}
                  useNativeControls isLooping resizeMode={ResizeMode.COVER} />
              ) : null}
              <Text style={{ color: "#fff", fontWeight: "800", marginTop: 8 }}>{post.author_name}</Text>
              <Text style={{ color: "#e4e4e7", fontSize: 18, fontWeight: "700", marginTop: 8 }}>{post.title}</Text>
              {post.caption ? <Text style={{ color: "#d4d4d8", marginTop: 8, lineHeight: 22 }}>{post.caption}</Text> : null}
              <Text style={{ color: "#71717a", marginTop: 12, fontSize: 12 }}>{new Date(post.created_at).toLocaleString()}</Text>
              <View style={{ borderTopWidth: 1, borderTopColor: "#27272a", marginTop: 14, paddingTop: 12 }}>
                <Text style={{ color: "#fff", fontWeight: "800", marginBottom: 8 }}>Comments</Text>
                {(commentsByPost[post.id] || []).map((comment) => (
                  <Text key={comment.id} style={{ color: "#d4d4d8", marginBottom: 6 }}>
                    <Text style={{ fontWeight: "800", color: "#fff" }}>{comment.author_name} </Text>{comment.body}
                  </Text>
                ))}
                {signedIn ? (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 8 }}>
                    <TextInput value={commentDrafts[post.id] || ""} onChangeText={(value) => setCommentDrafts((current) => ({ ...current, [post.id]: value }))}
                      placeholder="Write a comment" placeholderTextColor="#71717a" maxLength={2000}
                      style={{ flex: 1, color: "#fff", backgroundColor: "#09090b", borderRadius: 10, padding: 10 }} />
                    <Pressable onPress={() => submitComment(post.id)} style={{ backgroundColor: "#7c3aed", borderRadius: 10, padding: 10 }}>
                      <Text style={{ color: "#fff", fontWeight: "800" }}>Send</Text>
                    </Pressable>
                  </View>
                ) : <Link href="/auth" style={{ color: "#c084fc", marginTop: 8 }}>Sign in to comment</Link>}
              </View>
            </View>
          ))}
        </ScrollView>
      )}
    </View>
  );
}

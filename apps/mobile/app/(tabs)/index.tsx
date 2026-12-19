import { useEffect, useState } from "react";
import { ActivityIndicator, RefreshControl, ScrollView, Text, View } from "react-native";
import { ResizeMode, Video } from "expo-av";
import { Link } from "expo-router";
import { api } from "../../lib/api";

type Post = {
  id: string;
  author_name: string;
  title: string;
  caption?: string;
  media_url?: string | null;
  created_at: string;
};

export default function HomeScreen() {
  const [posts, setPosts] = useState<Post[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function load() {
    setLoading(true);
    setError("");
    try {
      const data = await api("/api/feed");
      setPosts(data.posts);
    } catch (reason) {
      setPosts([]);
      setError(reason instanceof Error ? reason.message : "Could not load published posts");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, []);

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
              {post.media_url ? (
                <Video source={{ uri: post.media_url }} style={{ width: "100%", height: 420, backgroundColor: "#09090b", borderRadius: 12 }}
                  useNativeControls isLooping resizeMode={ResizeMode.COVER} />
              ) : null}
              <Text style={{ color: "#fff", fontWeight: "800", marginTop: 8 }}>{post.author_name}</Text>
              <Text style={{ color: "#e4e4e7", fontSize: 18, fontWeight: "700", marginTop: 8 }}>{post.title}</Text>
              {post.caption ? <Text style={{ color: "#d4d4d8", marginTop: 8, lineHeight: 22 }}>{post.caption}</Text> : null}
              <Text style={{ color: "#71717a", marginTop: 12, fontSize: 12 }}>{new Date(post.created_at).toLocaleString()}</Text>
            </View>
          ))}
        </ScrollView>
      )}
    </View>
  );
}

import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { ResizeMode, Video } from "expo-av";
import { Link } from "expo-router";
import { api } from "../../lib/api";

type Post = {
  id: string;
  handle: string;
  display_name: string;
  caption?: string;
  media_url: string;
  like_count: number;
  comment_count: number;
};

export default function HomeScreen() {
  const [tab, setTab] = useState<"for-you" | "following">("for-you");
  const [posts, setPosts] = useState<Post[]>([]);
  const [loading, setLoading] = useState(true);

  async function load() {
    setLoading(true);
    try {
      const data = await api(`/api/feed?mode=${tab}`);
      setPosts(data.posts);
    } catch {
      setPosts([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, [tab]);

  return (
    <View style={{ flex: 1, backgroundColor: "#09090b" }}>
      <View style={{ flexDirection: "row", justifyContent: "center", gap: 24, paddingTop: 10 }}>
        {(["for-you", "following"] as const).map((item) => (
          <Pressable key={item} onPress={() => setTab(item)}>
            <Text style={{ color: tab === item ? "#fff" : "#71717a", fontWeight: "800", textTransform: "capitalize" }}>{item.replace("-", " ")}</Text>
          </Pressable>
        ))}
      </View>
      {loading ? <ActivityIndicator style={{ marginTop: 40 }} color="#c084fc" /> : (
        <ScrollView refreshControl={<RefreshControl refreshing={loading} onRefresh={load} tintColor="#c084fc" />}>
          {posts.length === 0 ? (
            <View style={{ alignItems: "center", padding: 48 }}>
              <Text style={{ color: "#a1a1aa", textAlign: "center" }}>No videos yet. Be the first to share on LOOPIT.</Text>
              <Link href="/(tabs)/create" style={{ color: "#c084fc", marginTop: 16, fontWeight: "800" }}>Create a video</Link>
            </View>
          ) : posts.map((post) => (
            <View key={post.id} style={{ marginBottom: 12 }}>
              {post.media_url.endsWith(".mp4") || post.media_url.includes("video") ? (
                <Video source={{ uri: post.media_url }} style={{ width: "100%", height: 520, backgroundColor: "#18181b" }} useNativeControls={false} isLooping resizeMode={ResizeMode.COVER} shouldPlay />
              ) : null}
              <View style={{ padding: 16 }}>
                <Text style={{ color: "#fff", fontWeight: "800" }}>@{post.handle}</Text>
                {post.caption ? <Text style={{ color: "#d4d4d8", marginTop: 4 }}>{post.caption}</Text> : null}
                <Text style={{ color: "#a1a1aa", marginTop: 8 }}>{post.like_count} likes · {post.comment_count} comments</Text>
              </View>
            </View>
          ))}
        </ScrollView>
      )}
    </View>
  );
}

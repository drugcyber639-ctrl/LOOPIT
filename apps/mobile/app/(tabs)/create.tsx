import { useCallback, useState } from "react";
import { Alert, Pressable, Text, TextInput, View } from "react-native";
import { Link, router, useFocusEffect } from "expo-router";
import { api } from "../../lib/api";

const button = { backgroundColor: "#7c3aed", borderRadius: 14, padding: 16, alignItems: "center", marginTop: 12 } as const;
const input = { color: "#fff", backgroundColor: "#18181b", borderRadius: 14, padding: 16, marginTop: 12 } as const;

export default function CreateScreen() {
  const [signedIn, setSignedIn] = useState(false);
  const [videoEnabled, setVideoEnabled] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);

  useFocusEffect(useCallback(() => {
    api("/api/me").then((data) => setSignedIn(Boolean(data.user))).catch(() => setSignedIn(false));
    api("/api/feed").then((data) => setVideoEnabled(Boolean(data.features?.media))).catch(() => setVideoEnabled(false));
  }, []));

  async function publish() {
    if (busy || !title.trim()) return;
    setBusy(true);
    try {
      await api("/api/posts", { method: "POST", body: JSON.stringify({ title: title.trim(), body: body.trim() }) });
      setTitle("");
      setBody("");
      router.replace("/(tabs)");
    } catch (error) {
      Alert.alert("Could not publish", error instanceof Error ? error.message : "Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={{ flex: 1, backgroundColor: "#09090b", padding: 20 }}>
      {!signedIn ? <Link href="/auth" style={{ color: "#c084fc", fontWeight: "800" }}>Sign in to post</Link> : (
        <>
          <TextInput value={title} onChangeText={setTitle} placeholder="Title" placeholderTextColor="#71717a" maxLength={120} style={input} />
          <TextInput value={body} onChangeText={setBody} placeholder="Say something" placeholderTextColor="#71717a" maxLength={2200} multiline style={[input, { minHeight: 100 }]} />
          <Pressable disabled={busy} onPress={publish} style={[button, { opacity: busy ? 0.6 : 1 }]}>
            <Text style={{ color: "#fff", fontWeight: "900" }}>{busy ? "Publishing…" : "Publish text post"}</Text>
          </Pressable>
          {videoEnabled ? (
            <Pressable onPress={() => router.push("/camera")} style={button}>
              <Text style={{ color: "#fff", fontWeight: "900" }}>Record a video</Text>
            </Pressable>
          ) : <Text style={{ color: "#a1a1aa", marginTop: 16 }}>Video uploads are not enabled on this server yet.</Text>}
        </>
      )}
    </View>
  );
}

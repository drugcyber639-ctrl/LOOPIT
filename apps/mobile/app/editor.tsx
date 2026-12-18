import { useState } from "react";
import { ActivityIndicator, Alert, Pressable, Text, TextInput, View } from "react-native";
import { Video, ResizeMode } from "expo-av";
import { useLocalSearchParams, router } from "expo-router";
import { publishVideo } from "../lib/media";

export default function VideoEditorScreen() {
  const params = useLocalSearchParams<{ uri: string; fileName?: string; mimeType?: string; caption?: string }>();
  const [caption, setCaption] = useState(params.caption || "");
  const [publishing, setPublishing] = useState(false);

  async function publish() {
    if (publishing || typeof params.uri !== "string") return;
    setPublishing(true);
    try {
      await publishVideo(
        params.uri,
        typeof params.fileName === "string" ? params.fileName : "loopit-video.mp4",
        typeof params.mimeType === "string" ? params.mimeType : "video/mp4",
        caption
      );
      Alert.alert("Published", "Your video is live.");
      router.replace("/(tabs)");
    } catch (error) {
      Alert.alert("Upload failed", error instanceof Error ? error.message : "Could not publish video.");
    } finally {
      setPublishing(false);
    }
  }

  if (typeof params.uri !== "string") {
    return <View style={{ flex: 1, backgroundColor: "#09090b", justifyContent: "center", padding: 24 }}><Text style={{ color: "#fff" }}>No video was selected.</Text></View>;
  }

  return (
    <View style={{ flex: 1, backgroundColor: "#09090b", padding: 16 }}>
      <Text style={{ color: "#fff", fontSize: 26, fontWeight: "900" }}>Video preview</Text>
      <Video source={{ uri: params.uri }} style={{ width: "100%", height: 420, backgroundColor: "#18181b", marginTop: 16 }} useNativeControls resizeMode={ResizeMode.CONTAIN} />
      <TextInput value={caption} onChangeText={setCaption} placeholder="Add a caption" placeholderTextColor="#71717a"
        multiline style={{ color: "#fff", backgroundColor: "#18181b", borderRadius: 14, padding: 16, minHeight: 90, marginTop: 12 }} />
      <Pressable disabled={publishing} onPress={publish} style={{ backgroundColor: "#7c3aed", borderRadius: 14, padding: 16, alignItems: "center", marginTop: 12, opacity: publishing ? 0.6 : 1 }}>
        {publishing ? <ActivityIndicator color="#fff" /> : <Text style={{ color: "#fff", fontWeight: "900" }}>Upload and publish</Text>}
      </Pressable>
    </View>
  );
}

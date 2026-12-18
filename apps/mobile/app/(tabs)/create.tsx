import { useState } from "react";
import { Alert, Pressable, Text, TextInput, View } from "react-native";
import * as ImagePicker from "expo-image-picker";
import { router } from "expo-router";
import { publishVideo } from "../../lib/media";

export default function CreateScreen() {
  const [caption, setCaption] = useState("");

  async function pickVideo() {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert("Permission required", "Allow photo library access to upload a video.");
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["videos"], allowsEditing: false, quality: 1 });
    if (result.canceled || !result.assets[0]) return;
    router.push({
      pathname: "/editor",
      params: {
        uri: result.assets[0].uri,
        fileName: result.assets[0].fileName || "loopit-video.mp4",
        mimeType: result.assets[0].mimeType || "video/mp4",
        caption
      }
    });
  }

  return (
    <View style={{ flex: 1, backgroundColor: "#09090b", padding: 16 }}>
      <Text style={{ color: "#fff", fontSize: 28, fontWeight: "900" }}>Create</Text>
      <TextInput value={caption} onChangeText={setCaption} placeholder="Write a caption" placeholderTextColor="#71717a"
        multiline style={{ color: "#fff", backgroundColor: "#18181b", borderRadius: 14, padding: 16, minHeight: 120, marginTop: 16 }} />
      <Pressable onPress={pickVideo} style={{ backgroundColor: "#7c3aed", borderRadius: 14, padding: 16, alignItems: "center", marginTop: 12 }}>
        <Text style={{ color: "#fff", fontWeight: "900" }}>Choose video to edit</Text>
      </Pressable>
      <Pressable onPress={() => router.push("/camera")} style={{ backgroundColor: "#27272a", borderRadius: 14, padding: 16, alignItems: "center", marginTop: 10 }}>
        <Text style={{ color: "#fff", fontWeight: "900" }}>Record with camera</Text>
      </Pressable>
    </View>
  );
}

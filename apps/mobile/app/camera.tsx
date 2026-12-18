import { useRef, useState } from "react";
import { Alert, Pressable, Text, View } from "react-native";
import { CameraView, useCameraPermissions, useMicrophonePermissions } from "expo-camera";
import { router } from "expo-router";

export default function CameraScreen() {
  const camera = useRef<CameraView>(null);
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [microphonePermission, requestMicrophonePermission] = useMicrophonePermissions();
  const [recording, setRecording] = useState(false);

  async function record() {
    if (recording) {
      camera.current?.stopRecording();
      return;
    }
    if (!cameraPermission?.granted) {
      await requestCameraPermission();
      return;
    }
    if (!microphonePermission?.granted) {
      await requestMicrophonePermission();
      return;
    }

    setRecording(true);
    try {
      const result = await camera.current?.recordAsync({ maxDuration: 120 });
      if (result?.uri) {
        const fileName = result.uri.toLowerCase().endsWith(".mov") ? "loopit-recording.mov" : "loopit-recording.mp4";
        const mimeType = fileName.endsWith(".mov") ? "video/quicktime" : "video/mp4";
        router.replace({ pathname: "/editor", params: { uri: result.uri, fileName, mimeType } });
      }
    } catch (error) {
      Alert.alert("Recording failed", error instanceof Error ? error.message : "The camera could not record this video.");
    } finally {
      setRecording(false);
    }
  }

  if (!cameraPermission?.granted || !microphonePermission?.granted) {
    return (
      <View style={{ flex: 1, backgroundColor: "#09090b", justifyContent: "center", padding: 24 }}>
        <Text style={{ color: "#fff", fontSize: 20, fontWeight: "900", textAlign: "center" }}>Camera and microphone access</Text>
        <Text style={{ color: "#a1a1aa", textAlign: "center", marginTop: 8 }}>Allow both permissions to record a LOOPIT video.</Text>
        <Pressable onPress={async () => {
          if (!cameraPermission?.granted) await requestCameraPermission();
          if (!microphonePermission?.granted) await requestMicrophonePermission();
        }} style={{ backgroundColor: "#7c3aed", borderRadius: 14, padding: 16, alignItems: "center", marginTop: 16 }}>
          <Text style={{ color: "#fff", fontWeight: "900" }}>Grant permissions</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: "#09090b" }}>
      <CameraView ref={camera} style={{ flex: 1 }} mode="video" videoQuality="720p" />
      <Pressable onPress={record} style={{ backgroundColor: recording ? "#dc2626" : "#7c3aed", padding: 18, alignItems: "center" }}>
        <Text style={{ color: "#fff", fontWeight: "900" }}>{recording ? "Stop recording" : "Start recording (up to 2 min)"}</Text>
      </Pressable>
    </View>
  );
}

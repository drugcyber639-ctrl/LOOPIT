import { useEffect, useState } from "react";
import { Alert, Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import * as Notifications from "expo-notifications";
import { api, deletePushToken, getPushToken, savePushToken } from "../lib/api";

export default function SettingsScreen() {
  const [pushToken, setPushToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [displayName, setDisplayName] = useState("");
  const [bio, setBio] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);

  useEffect(() => {
    getPushToken().then((token) => setPushToken(token || ""))
      .catch((error) => Alert.alert("Settings", error instanceof Error ? error.message : "Could not load push settings"));
    api("/api/me").then((data) => {
      setDisplayName(data.user.display_name);
      setBio(data.user.bio || "");
    }).catch((error) => Alert.alert("Settings", error instanceof Error ? error.message : "Could not load profile"));
  }, []);

  async function saveProfile() {
    if (savingProfile) return;
    setSavingProfile(true);
    try {
      await api("/api/me", { method: "PATCH", body: JSON.stringify({ displayName, bio }) });
      Alert.alert("Profile saved", "Your profile changes are saved.");
    } catch (error) {
      Alert.alert("Profile settings", error instanceof Error ? error.message : "Could not save your profile.");
    } finally {
      setSavingProfile(false);
    }
  }

  async function togglePush() {
    if (busy) return;
    setBusy(true);
    try {
      if (pushToken) {
        await api("/api/push/register", { method: "DELETE", body: JSON.stringify({ token: pushToken }) });
        await deletePushToken();
        setPushToken("");
        return;
      }
      if (Platform.OS !== "ios" && Platform.OS !== "android") throw new Error("Push notifications require a native app build.");
      let permissions = await Notifications.getPermissionsAsync();
      if (!permissions.granted) permissions = await Notifications.requestPermissionsAsync();
      if (!permissions.granted) throw new Error("Notification permission was not granted.");
      const projectId = process.env.EXPO_PUBLIC_EAS_PROJECT_ID;
      const result = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
      await api("/api/push/register", {
        method: "POST",
        body: JSON.stringify({ token: result.data, platform: Platform.OS })
      });
      await savePushToken(result.data);
      setPushToken(result.data);
    } catch (error) {
      Alert.alert("Notification settings", error instanceof Error ? error.message : "Could not update push settings.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: "#09090b" }} contentContainerStyle={{ padding: 16 }}>
      <Text style={{ color: "#fff", fontSize: 28, fontWeight: "900" }}>Settings</Text>
      <Text style={{ color: "#a1a1aa", marginTop: 16, marginBottom: 8 }}>Profile</Text>
      <TextInput value={displayName} onChangeText={setDisplayName} placeholder="Display name" placeholderTextColor="#71717a"
        style={{ color: "#fff", backgroundColor: "#18181b", borderRadius: 12, padding: 14, marginBottom: 8 }} />
      <TextInput value={bio} onChangeText={setBio} maxLength={300} multiline placeholder="Bio" placeholderTextColor="#71717a"
        style={{ color: "#fff", backgroundColor: "#18181b", borderRadius: 12, padding: 14, minHeight: 80 }} />
      <Pressable disabled={savingProfile} onPress={saveProfile} style={{ backgroundColor: "#27272a", borderRadius: 12, padding: 14, marginTop: 8, opacity: savingProfile ? 0.6 : 1 }}>
        <Text style={{ color: "#fff", fontWeight: "800", textAlign: "center" }}>Save profile</Text>
      </Pressable>
      {["Account", "Privacy", "Notifications", "Push permissions", "Payments", "About LOOPIT", "Safety"].map((label) => (
        <View key={label} style={{ backgroundColor: "#18181b", borderRadius: 12, padding: 16, marginTop: 8 }}>
          <Text style={{ color: "#fff", fontWeight: "800" }}>{label}</Text>
        </View>
      ))}
      <Pressable disabled={busy} onPress={togglePush} style={{ backgroundColor: "#7c3aed", borderRadius: 12, padding: 16, marginTop: 12, opacity: busy ? 0.6 : 1 }}>
        <Text style={{ color: "#fff", fontWeight: "800", textAlign: "center" }}>{pushToken ? "Disable push notifications" : "Enable push notifications"}</Text>
      </Pressable>
    </ScrollView>
  );
}

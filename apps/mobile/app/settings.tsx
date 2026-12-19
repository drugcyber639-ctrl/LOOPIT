import { useEffect, useState } from "react";
import { Alert, Pressable, ScrollView, Text, View } from "react-native";
import { router } from "expo-router";
import { api, logout } from "../lib/api";

type Profile = { id: string; name: string; email: string };

export default function SettingsScreen() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api("/api/me").then((data) => setProfile(data.user))
      .catch((error) => Alert.alert("Account", error instanceof Error ? error.message : "Could not load your profile."));
  }, []);

  async function signOut() {
    if (busy) return;
    setBusy(true);
    try {
      await logout();
      router.replace("/auth");
    } catch (error) {
      Alert.alert("Sign out", error instanceof Error ? error.message : "Could not sign out.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: "#09090b" }} contentContainerStyle={{ padding: 16 }}>
      <Text style={{ color: "#fff", fontSize: 28, fontWeight: "900" }}>Settings</Text>
      <View style={{ backgroundColor: "#18181b", borderRadius: 14, padding: 16, marginTop: 18 }}>
        <Text style={{ color: "#a1a1aa", fontSize: 12, fontWeight: "800" }}>SIGNED-IN PROFILE</Text>
        <Text style={{ color: "#fff", fontSize: 18, fontWeight: "800", marginTop: 10 }}>{profile?.name || "Loading profile…"}</Text>
        <Text style={{ color: "#a1a1aa", marginTop: 6 }}>{profile?.email || ""}</Text>
        <Text style={{ color: "#71717a", marginTop: 12, fontSize: 12 }}>
          Profile identity is mapped through your verified Supabase Auth account. Legacy profile ownership is reviewed separately.
        </Text>
      </View>
      <Pressable disabled={busy} onPress={signOut}
        style={{ backgroundColor: "#7c3aed", borderRadius: 12, padding: 16, marginTop: 18, opacity: busy ? 0.6 : 1 }}>
        <Text style={{ color: "#fff", fontWeight: "800", textAlign: "center" }}>{busy ? "Signing out…" : "Sign out"}</Text>
      </Pressable>
    </ScrollView>
  );
}

import { useEffect, useState } from "react";
import { Alert, Pressable, ScrollView, Text, View } from "react-native";
import { Link, router } from "expo-router";
import { api, clearSession } from "../../lib/api";

export default function ProfileScreen() {
  const [session, setSession] = useState<{ user?: { handle: string; display_name: string }; wallet?: { coin_balance: number } } | null>(null);

  useEffect(() => { api("/api/me").then(setSession).catch(() => setSession(null)); }, []);

  async function logout() {
    try {
      await clearSession();
      router.replace("/auth");
    } catch (error) {
      Alert.alert("Sign out failed", error instanceof Error ? error.message : "Could not safely unregister this device.");
    }
  }

  if (!session?.user) {
    return (
      <View style={{ flex: 1, backgroundColor: "#09090b", alignItems: "center", justifyContent: "center", padding: 24 }}>
        <Text style={{ color: "#fff", fontSize: 24, fontWeight: "900" }}>Your profile</Text>
        <Link href="/auth" style={{ color: "#c084fc", marginTop: 16, fontWeight: "800" }}>Sign in or create account</Link>
      </View>
    );
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: "#09090b" }} contentContainerStyle={{ padding: 16 }}>
      <View style={{ alignItems: "center", marginVertical: 20 }}>
        <View style={{ width: 92, height: 92, borderRadius: 46, backgroundColor: "#7c3aed" }} />
        <Text style={{ color: "#fff", fontSize: 24, fontWeight: "900", marginTop: 12 }}>{session.user.display_name}</Text>
        <Text style={{ color: "#a1a1aa" }}>@{session.user.handle}</Text>
        <Text style={{ color: "#d4d4d8", marginTop: 8 }}>{session.wallet?.coin_balance || 0} coins</Text>
      </View>
      {[
        ["Wallet", "/wallet"],
        ["Creator Studio", "/creator"],
        ["Inbox", "/inbox"],
        ["Settings", "/settings"],
        ["Admin dashboard", "/admin"]
      ].map(([label, href]) => (
        <Link key={href} href={href} style={{ color: "#fff", backgroundColor: "#18181b", borderRadius: 12, padding: 16, marginBottom: 8, fontWeight: "800" }}>{label}</Link>
      ))}
      <Pressable onPress={logout} style={{ marginTop: 12 }}>
        <Text style={{ color: "#ef4444", textAlign: "center", fontWeight: "800" }}>Sign out</Text>
      </Pressable>
    </ScrollView>
  );
}

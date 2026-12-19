import { useEffect, useState } from "react";
import { Alert, Linking, Pressable, Text, TextInput, View } from "react-native";
import { router } from "expo-router";
import { API_URL } from "../../lib/api";

export default function AuthCallbackScreen() {
  const [recoveryToken, setRecoveryToken] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const readCallback = (url: string | null) => {
      if (!url) return;
      try {
        const params = new URLSearchParams(new URL(url).hash.slice(1));
        if (params.get("type") === "recovery") setRecoveryToken(params.get("access_token") || "");
      } catch {
        // Invalid callback URLs are ignored.
      }
    };
    void Linking.getInitialURL().then(readCallback);
    const subscription = Linking.addEventListener("url", ({ url }) => readCallback(url));
    return () => subscription.remove();
  }, []);

  async function savePassword() {
    if (busy || password.length < 8 || !recoveryToken) return;
    setBusy(true);
    try {
      const response = await fetch(`${API_URL}/api/auth/password`, {
        method: "POST",
        headers: { "Content-Type": "application/json", authorization: "Bearer " + recoveryToken },
        body: JSON.stringify({ password })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Password could not be updated");
      Alert.alert("Password updated", "Sign in with your new password.");
      router.replace("/auth");
    } catch (error) {
      Alert.alert("Password reset", error instanceof Error ? error.message : "Password could not be updated.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={{ flex: 1, backgroundColor: "#09090b", padding: 24, justifyContent: "center" }}>
      <Text style={{ color: "#fff", fontSize: 28, fontWeight: "900" }}>{recoveryToken ? "Choose a new password" : "Email verified"}</Text>
      <Text style={{ color: "#a1a1aa", marginTop: 12, lineHeight: 22 }}>
        {recoveryToken ? "Enter a new password to complete account recovery." : "Your email verification link has completed. Sign in to continue to your LOOPIT profile."}
      </Text>
      {recoveryToken ? (
        <>
          <TextInput value={password} onChangeText={setPassword} secureTextEntry placeholder="New password (8+ characters)"
            placeholderTextColor="#71717a" style={{ color: "#fff", backgroundColor: "#18181b", borderRadius: 14, padding: 14, marginTop: 20 }} />
          <Pressable disabled={busy || password.length < 8} onPress={savePassword}
            style={{ backgroundColor: busy ? "#52525b" : "#7c3aed", padding: 16, borderRadius: 14, alignItems: "center", marginTop: 16 }}>
            <Text style={{ color: "#fff", fontWeight: "900" }}>{busy ? "Updating…" : "Update password"}</Text>
          </Pressable>
        </>
      ) : (
        <Pressable onPress={() => router.replace("/auth")} style={{ backgroundColor: "#7c3aed", padding: 16, borderRadius: 14, alignItems: "center", marginTop: 24 }}>
          <Text style={{ color: "#fff", fontWeight: "900" }}>Continue to sign in</Text>
        </Pressable>
      )}
    </View>
  );
}

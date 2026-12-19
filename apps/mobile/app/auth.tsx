import { useState } from "react";
import { Alert, Pressable, Text, TextInput, View } from "react-native";
import { router } from "expo-router";
import {
  api, setSession, setPendingDisplayName, getPendingDisplayName,
  clearPendingDisplayName, clearSession
} from "../lib/api";

type AuthMode = "login" | "register" | "recover";

export default function AuthScreen() {
  const [mode, setMode] = useState<AuthMode>("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (busy) return;
    setBusy(true);
    try {
      if (mode === "register") {
        const displayName = name.trim();
        if (!displayName) throw new Error("Enter a display name.");
        await setPendingDisplayName(displayName);
        await api("/api/auth/register", {
          method: "POST",
          headers: { "X-Loopit-Client": "mobile" },
          body: JSON.stringify({ displayName, email, password })
        });
        Alert.alert("Check your email", "We sent a verification link. Verify your email before signing in.");
        setMode("login");
        setPassword("");
        return;
      }

      if (mode === "recover") {
        await api("/api/auth/recover", { method: "POST", headers: { "X-Loopit-Client": "mobile" },
          body: JSON.stringify({ email }) });
        Alert.alert("Check your email", "If an account exists for that address, password recovery instructions will be sent.");
        setMode("login");
        return;
      }

      const data = await api("/api/auth/login", {
        method: "POST",
        headers: { "X-Loopit-Client": "mobile" },
        body: JSON.stringify({ email, password })
      });
      if (!data.accessToken || !data.refreshToken) throw new Error("Authentication did not return a valid session.");
      await setSession(data.accessToken, data.refreshToken);
      const pendingName = await getPendingDisplayName();
      const displayName = name.trim() || pendingName || "";
      try {
        await api("/api/auth/bootstrap", {
          method: "POST",
          body: JSON.stringify(displayName ? { displayName } : {})
        });
        await clearPendingDisplayName();
        router.replace("/(tabs)");
      } catch (error) {
        await clearSession();
        throw error;
      }
    } catch (error) {
      Alert.alert("Account error", error instanceof Error ? error.message : "Could not continue.");
    } finally {
      setBusy(false);
    }
  }

  const title = mode === "login" ? "Welcome back" : mode === "register" ? "Create your account" : "Reset your password";
  const action = mode === "login" ? "Sign in" : mode === "register" ? "Create account" : "Send recovery email";

  return (
    <View style={{ flex: 1, backgroundColor: "#09090b", padding: 20, justifyContent: "center" }}>
      <Text style={{ color: "#fff", fontSize: 32, fontWeight: "900", marginBottom: 8 }}>LOOPIT</Text>
      <Text style={{ color: "#a1a1aa", fontSize: 16, marginBottom: 24 }}>{title}</Text>
      {mode === "register" ? (
        <TextInput value={name} onChangeText={setName} placeholder="Display name" placeholderTextColor="#71717a" style={input} />
      ) : null}
      <TextInput value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" placeholder="Email" placeholderTextColor="#71717a" style={input} />
      {mode !== "recover" ? (
        <TextInput value={password} onChangeText={setPassword} secureTextEntry placeholder="Password" placeholderTextColor="#71717a" style={input} />
      ) : null}
      <Pressable disabled={busy} onPress={submit} style={{ backgroundColor: busy ? "#52525b" : "#7c3aed", borderRadius: 14, padding: 16, alignItems: "center" }}>
        <Text style={{ color: "#fff", fontWeight: "900" }}>{busy ? "Please wait…" : action}</Text>
      </Pressable>
      {mode === "login" ? (
        <Pressable onPress={() => setMode("recover")} style={{ marginTop: 14 }}>
          <Text style={{ color: "#a1a1aa", textAlign: "center" }}>Forgot password?</Text>
        </Pressable>
      ) : null}
      <Pressable onPress={() => setMode(mode === "login" ? "register" : "login")} style={{ marginTop: 16 }}>
        <Text style={{ color: "#c084fc", textAlign: "center" }}>{mode === "login" ? "Create a LOOPIT account" : "Back to sign in"}</Text>
      </Pressable>
    </View>
  );
}

const input = {
  color: "#fff",
  backgroundColor: "#18181b",
  borderRadius: 14,
  padding: 14,
  marginBottom: 10
};

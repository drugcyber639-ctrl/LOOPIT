import { useState } from "react";
import { Alert, Pressable, Text, TextInput, View } from "react-native";
import { router } from "expo-router";
import { api, setSession } from "../lib/api";

export default function AuthScreen() {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [handle, setHandle] = useState("bhadbhabiie");
  const [name, setName] = useState("Bhadbhabiie");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  async function submit() {
    try {
      const data = mode === "login"
        ? await api("/api/auth/login", { method: "POST", body: JSON.stringify({ email, password }) })
        : await api("/api/auth/register", { method: "POST", body: JSON.stringify({ handle, displayName: name, email, password }) });
      await setSession(data.token);
      router.replace("/(tabs)");
    } catch (error) {
      Alert.alert("Account error", error instanceof Error ? error.message : "Could not continue.");
    }
  }

  return (
    <View style={{ flex: 1, backgroundColor: "#09090b", padding: 20, justifyContent: "center" }}>
      <Text style={{ color: "#fff", fontSize: 32, fontWeight: "900", marginBottom: 24 }}>LOOPIT</Text>
      {mode === "register" ? (
        <>
          <TextInput value={name} onChangeText={setName} placeholder="Display name" placeholderTextColor="#71717a" style={input} />
          <TextInput value={handle} onChangeText={setHandle} autoCapitalize="none" placeholder="Username" placeholderTextColor="#71717a" style={input} />
        </>
      ) : null}
      <TextInput value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" placeholder="Email" placeholderTextColor="#71717a" style={input} />
      <TextInput value={password} onChangeText={setPassword} secureTextEntry placeholder="Password" placeholderTextColor="#71717a" style={input} />
      <Pressable onPress={submit} style={{ backgroundColor: "#7c3aed", borderRadius: 14, padding: 16, alignItems: "center" }}>
        <Text style={{ color: "#fff", fontWeight: "900" }}>{mode === "login" ? "Sign in" : "Create account"}</Text>
      </Pressable>
      <Pressable onPress={() => setMode(mode === "login" ? "register" : "login")} style={{ marginTop: 16 }}>
        <Text style={{ color: "#c084fc", textAlign: "center" }}>{mode === "login" ? "Create a LOOPIT account" : "Sign in instead"}</Text>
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

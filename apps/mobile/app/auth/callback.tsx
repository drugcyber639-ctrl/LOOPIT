import { Pressable, Text, View } from "react-native";
import { router } from "expo-router";

export default function AuthCallbackScreen() {
  return (
    <View style={{ flex: 1, backgroundColor: "#09090b", padding: 24, justifyContent: "center" }}>
      <Text style={{ color: "#fff", fontSize: 28, fontWeight: "900" }}>Email verified</Text>
      <Text style={{ color: "#a1a1aa", marginTop: 12, lineHeight: 22 }}>
        Your email verification link has completed. Sign in to continue to your LOOPIT profile.
      </Text>
      <Pressable onPress={() => router.replace("/auth")} style={{ backgroundColor: "#7c3aed", padding: 16, borderRadius: 14, alignItems: "center", marginTop: 24 }}>
        <Text style={{ color: "#fff", fontWeight: "900" }}>Continue to sign in</Text>
      </Pressable>
    </View>
  );
}

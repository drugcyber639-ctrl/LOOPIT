import { Text, View } from "react-native";

export default function PublicProfileScreen() {
  return (
    <View style={{ flex: 1, backgroundColor: "#09090b", alignItems: "center", justifyContent: "center", padding: 24 }}>
      <Text style={{ color: "#fff", fontSize: 24, fontWeight: "900" }}>LOOPIT Profile</Text>
      <Text style={{ color: "#a1a1aa", marginTop: 8 }}>Shared profile data is loaded from /api/users/:handle.</Text>
    </View>
  );
}

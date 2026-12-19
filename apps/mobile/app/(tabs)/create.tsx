import { Text, View } from "react-native";

export default function CreateScreen() {
  return (
    <View style={{ flex: 1, backgroundColor: "#09090b", padding: 20, justifyContent: "center" }}>
      <Text style={{ color: "#fff", fontSize: 28, fontWeight: "900" }}>Create</Text>
      <View style={{ backgroundColor: "#18181b", borderRadius: 16, padding: 18, marginTop: 18 }}>
        <Text style={{ color: "#f4f4f5", fontWeight: "800", fontSize: 16 }}>Private video uploads are not enabled yet</Text>
        <Text style={{ color: "#a1a1aa", marginTop: 10, lineHeight: 22 }}>
          LOOPIT is using the verified Supabase identity and live database schema. Video publishing will be enabled after private Storage buckets, ownership policies, upload signing, and media-to-post authorization are implemented and tested. No public local-disk upload fallback is used.
        </Text>
      </View>
    </View>
  );
}

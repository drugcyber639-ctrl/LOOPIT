import { useLocalSearchParams } from "expo-router";
import { Text, View } from "react-native";

export default function LiveViewerScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <View style={{ flex: 1, backgroundColor: "#09090b", alignItems: "center", justifyContent: "center", padding: 24 }}>
      <Text style={{ color: "#ef4444", fontWeight: "900" }}>● LIVE</Text>
      <Text style={{ color: "#fff", fontSize: 20, marginTop: 12 }}>Room {id}</Text>
      <Text style={{ color: "#a1a1aa", textAlign: "center", marginTop: 8 }}>LiveKit credentials and host/publisher tokens are required to enable real video transport.</Text>
    </View>
  );
}

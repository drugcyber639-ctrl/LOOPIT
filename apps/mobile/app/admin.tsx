import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { api } from "../lib/api";

export default function AdminScreen() {
  const [stats, setStats] = useState<Record<string, number> | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api("/api/admin/stats").then(setStats).catch((reason) => setError(reason instanceof Error ? reason.message : "Forbidden"));
  }, []);

  return (
    <View style={{ flex: 1, backgroundColor: "#09090b", padding: 16 }}>
      <Text style={{ color: "#fff", fontSize: 28, fontWeight: "900" }}>Admin dashboard</Text>
      {error ? <Text style={{ color: "#ef4444", marginTop: 16 }}>{error}</Text> : null}
      {stats ? Object.entries(stats).map(([key, value]) => (
        <View key={key} style={{ backgroundColor: "#18181b", borderRadius: 14, padding: 16, marginTop: 8 }}>
          <Text style={{ color: "#a1a1aa", textTransform: "capitalize" }}>{key}</Text>
          <Text style={{ color: "#fff", fontSize: 28, fontWeight: "900" }}>{value}</Text>
        </View>
      )) : null}
    </View>
  );
}

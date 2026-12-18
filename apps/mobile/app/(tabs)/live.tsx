import { useEffect, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View, Alert } from "react-native";
import { Link } from "expo-router";
import { api } from "../../lib/api";

export default function LiveScreen() {
  const [rooms, setRooms] = useState<Array<{ id: string; title: string; handle: string }>>([]);
  const [title, setTitle] = useState("");

  async function load() {
    try { setRooms((await api("/api/live")).rooms); } catch { setRooms([]); }
  }
  useEffect(() => { load(); }, []);

  async function start() {
    try {
      const data = await api("/api/live", { method: "POST", body: JSON.stringify({ title: title || "LOOPIT Live" }) });
      Alert.alert("LIVE started", data.room.title);
    } catch (error) { Alert.alert("Could not start LIVE", error instanceof Error ? error.message : "Sign in first."); }
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: "#09090b" }} contentContainerStyle={{ padding: 16 }}>
      <Text style={{ color: "#fff", fontSize: 28, fontWeight: "900" }}>LIVE</Text>
      <TextInput value={title} onChangeText={setTitle} placeholder="LIVE title" placeholderTextColor="#71717a"
        style={{ color: "#fff", backgroundColor: "#18181b", borderRadius: 14, padding: 14, marginTop: 16 }} />
      <Pressable onPress={start} style={{ backgroundColor: "#dc2626", borderRadius: 14, padding: 16, alignItems: "center", marginTop: 10 }}>
        <Text style={{ color: "#fff", fontWeight: "900" }}>Go LIVE</Text>
      </Pressable>
      <Text style={{ color: "#fff", fontWeight: "900", marginTop: 24, marginBottom: 10 }}>Discover LIVE</Text>
      {rooms.map((room) => (
        <Link key={room.id} href={{ pathname: "/live/[id]", params: { id: room.id } }} style={{ backgroundColor: "#18181b", color: "#fff", borderRadius: 14, padding: 16, marginBottom: 8 }}>
          {room.title} · @{room.handle}
        </Link>
      ))}
      {rooms.length === 0 ? <Text style={{ color: "#71717a" }}>No active rooms.</Text> : null}
    </ScrollView>
  );
}

import { useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";

export default function DiscoverScreen() {
  const [query, setQuery] = useState("");
  return (
    <ScrollView style={{ flex: 1, backgroundColor: "#09090b" }} contentContainerStyle={{ padding: 16 }}>
      <TextInput value={query} onChangeText={setQuery} placeholder="Search LOOPIT" placeholderTextColor="#71717a"
        style={{ backgroundColor: "#18181b", color: "#fff", borderRadius: 14, padding: 14, marginBottom: 20 }} />
      <Text style={{ color: "#fff", fontSize: 22, fontWeight: "900", marginBottom: 12 }}>Trending</Text>
      {["#loopit", "#live", "#creators", "#music", "#comedy"].map((tag) => (
        <Pressable key={tag} style={{ backgroundColor: "#18181b", borderRadius: 14, padding: 16, marginBottom: 8 }}>
          <Text style={{ color: "#fff", fontWeight: "800" }}>{tag}</Text>
          <Text style={{ color: "#71717a", marginTop: 4 }}>Explore trending content</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

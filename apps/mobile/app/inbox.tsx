import { useEffect, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { router } from "expo-router";
import { api } from "../lib/api";

export default function InboxScreen() {
  const [notifications, setNotifications] = useState<Array<{ id: string; title: string; body?: string }>>([]);
  const [conversations, setConversations] = useState<Array<{ id: string; peer?: { handle: string; displayName: string }; last_message?: { body: string } }>>([]);
  const [query, setQuery] = useState("");
  const [users, setUsers] = useState<Array<{ id: string; handle: string; display_name: string }>>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api("/api/notifications").then((data) => setNotifications(data.notifications))
      .catch((reason) => setError(reason instanceof Error ? reason.message : "Could not load notifications"));
    api("/api/conversations").then((data) => setConversations(data.conversations))
      .catch((reason) => setError(reason instanceof Error ? reason.message : "Could not load conversations"));
  }, []);

  async function searchUsers() {
    if (query.trim().length < 2) return;
    setSearching(true);
    try { setUsers((await api(`/api/search?q=${encodeURIComponent(query.trim())}`)).users); }
    catch (error) { Alert.alert("Search failed", error instanceof Error ? error.message : "Could not search users."); }
    finally { setSearching(false); }
  }

  async function startConversation(userId: string) {
    try {
      const data = await api("/api/conversations", { method: "POST", body: JSON.stringify({ recipientId: userId }) });
      router.push({ pathname: "/chat/[id]", params: { id: data.conversation.id } });
    } catch (error) { Alert.alert("Could not start chat", error instanceof Error ? error.message : "Please try again."); }
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: "#09090b" }} contentContainerStyle={{ padding: 16 }}>
      <Text style={{ color: "#fff", fontSize: 28, fontWeight: "900" }}>Inbox</Text>
      {error ? <Text style={{ color: "#f87171", marginTop: 8 }}>{error}</Text> : null}
      <View style={{ flexDirection: "row", gap: 8, marginTop: 16 }}>
        <TextInput value={query} onChangeText={setQuery} onSubmitEditing={searchUsers} placeholder="Find someone by name or handle" placeholderTextColor="#71717a"
          style={{ flex: 1, color: "#fff", backgroundColor: "#18181b", borderRadius: 14, padding: 14 }} />
        <Pressable onPress={searchUsers} disabled={searching} style={{ backgroundColor: "#7c3aed", borderRadius: 14, padding: 14, justifyContent: "center" }}>
          {searching ? <ActivityIndicator color="#fff" /> : <Text style={{ color: "#fff", fontWeight: "800" }}>Search</Text>}
        </Pressable>
      </View>
      {users.map((user) => (
        <Pressable key={user.id} onPress={() => startConversation(user.id)} style={{ backgroundColor: "#18181b", borderRadius: 12, padding: 14, marginTop: 8 }}>
          <Text style={{ color: "#fff", fontWeight: "800" }}>{user.display_name} · @{user.handle}</Text>
          <Text style={{ color: "#c084fc", marginTop: 4 }}>Message</Text>
        </Pressable>
      ))}
      <Text style={{ color: "#fff", fontWeight: "900", marginTop: 22, marginBottom: 8 }}>Private messages</Text>
      {conversations.map((conversation) => (
        <Pressable key={conversation.id} onPress={() => router.push({ pathname: "/chat/[id]", params: { id: conversation.id } })}
          style={{ backgroundColor: "#18181b", borderRadius: 14, padding: 16, marginBottom: 8 }}>
          <Text style={{ color: "#fff", fontWeight: "800" }}>{conversation.peer?.displayName || `@${conversation.peer?.handle || "conversation"}`}</Text>
          <Text style={{ color: "#a1a1aa", marginTop: 4 }} numberOfLines={1}>{conversation.last_message?.body || "Start a conversation"}</Text>
        </Pressable>
      ))}
      <Text style={{ color: "#fff", fontWeight: "900", marginTop: 22, marginBottom: 8 }}>Notifications</Text>
      {notifications.map((item) => (
        <View key={item.id} style={{ backgroundColor: "#18181b", borderRadius: 14, padding: 16, marginBottom: 8 }}>
          <Text style={{ color: "#fff", fontWeight: "800" }}>{item.title}</Text>
          {item.body ? <Text style={{ color: "#a1a1aa", marginTop: 4 }}>{item.body}</Text> : null}
        </View>
      ))}
      {notifications.length === 0 ? <Text style={{ color: "#71717a" }}>No notifications.</Text> : null}
    </ScrollView>
  );
}

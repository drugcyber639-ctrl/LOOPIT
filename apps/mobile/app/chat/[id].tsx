import { useEffect, useState } from "react";
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { api, connectAuthenticatedSocket } from "../../lib/api";

type Message = { id: string; conversation_id: string; sender_id: string; body: string; created_at: string };

export default function ChatScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [messages, setMessages] = useState<Message[]>([]);
  const [message, setMessage] = useState("");
  const [userId, setUserId] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    let socket: Awaited<ReturnType<typeof connectAuthenticatedSocket>> | undefined;

    setMessages([]);
    setError("");
    setUserId("");
    api("/api/me").then((data) => { if (active) setUserId(data.user.id); })
      .catch((reason) => { if (active) setError(reason instanceof Error ? reason.message : "Could not load your account"); });
    api(`/api/conversations/${id}/messages`)
      .then((data) => { if (active) setMessages(data.messages); })
      .catch((reason) => { if (active) setError(reason instanceof Error ? reason.message : "Could not load messages"); });

    connectAuthenticatedSocket().then((connectedSocket) => {
      if (!active) {
        connectedSocket.disconnect();
        return;
      }
      socket = connectedSocket;
      socket.on("connect", () => {
        socket?.emit("join:conversation", id, (result: { error?: string }) => {
          if (result?.error) setError(result.error);
        });
      });
      socket.on("message", (incoming: Message) => {
        if (incoming.conversation_id !== id) return;
        setMessages((current) => current.some((item) => item.id === incoming.id) ? current : [...current, incoming]);
      });
      socket.on("connect_error", (reason) => setError(reason.message || "Realtime connection failed"));
    }).catch((reason) => {
      if (active) setError(reason instanceof Error ? reason.message : "Could not connect to messaging");
    });

    return () => {
      active = false;
      socket?.disconnect();
    };
  }, [id]);

  async function send() {
    const body = message.trim();
    if (!body) return;
    try {
      const data = await api(`/api/conversations/${id}/messages`, { method: "POST", body: JSON.stringify({ body }) });
      setMessages((current) => current.some((item) => item.id === data.message.id) ? current : [...current, data.message]);
      setMessage("");
      setError("");
    } catch (reason) {
      Alert.alert("Message not sent", reason instanceof Error ? reason.message : "Please try again.");
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: "#09090b" }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16, gap: 8 }}>
        {error ? <Text style={{ color: "#f87171" }}>{error}</Text> : null}
        {messages.map((item) => (
          <View key={item.id} style={{ alignSelf: item.sender_id === userId ? "flex-end" : "flex-start", backgroundColor: item.sender_id === userId ? "#6d28d9" : "#27272a", borderRadius: 14, padding: 12, maxWidth: "85%" }}>
            <Text style={{ color: "#fff" }}>{item.body}</Text>
          </View>
        ))}
        {messages.length === 0 && !error ? <Text style={{ color: "#71717a" }}>Start the conversation.</Text> : null}
      </ScrollView>
      <View style={{ flexDirection: "row", gap: 8, padding: 12, borderTopWidth: 1, borderTopColor: "#27272a" }}>
        <TextInput value={message} onChangeText={setMessage} placeholder="Write a message" placeholderTextColor="#71717a" multiline
          style={{ flex: 1, maxHeight: 100, color: "#fff", backgroundColor: "#18181b", borderRadius: 14, padding: 12 }} />
        <Pressable onPress={send} style={{ justifyContent: "center", backgroundColor: "#7c3aed", borderRadius: 14, paddingHorizontal: 16 }}>
          <Text style={{ color: "#fff", fontWeight: "900" }}>Send</Text>
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

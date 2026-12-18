import { useState } from "react";
import { Alert, Pressable, Text, TextInput, View } from "react-native";
import { api, createIdempotencyKey } from "../lib/api";

export default function CreatorScreen() {
  const [cents, setCents] = useState("500");
  const [destination, setDestination] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function withdraw() {
    if (submitting) return;
    setSubmitting(true);
    try {
      await api("/api/withdrawals", {
        method: "POST",
        headers: { "Idempotency-Key": createIdempotencyKey() },
        body: JSON.stringify({ cents: Number(cents), payoutDestination: destination })
      });
      Alert.alert("Withdrawal requested", "The request is pending review.");
    } catch (error) {
      Alert.alert("Withdrawal failed", error instanceof Error ? error.message : "Could not request payout.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <View style={{ flex: 1, backgroundColor: "#09090b", padding: 16 }}>
      <Text style={{ color: "#fff", fontSize: 28, fontWeight: "900" }}>Creator Studio</Text>
      <Text style={{ color: "#a1a1aa", marginTop: 8 }}>Analytics · earnings · verification · withdrawals</Text>
      <TextInput value={cents} onChangeText={setCents} keyboardType="number-pad" placeholder="Amount in cents" placeholderTextColor="#71717a" style={{ color: "#fff", backgroundColor: "#18181b", borderRadius: 14, padding: 14, marginTop: 18 }} />
      <TextInput value={destination} onChangeText={setDestination} placeholder="Payout destination" placeholderTextColor="#71717a" style={{ color: "#fff", backgroundColor: "#18181b", borderRadius: 14, padding: 14, marginTop: 8 }} />
      <Pressable disabled={submitting} onPress={withdraw} style={{ backgroundColor: "#16a34a", borderRadius: 14, padding: 16, alignItems: "center", marginTop: 10, opacity: submitting ? 0.6 : 1 }}>
        <Text style={{ color: "#fff", fontWeight: "900" }}>Request withdrawal</Text>
      </Pressable>
    </View>
  );
}

import { useEffect, useState } from "react";
import { Alert, Pressable, ScrollView, Text, View } from "react-native";
import { api } from "../lib/api";

export default function WalletScreen() {
  const [wallet, setWallet] = useState<{ coin_balance: number; earnings_cents: number } | null>(null);
  const [gifts, setGifts] = useState<Array<{ id: string; name: string; coin_cost: number }>>([]);

  useEffect(() => {
    api("/api/wallet").then((data) => setWallet(data.wallet)).catch(() => setWallet(null));
    api("/api/gifts").then((data) => setGifts(data.gifts)).catch(() => setGifts([]));
  }, []);

  return (
    <ScrollView style={{ flex: 1, backgroundColor: "#09090b" }} contentContainerStyle={{ padding: 16 }}>
      <Text style={{ color: "#fff", fontSize: 28, fontWeight: "900" }}>Wallet</Text>
      <View style={{ backgroundColor: "#18181b", borderRadius: 16, padding: 18, marginTop: 16 }}>
        <Text style={{ color: "#a1a1aa" }}>Coin balance</Text>
        <Text style={{ color: "#fff", fontSize: 36, fontWeight: "900" }}>{wallet?.coin_balance || 0}</Text>
        <Text style={{ color: "#a1a1aa", marginTop: 12 }}>Creator earnings</Text>
        <Text style={{ color: "#22c55e", fontSize: 24, fontWeight: "900" }}>${((wallet?.earnings_cents || 0) / 100).toFixed(2)}</Text>
      </View>
      <Pressable onPress={() => Alert.alert("Recharge", "Coin purchases use Apple/Google in-app purchase in production.")} style={{ backgroundColor: "#7c3aed", borderRadius: 14, padding: 16, marginTop: 12, alignItems: "center" }}>
        <Text style={{ color: "#fff", fontWeight: "900" }}>Recharge coins</Text>
      </Pressable>
      <Text style={{ color: "#fff", fontSize: 20, fontWeight: "900", marginTop: 24 }}>Gift shop</Text>
      {gifts.map((gift) => (
        <View key={gift.id} style={{ backgroundColor: "#18181b", borderRadius: 14, padding: 16, marginTop: 8, flexDirection: "row", justifyContent: "space-between" }}>
          <Text style={{ color: "#fff", fontWeight: "800" }}>{gift.name}</Text>
          <Text style={{ color: "#c084fc", fontWeight: "800" }}>{gift.coin_cost} coins</Text>
        </View>
      ))}
    </ScrollView>
  );
}

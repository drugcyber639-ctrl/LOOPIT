import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";

export default function Layout() {
  return (
    <>
      <StatusBar style="light" />
      <Stack screenOptions={{ headerStyle: { backgroundColor: "#09090b" }, headerTintColor: "#fff", contentStyle: { backgroundColor: "#09090b" } }}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="auth" options={{ presentation: "modal", title: "Account" }} />
        <Stack.Screen name="auth/callback" options={{ title: "Email verified" }} />
        <Stack.Screen name="profile" options={{ title: "Profile" }} />
        <Stack.Screen name="inbox" options={{ title: "Inbox" }} />
        <Stack.Screen name="live/[id]" options={{ title: "LIVE" }} />
        <Stack.Screen name="camera" options={{ title: "Record video", headerShown: false }} />
        <Stack.Screen name="editor" options={{ title: "Edit video" }} />
        <Stack.Screen name="chat/[id]" options={{ title: "Message" }} />
      </Stack>
    </>
  );
}

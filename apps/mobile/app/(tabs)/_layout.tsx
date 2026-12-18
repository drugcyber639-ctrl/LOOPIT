import { Tabs } from "expo-router";

export default function TabsLayout() {
  return (
    <Tabs screenOptions={{
      headerStyle: { backgroundColor: "#09090b" },
      headerTintColor: "#fff",
      tabBarStyle: { backgroundColor: "#09090b", borderTopColor: "#27272a" },
      tabBarActiveTintColor: "#c084fc"
    }}>
      <Tabs.Screen name="index" options={{ title: "Home", tabBarLabel: "Home" }} />
      <Tabs.Screen name="discover" options={{ title: "Discover", tabBarLabel: "Discover" }} />
      <Tabs.Screen name="create" options={{ title: "Create", tabBarLabel: "Create" }} />
      <Tabs.Screen name="live" options={{ title: "LIVE", tabBarLabel: "LIVE" }} />
      <Tabs.Screen name="profile" options={{ title: "Profile", tabBarLabel: "Profile" }} />
    </Tabs>
  );
}

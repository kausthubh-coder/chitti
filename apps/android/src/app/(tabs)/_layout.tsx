import { Tabs } from "expo-router";
import { Dock } from "../../ui/Dock";

export default function TabsLayout() {
  return (
    <Tabs
      backBehavior="firstRoute"
      screenOptions={{ headerShown: false, animation: "none" }}
      tabBar={(props) => <Dock {...props} />}
    >
      <Tabs.Screen name="index" />
      <Tabs.Screen name="bots" />
      <Tabs.Screen name="connections" />
      <Tabs.Screen name="memory" />
      <Tabs.Screen name="settings" />
    </Tabs>
  );
}

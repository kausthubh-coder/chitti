import { router } from "expo-router";
import { ChevronLeft } from "lucide-react-native";
import type { ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../lib/theme";
import { DOCK_SPACE } from "./Dock";
import { Fab, T } from "./kit";
import { Offline } from "./Offline";

export function Page({
  title,
  lead,
  tab = false,
  children,
}: {
  title: string;
  lead?: string;
  tab?: boolean;
  children: ReactNode;
}) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView
        contentContainerStyle={{
          paddingTop: insets.top + 8,
          paddingHorizontal: 16,
          paddingBottom: insets.bottom + (tab ? DOCK_SPACE : 40),
          gap: 28,
        }}
      >
        <View style={{ gap: 14 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            {tab ? null : (
              <Fab label="Back" onPress={() => (router.canGoBack() ? router.back() : router.replace("/settings"))}>
                <ChevronLeft size={22} color={c.ink} strokeWidth={1.75} />
              </Fab>
            )}
            <T v="head">{title}</T>
          </View>
          {lead ? (
            <T color={c.ink3} style={{ fontSize: 15 }}>
              {lead}
            </T>
          ) : null}
        </View>
        {children}
      </ScrollView>
      <Offline />
    </View>
  );
}

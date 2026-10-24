import type { ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useOrderedBots } from "../lib/bots";
import { useChitti } from "../lib/store";
import { useTheme } from "../lib/theme";
import { T } from "./kit";
import { NavPill } from "./NavPill";
import { Offline } from "./Offline";

export function Page({ title, lead, children }: { title: string; lead?: string; children: ReactNode }) {
  const { c } = useTheme();
  const { state } = useChitti();
  const need = useOrderedBots(state).filter((b) => b.status === "need").length;
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView
        contentContainerStyle={{
          paddingTop: insets.top + 14,
          paddingHorizontal: 16,
          paddingBottom: insets.bottom + 120,
          gap: 28,
        }}
      >
        <View style={{ gap: 4 }}>
          <T v="head">{title}</T>
          {lead ? (
            <T color={c.ink3} style={{ fontSize: 15 }}>
              {lead}
            </T>
          ) : null}
        </View>
        {children}
      </ScrollView>
      <NavPill need={need} />
      <Offline />
    </View>
  );
}

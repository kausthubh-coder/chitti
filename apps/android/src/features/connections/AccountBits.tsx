import { canUse, toggleAccount } from "@chitti/core/access.logic";
import { botName } from "@chitti/core/bots.logic";
import { HEALTH_LABEL } from "@chitti/core/connections.logic";
import type { AccountHealth, ConnectionApp } from "@chitti/core/protocol";
import { Pressable, View } from "react-native";
import { feel } from "../../lib/haptics";
import { getClient, type useChitti } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { Avatar } from "../../ui/Avatar";
import { T } from "../../ui/kit";

export type Bot = ReturnType<typeof useChitti>["state"]["bots"][string]["bot"];

export function HealthDot({ health }: { health: AccountHealth }) {
  const { c } = useTheme();
  const color = health === "working" ? c.ok : health === "signin" ? c.orange : c.need;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }} />
      <T v="meta" color={health === "working" ? c.ink3 : color}>
        {HEALTH_LABEL[health]}
      </T>
    </View>
  );
}

export function BotChips({ bots, app, name }: { bots: Bot[]; app: ConnectionApp; name: string }) {
  const { c } = useTheme();
  const names = [...new Set([...app.accounts.map((a) => a.name), name])];
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingVertical: 6 }}>
      {bots.map((b) => {
        const on = canUse(b.apps, app.key, name);
        return (
          <Pressable
            key={b.id}
            onPress={() => {
              feel.toggle();
              getClient().send({
                type: "bot.update",
                botId: b.id,
                patch: { apps: toggleAccount(b.apps, app.key, name, names) },
              });
            }}
            accessibilityRole="switch"
            accessibilityState={{ checked: on }}
            accessibilityLabel={`${botName(b)} may use ${app.name} ${name}`}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              minHeight: 44,
              paddingHorizontal: 12,
              borderRadius: 22,
              backgroundColor: on ? c.ink : c.bubble,
            }}
          >
            <Avatar bot={b} face="resting" size={18} dot={false} />
            <T v="cap" color={on ? c.bg : c.ink2}>
              {botName(b)}
            </T>
          </Pressable>
        );
      })}
    </View>
  );
}

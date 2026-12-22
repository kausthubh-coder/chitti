import { nameOf } from "@chitti/core/bots.logic";
import { timeLabel } from "@chitti/core/chat.logic";
import { View } from "react-native";
import { useChitti, useNow } from "../lib/store";
import { useTheme } from "../lib/theme";
import { Divider, Panel, T } from "../ui/kit";
import { Page } from "../ui/Page";

const OUTCOMES: Record<string, string> = {
  approved: "You approved",
  declined: "You declined",
  refused: "Not allowed",
};

export default function ToolActivity() {
  const { c } = useTheme();
  const { state } = useChitti();
  const now = useNow();
  const recent = [...state.activity].reverse().slice(0, 50);
  return (
    <Page title="Tool activity">
      {recent.length ? (
        <Panel>
          {recent.map((entry, i) => (
            <View key={entry.id}>
              {i ? <Divider /> : null}
              <View
                style={{ flexDirection: "row", gap: 12, minHeight: 56, paddingHorizontal: 16, paddingVertical: 10 }}
              >
                <View style={{ flex: 1 }}>
                  <T v="label" lines={2}>
                    {entry.tool}
                  </T>
                  <T v="meta" color={c.ink3}>
                    {nameOf(state, entry.botId)} · {OUTCOMES[entry.outcome] ?? entry.outcome}
                  </T>
                </View>
                <T v="meta" color={c.ink3}>
                  {timeLabel(entry.at, now)}
                </T>
              </View>
            </View>
          ))}
        </Panel>
      ) : (
        <T color={c.ink3}>Nothing yet. Every tool a bot uses through Chitti shows up here.</T>
      )}
    </Page>
  );
}

import { botName } from "@chitti/core/bots.logic";
import { callLength, callTitle } from "@chitti/core/call.logic";
import { ChevronDown, Phone, PhoneMissed, PhoneOff } from "lucide-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { useFromChitti } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { T } from "../../ui/kit";
import { calls } from "./callStore";
import { SpokenLines } from "./SpokenLines";
import type { Call } from "./useCallItem";

export function CallItem({ item }: { item: Call }) {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  const bot = useFromChitti(({ state }) => state.bots[item.botId]?.bot);
  const name = bot ? botName(bot) : item.botId;
  const missed = item.status === "missed" || item.status === "declined";
  const failed = item.status === "failed";
  const ended = item.status === "ended";
  const tone = missed || failed ? c.decline : c.answer;
  const Icon = missed ? PhoneMissed : failed ? PhoneOff : Phone;
  const time = new Date(item.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const who = item.from === "bot" ? `${name} called you` : `You called ${name}`;
  const did =
    ended && item.done.length
      ? item.done
      : [
          item.reason && missed
            ? item.reason
            : `${item.status === "missed" ? `${name} tried calling` : who} at ${time}`,
        ];
  return (
    <View
      style={{
        alignSelf: "flex-start",
        width: "86%",
        borderRadius: 20,
        backgroundColor: c.bubble,
        padding: 14,
        gap: 4,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Icon size={16} color={tone} strokeWidth={2} />
        <T v="sub" style={{ flex: 1, fontSize: 16 }}>
          {ended ? "Voice call" : callTitle(item, name)}
        </T>
        {ended ? (
          <T v="meta" color={c.ink3} style={{ fontVariant: ["tabular-nums"] }}>
            {callLength(item)}
          </T>
        ) : null}
      </View>
      {did.map((line, i) => (
        <T key={i} color={c.ink2} style={{ fontSize: 15, lineHeight: 20 }}>
          {line}
        </T>
      ))}
      {item.lines.length ? (
        <Pressable
          onPress={() => setOpen(!open)}
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          style={{ flexDirection: "row", alignItems: "center", gap: 4, minHeight: 44, alignSelf: "flex-start" }}
        >
          <T v="cap" color={c.ink2}>
            Transcript
          </T>
          <ChevronDown
            size={14}
            color={c.ink3}
            strokeWidth={2}
            style={{ transform: [{ rotate: open ? "180deg" : "0deg" }] }}
          />
        </Pressable>
      ) : null}
      {open ? <SpokenLines lines={item.lines} name={name} /> : null}
      {(missed || failed) && bot ? (
        <Pressable
          onPress={() => calls.start(bot)}
          accessibilityRole="button"
          style={{
            alignSelf: "flex-start",
            minHeight: 44,
            marginTop: 6,
            justifyContent: "center",
            paddingHorizontal: 16,
            borderRadius: 22,
            backgroundColor: c.field,
          }}
        >
          <T v="cap">Call back</T>
        </Pressable>
      ) : null}
    </View>
  );
}

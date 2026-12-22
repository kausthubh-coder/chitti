import { botName } from "@chitti/core/bots.logic";
import type { BotState } from "@chitti/core/protocol";
import { Phone } from "lucide-react-native";
import { Pressable } from "react-native";
import { feel } from "../../lib/haptics";
import { useTheme } from "../../lib/theme";
import { IconButton, T } from "../../ui/kit";
import { calls, onCall, useCall } from "./callStore";
import { callOf, useCallClock } from "./useCallItem";

export function CallButton({ s }: { s: BotState }) {
  const { c } = useTheme();
  const call = useCall();
  const time = useCallClock(callOf(s, call.callId));
  const name = botName(s.bot);
  if (!onCall(call) || call.botId !== s.bot.id)
    return (
      <IconButton label={`Call ${name}`} onPress={() => calls.start(s.bot)}>
        <Phone size={22} color={c.ink} strokeWidth={1.75} />
      </IconButton>
    );
  const open = call.panel === "transcript";
  return (
    <Pressable
      onPress={() => {
        feel.toggle();
        calls.show(open ? "none" : "transcript");
      }}
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      accessibilityLabel={`On a call with ${name}, ${time}`}
      hitSlop={6}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        height: 32,
        marginVertical: 8,
        marginRight: 8,
        paddingLeft: 10,
        paddingRight: 12,
        borderRadius: 16,
        backgroundColor: c.answer,
      }}
    >
      <Phone size={14} color="#fff" strokeWidth={2} />
      <T v="label" color="#fff" style={{ fontSize: 14, lineHeight: 18, fontVariant: ["tabular-nums"] }}>
        {time}
      </T>
    </Pressable>
  );
}

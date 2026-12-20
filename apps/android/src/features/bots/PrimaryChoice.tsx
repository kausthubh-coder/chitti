import { botName, primaryBot, primaryTarget } from "@chitti/core/bots.logic";
import type { BotState } from "@chitti/core/protocol";
import { Star } from "lucide-react-native";
import { useRef, useState } from "react";
import { View } from "react-native";
import { feel } from "../../lib/haptics";
import { getClient, useChitti } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { Button, T } from "../../ui/kit";

export function PrimaryChoice({ target }: { target: BotState }) {
  const { c } = useTheme();
  const { state, status } = useChitti();
  const current = primaryBot(state);
  const [replace, setReplace] = useState<ReturnType<typeof primaryTarget>>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  if (target.bot.primary)
    return (
      <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
        <Star size={16} color={c.ink2} fill={c.ink2} />
        <View style={{ flex: 1 }}>
          <T v="label">Primary bot</T>
          <T v="meta" color={c.ink2}>
            Open this chat from Today.
          </T>
        </View>
      </View>
    );

  const changed = replace && (replace.id !== current?.bot.id || replace.seq !== (current.createdSeq ?? 0));
  const choose = async () => {
    if (status !== "online" || sending.current || changed) return;
    setError("");
    if (current && !replace) {
      setReplace(primaryTarget(state));
      return;
    }
    sending.current = true;
    setBusy(true);
    try {
      const receipt = await getClient().send({
        type: "bot.primary",
        botId: target.bot.id,
        createdSeq: target.createdSeq ?? 0,
        previous: replace,
      });
      if (receipt.ok) feel.commit();
      else setError(receipt.error);
    } catch {
      setError("Couldn't confirm the change. Check the star in your bot list.");
    } finally {
      sending.current = false;
      setBusy(false);
      setReplace(null);
    }
  };

  return (
    <View style={{ gap: 8 }}>
      <T v="meta" color={c.ink2}>
        {changed
          ? "Your primary bot changed. Cancel and check the bot list."
          : replace && current
            ? `Replace ${botName(current.bot)} with ${botName(target.bot)}? Both keep their chats, memory and access.`
            : "Open your primary bot from Today. Its access stays the same."}
      </T>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <Button
          title={busy ? "Saving…" : replace ? "Replace primary bot" : "Make primary"}
          disabled={busy || status !== "online" || !!changed}
          onPress={choose}
        />
        {replace ? <Button quiet title="Cancel" disabled={busy} onPress={() => setReplace(null)} /> : null}
      </View>
      {status !== "online" || error ? (
        <T v="meta" color={c.need}>
          {error || (busy ? "Waiting to reconnect." : "Reconnect to change your primary bot.")}
        </T>
      ) : null}
    </View>
  );
}

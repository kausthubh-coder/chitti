import { botName, primaryBot, primaryTarget } from "@chitti/core/bots.logic";
import type { BotState } from "@chitti/core/protocol";
import { Star } from "lucide-react-native";
import { useRef, useState } from "react";
import { View } from "react-native";
import { feel } from "../../lib/haptics";
import { getClient, useChitti } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { Button, Panel, Section, SettingRow, T } from "../../ui/kit";

export function BotChat({ target }: { target: BotState }) {
  const { c } = useTheme();
  const { state, status } = useChitti();
  const current = primaryBot(state);
  const [replace, setReplace] = useState<ReturnType<typeof primaryTarget>>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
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

  const isPrimary = !!target.bot.primary;
  const line = isPrimary
    ? "Open this chat from Today to coordinate work. Each bot keeps its own access"
    : changed
      ? "Your primary bot changed. Cancel and check the bot list"
      : replace && current
        ? `Replace ${botName(current.bot)} with ${botName(target.bot)}? Both keep their chats, memory and access`
        : "The bot you open from Today to coordinate work";
  return (
    <Section title="Chat">
      <Panel>
        <SettingRow
          icon={<Star size={18} color={c.ink2} fill={isPrimary ? c.ink2 : "none"} strokeWidth={1.75} />}
          title="Primary bot"
          line={line}
          stack={!isPrimary && !!replace}
        >
          {isPrimary ? (
            <T v="meta" color={c.ink2}>
              Primary
            </T>
          ) : (
            <View style={{ flexDirection: "row", gap: 6 }}>
              {replace ? <Button small quiet title="Cancel" disabled={busy} onPress={() => setReplace(null)} /> : null}
              <Button
                small
                title={busy ? "Saving…" : replace ? "Replace" : "Make primary"}
                disabled={busy || status !== "online" || !!changed}
                onPress={choose}
              />
            </View>
          )}
        </SettingRow>
      </Panel>
      {!isPrimary && (status !== "online" || error) ? (
        <View style={{ paddingHorizontal: 4 }}>
          <T v="meta" color={c.need}>
            {error || (busy ? "Waiting to reconnect." : "Reconnect to change your primary bot.")}
          </T>
        </View>
      ) : null}
    </Section>
  );
}

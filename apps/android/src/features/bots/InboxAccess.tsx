import { toggleChoice } from "@chitti/core/botSetup.logic";
import { botName } from "@chitti/core/bots.logic";
import { inboxCommand } from "@chitti/core/handoffs.logic";
import { botMayUsePlugin, pluginOn } from "@chitti/core/plugins.logic";
import type { Bot } from "@chitti/core/protocol";
import { Check, ChevronRight, MessagesSquare } from "lucide-react-native";
import { useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { feel } from "../../lib/haptics";
import { getClient, useChitti } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { Avatar } from "../../ui/Avatar";
import { T } from "../../ui/kit";

export function SenderChoices({
  senders,
  allowed,
  onChange,
  disabled = false,
  initial = [],
}: {
  senders: Bot[];
  allowed: string[] | null;
  onChange: (selected: string[] | null) => void;
  disabled?: boolean;
  initial?: string[];
}) {
  const { c } = useTheme();
  return (
    <View style={{ gap: 8 }}>
      <T v="meta" color={c.ink2}>
        Choose who can send new questions and notes. This shares no accounts or memory.
      </T>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {[true, false].map((all) => {
          const label = all ? "All with Handoffs" : "Selected bots";
          const checked = all === (allowed === null);
          return (
            <Pressable
              key={label}
              accessibilityRole="radio"
              accessibilityState={{ checked, disabled }}
              disabled={disabled || checked}
              onPress={() => onChange(all ? null : initial)}
              style={{
                minHeight: 44,
                paddingHorizontal: 12,
                borderRadius: 22,
                justifyContent: "center",
                backgroundColor: checked ? c.ink : c.bubble,
              }}
            >
              <T v="label" style={{ fontSize: 15 }} color={checked ? c.onInk : c.ink2}>
                {label}
              </T>
            </Pressable>
          );
        })}
      </View>
      {allowed === null ? (
        <T v="meta" color={c.ink3}>
          Includes bots you enable later.
        </T>
      ) : (
        <>
          {senders.map((bot) => {
            const selected = allowed.includes(bot.id);
            const active = botMayUsePlugin(bot.apps, "handoff");
            return (
              <Pressable
                key={bot.id}
                accessibilityRole="checkbox"
                accessibilityLabel={`Allow messages from ${botName(bot)}${active ? "" : ", needs Handoffs to send"}`}
                accessibilityState={{ checked: selected, disabled }}
                disabled={disabled}
                onPress={() => onChange(toggleChoice(allowed, bot.id))}
                style={{ minHeight: 48, gap: 10, flexDirection: "row", alignItems: "center" }}
              >
                <Avatar bot={bot} face="resting" size={32} dot={false} />
                <View style={{ flex: 1 }}>
                  <T v="label">{botName(bot)}</T>
                  {!active ? (
                    <T v="meta" color={c.ink3}>
                      Needs Handoffs to send
                    </T>
                  ) : null}
                </View>
                <View
                  style={{
                    width: 22,
                    height: 22,
                    borderRadius: 11,
                    borderWidth: 1,
                    borderColor: selected ? c.ink : c.line2,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: selected ? c.ink : "transparent",
                  }}
                >
                  {selected ? <Check size={15} color={c.onInk} /> : null}
                </View>
              </Pressable>
            );
          })}
          {!allowed.length ? (
            <T v="meta" color={c.ink2}>
              No bot can start a conversation with this bot.
            </T>
          ) : null}
        </>
      )}
    </View>
  );
}

export function InboxAccess({ bot }: { bot: Bot }) {
  const { state, status } = useChitti();
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const sending = useRef(false);
  const enabled = pluginOn(state, "handoff");
  const senders = Object.values(state.bots)
    .map((s) => s.bot)
    .filter((sender) => sender.id !== bot.id);
  if (!senders.length || (!enabled && bot.handoffFrom === undefined)) return null;
  const allowed = bot.handoffFrom ?? null;
  const active = senders.filter((sender) => botMayUsePlugin(sender.apps, "handoff")).map((sender) => sender.id);
  const count = active.filter((id) => allowed?.includes(id)).length;
  const summary = !enabled
    ? "Handoffs off"
    : !allowed
      ? "All with Handoffs"
      : count
        ? `${count} active ${count === 1 ? "sender" : "senders"}`
        : "No active senders";
  const save = async (selected: string[] | null) => {
    if (sending.current || status !== "online") return;
    sending.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await getClient().send(inboxCommand(state, bot.id, selected));
      if (!result.ok) setError(result.error);
      else feel.commit();
    } catch {
      setError("Couldn't confirm the change. Check the senders again.");
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };
  return (
    <View style={{ gap: 8 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={{ minHeight: 52, flexDirection: "row", alignItems: "center", gap: 10 }}
      >
        <MessagesSquare size={18} color={c.ink2} />
        <T v="label" style={{ flex: 1 }}>
          Bot inbox
        </T>
        <T v="meta" color={c.ink2} style={{ maxWidth: "50%" }}>
          {summary}
        </T>
        <ChevronRight size={16} color={c.ink3} style={{ transform: [{ rotate: open ? "90deg" : "0deg" }] }} />
      </Pressable>
      {open ? (
        <>
          <SenderChoices
            allowed={allowed}
            senders={senders}
            initial={active}
            onChange={save}
            disabled={busy || status !== "online"}
          />
          <T v="meta" color={c.ink2}>
            Bots can still answer existing requests.
          </T>
          {status !== "online" || busy ? (
            <T v="meta" color={c.ink2}>
              {status !== "online" ? "Reconnect to change senders." : "Saving…"}
            </T>
          ) : null}
        </>
      ) : null}
      {error ? (
        <T v="meta" color={c.need}>
          {error}
        </T>
      ) : null}
    </View>
  );
}

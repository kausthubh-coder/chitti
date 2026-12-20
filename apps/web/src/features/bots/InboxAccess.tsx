import { botName } from "@chitti/core/bots.logic";
import { acceptsHandoffs, inboxCommand } from "@chitti/core/handoffs.logic";
import { botMayUsePlugin, pluginOn } from "@chitti/core/plugins.logic";
import type { Bot } from "@chitti/core/protocol";
import { ChevronRight, MessagesSquare } from "lucide-react";
import { useState } from "react";
import { client, useChitti } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import "./inbox.css";

export function InboxAccess({ bot }: { bot: Bot }) {
  const { state, status } = useChitti();
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const senders = Object.values(state.bots)
    .map((s) => s.bot)
    .filter((b) => b.id !== bot.id);
  if (!senders.length || (!pluginOn(state, "handoff") && bot.handoffFrom === undefined)) return null;
  const all = bot.handoffFrom == null;
  const eligible = senders.filter(
    (sender) => botMayUsePlugin(sender.apps, "handoff") && acceptsHandoffs(bot, sender.id),
  );
  const selected = bot.handoffFrom ?? [];
  const save = async (list: string[] | null) => {
    if (saving || status !== "online") return;
    setSaving(true);
    setError("");
    const result = await client.send(inboxCommand(state, bot.id, list));
    if (!result.ok) setError(result.error);
    setSaving(false);
  };
  return (
    <div className="access-group inbox-settings">
      <button type="button" className="access-toggle" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        <MessagesSquare className="i" aria-hidden />
        <b className="grow">Bot inbox</b>
        <span>
          {!pluginOn(state, "handoff")
            ? "Handoffs off"
            : all
              ? "All senders"
              : eligible.length === 0
                ? "No active senders"
                : eligible.length === 1
                  ? "1 sender"
                  : `${eligible.length} senders`}
        </span>
        <ChevronRight className="i s" aria-hidden />
      </button>
      {expanded ? (
        <div className="access-list">
          <p className="meta">
            Choose who can send new questions and notes to {botName(bot)}. Existing requests can still receive answers.
            This shares no accounts or memory.
          </p>
          <fieldset disabled={saving || status !== "online"}>
            <legend>Accept messages from</legend>
            <div className="inbox-modes">
              <button
                type="button"
                aria-pressed={all}
                onClick={() => {
                  if (!all) void save(null);
                }}
              >
                All with Handoffs
              </button>
              <button
                type="button"
                aria-pressed={!all}
                onClick={() => {
                  if (all) void save(eligible.map((b) => b.id));
                }}
              >
                Selected bots
              </button>
            </div>
            {all ? (
              <p className="meta">Includes bots you enable later.</p>
            ) : (
              senders.map((sender) => {
                const active = botMayUsePlugin(sender.apps, "handoff");
                const enabled = selected.includes(sender.id);
                return (
                  <label className="inbox-sender" key={sender.id}>
                    <Avatar bot={sender} size={22} face="resting" dot={false} />
                    <span>
                      {botName(sender)}
                      {!active ? <small>Needs Handoffs to send</small> : null}
                    </span>
                    <input
                      type="checkbox"
                      checked={enabled}
                      onChange={() =>
                        save(enabled ? selected.filter((id) => id !== sender.id) : [...selected, sender.id])
                      }
                    />
                  </label>
                );
              })
            )}
          </fieldset>
          {!all && !selected.length ? <p className="meta">No bot can start a new exchange.</p> : null}
          {status !== "online" ? <p className="meta">Reconnect to change senders.</p> : null}
          {error ? (
            <p role="alert" className="err">
              {error}
            </p>
          ) : null}
          {saving ? <p role="status">Saving…</p> : null}
        </div>
      ) : null}
    </div>
  );
}

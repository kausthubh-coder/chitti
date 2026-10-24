import type { RuleAction, ToolGroup } from "@chitti/core/protocol";
import { GROUP_LABELS, ruleFor } from "@chitti/core/rules.logic";
import { KeyRound, Plus } from "lucide-react";
import { useState } from "react";
import { client, useChitti, useNow } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { Brand } from "../../ui/Brand";
import { type AppStatus, useConnections } from "./useConnections";

const GROUPS: ToolGroup[] = ["read", "write", "send", "delete"];
const ACTIONS: { value: RuleAction; label: string }[] = [
  { value: "allow", label: "Allow" },
  { value: "ask", label: "Ask" },
  { value: "never", label: "Never" },
];
const DAY = 86_400_000;

function timeShort(at: number, now: number) {
  const d = new Date(at);
  if (d.toDateString() === new Date(now).toDateString())
    return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(/\s?[AP]M$/, "");
  return d.toLocaleDateString("en-US", { weekday: "short" });
}

function AccountDetail({ app }: { app: AppStatus }) {
  const { state } = useChitti();
  const [picking, setPicking] = useState(false);
  const bots = Object.values(state.bots).map((s) => s.bot);
  const withAccess = bots.filter((b) => b.apps.includes(app.key));
  const without = bots.filter((b) => !b.apps.includes(app.key));
  const setAccess = (botId: string, on: boolean) => {
    const bot = state.bots[botId]?.bot;
    if (!bot) return;
    client.send({
      type: "bot.update",
      botId,
      patch: { apps: on ? [...bot.apps, app.key] : bot.apps.filter((a) => a !== app.key) },
    });
  };
  return (
    <div className="detail">
      {GROUPS.map((group) => {
        const current = ruleFor(state, app.key, group);
        return (
          <div key={group} className="pol">
            <span>
              {GROUP_LABELS[group]}
              {app.examples[group]?.length ? <code>{app.examples[group]!.join(", ")}</code> : null}
            </span>
            <span className="seg3">
              {ACTIONS.map((a) => (
                <button
                  key={a.value}
                  type="button"
                  aria-pressed={current === a.value}
                  aria-label={`${a.label}: ${GROUP_LABELS[group]} on ${app.name}`}
                  className={current === a.value ? `on${a.value === "ask" ? " ask" : ""}` : ""}
                  onClick={() => client.send({ type: "rule.set", app: app.key, group, action: a.value })}
                >
                  {a.label}
                </button>
              ))}
            </span>
          </div>
        );
      })}
      <div className="who">
        {withAccess.map((b) => (
          <button
            key={b.id}
            type="button"
            className="meth"
            title={`Remove ${b.id}'s access`}
            onClick={() => setAccess(b.id, false)}
          >
            <Avatar bot={b} status="done" size={18} dot={false} />
            {b.id}
          </button>
        ))}
        {picking ? (
          without.map((b) => (
            <button key={b.id} type="button" className="meth add" onClick={() => setAccess(b.id, true)}>
              <Plus className="i s" />
              {b.id}
            </button>
          ))
        ) : without.length ? (
          <button type="button" className="meth" onClick={() => setPicking(true)}>
            <Plus className="i s" />
            Give a bot access
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function ConnectionsPage({ phone }: { phone: boolean }) {
  const view = useConnections();
  const { state } = useChitti();
  const now = useNow();
  const [open, setOpen] = useState<string | null>(null);
  const bots = Object.values(state.bots).map((s) => s.bot);
  const activity = state.activity;
  const today = activity.filter((a) => new Date(a.at).toDateString() === new Date(now).toDateString()).length;
  const asked = activity.filter(
    (a) => (a.outcome === "approved" || a.outcome === "declined") && now - a.at < 7 * DAY,
  ).length;
  const apps = view?.apps ?? [];
  const connected = apps.filter((a) => a.state === "connected").length;
  const needs = apps.filter((a) => a.state === "expired").length;
  const connect = () => view?.consoleUrl && window.open(view.consoleUrl, "_blank", "noopener");

  return (
    <div className="page">
      <div className="ph1">
        <h2 hidden={phone}>Connections</h2>
        <p>Your accounts live in Executor on the Mac. Bots reach them through Chitti, under your rules.</p>
      </div>
      <div className="tiles">
        <div className="tile">
          <span>Accounts</span>
          <b>{view ? connected : "–"}</b>
        </div>
        <div className="tile">
          <span>Tool calls today</span>
          <b>{today}</b>
        </div>
        <div className="tile">
          <span>Asked you, this week</span>
          <b>{asked}</b>
        </div>
        <div className={`tile${needs ? " need" : ""}`}>
          <span>Needs you</span>
          <b>{needs}</b>
        </div>
      </div>

      <div className="sec">
        <h3>
          Accounts
          {view?.executorError ? <span className="bad">{view.executorError}</span> : null}
        </h3>
        <div className="panel">
          {apps.map((app) => {
            const users = bots.filter((b) => b.apps.includes(app.key));
            const expanded = open === app.key;
            return (
              <div key={app.key} className="acct">
                <div className="prrow">
                  <button
                    type="button"
                    className="pr"
                    aria-expanded={expanded}
                    onClick={() => setOpen(expanded ? null : app.key)}
                  >
                    <Brand name={app.key} />
                    <span className="grow">
                      <b>{app.name}</b>
                      <span>{app.identity ?? (app.state === "not-connected" ? "Not connected yet" : "Connected")}</span>
                    </span>
                    {users.length ? (
                      <span className="stack">
                        {users.slice(0, 4).map((b) => (
                          <Avatar key={b.id} bot={b} status="done" size={22} dot={false} />
                        ))}
                      </span>
                    ) : null}
                    {app.state === "connected" ? (
                      <span className="status">
                        <i className="dot" />
                        {app.tools} tools
                      </span>
                    ) : null}
                  </button>
                  {app.state === "connected" ? null : (
                    <button type="button" className="btn connect" onClick={connect} disabled={!view?.consoleUrl}>
                      {app.state === "expired" ? "Reconnect" : "Connect"}
                    </button>
                  )}
                </div>
                {expanded ? <AccountDetail app={app} /> : null}
              </div>
            );
          })}
          <button type="button" className="pr" onClick={connect} disabled={!view?.consoleUrl}>
            <span className="logo plus">
              <Plus className="i s" />
            </span>
            <span className="grow">
              <b>Connect an account</b>
              <span>Google, Microsoft, any MCP server or API, in Executor</span>
            </span>
          </button>
        </div>
      </div>

      <div className="sec">
        <h3>
          Logins
          <span>
            1Password · {view?.vault.name ?? "agent"} vault · {view?.vault.items ?? 0} items
          </span>
        </h3>
        <div className="panel">
          {(view?.logins ?? []).slice(0, 12).map((l) => (
            <div key={l.host} className="pr">
              <Brand name={l.host.split(".").at(-2) ?? l.host} />
              <span className="grow">
                <b>{l.host}</b>
                <span>{l.method === "passkey" ? "Chitti's passkey" : "Password from 1Password"}</span>
              </span>
              <span className="meth">
                {l.method === "passkey" ? <KeyRound className="i s" /> : null}
                {l.method === "passkey" ? "Passkey" : "Password"}
              </span>
            </div>
          ))}
          {view && !view.logins.length ? <p className="meta pad side">No logins found in the agent vault.</p> : null}
          {(view?.logins.length ?? 0) > 12 ? (
            <p className="meta pad side">and {(view?.logins.length ?? 0) - 12} more</p>
          ) : null}
        </div>
      </div>

      <div className="sec">
        <h3>Recent activity</h3>
        {activity.length ? (
          <div className="log">
            {[...activity]
              .reverse()
              .slice(0, 12)
              .map((a) => (
                <div key={a.id}>
                  <span>{timeShort(a.at, now).padEnd(6, " ")}</span>
                  {a.botId.padEnd(10, " ")}
                  {a.tool.slice(0, 34).padEnd(36, " ")}
                  {a.outcome === "approved" ? (
                    <b>you approved</b>
                  ) : a.outcome === "declined" ? (
                    <em>you declined</em>
                  ) : a.outcome === "refused" ? (
                    <em>not allowed</em>
                  ) : (
                    a.outcome
                  )}
                </div>
              ))}
          </div>
        ) : (
          <p className="meta">Nothing yet. Every tool call a bot makes through Chitti shows up here.</p>
        )}
      </div>
    </div>
  );
}

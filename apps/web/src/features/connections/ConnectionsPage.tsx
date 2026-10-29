import { canUse, toggleAccount } from "@chitti/core/access.logic";
import {
  botMayUsePhone,
  PHONE_GROUP_LABELS,
  PHONE_PLUGINS,
  type PhonePlugin,
  phoneApp,
  phoneDevice,
  phoneRuleFor,
  pluginGroups,
  togglePhoneApp,
} from "@chitti/core/phone.logic";
import {
  botMayUsePlugin,
  type ChittiPlugin,
  PLUGINS,
  pluginApp,
  pluginOn,
  pluginRuleFor,
  pluginRuleGroups,
  togglePluginApp,
} from "@chitti/core/plugins.logic";
import type { RuleAction, ToolGroup } from "@chitti/core/protocol";
import { GROUP_LABELS, ruleFor } from "@chitti/core/rules.logic";
import {
  AlarmClock,
  ArrowLeftRight,
  BatteryMedium,
  Bell,
  CalendarDays,
  ChevronDown,
  Code2,
  ExternalLink,
  type LucideIcon,
  MapPin,
  MessageSquare,
  MoonStar,
  Plus,
  UserRound,
} from "lucide-react";
import { useState } from "react";
import { client, useChitti, useNow } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { Brand } from "../../ui/Brand";
import {
  type AppStatus,
  addAccount,
  addServer,
  type ConnectResult,
  connectKriyan,
  refreshConnections,
  signInTab,
  useConnections,
} from "./useConnections";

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

function AccountRow({ app, account }: { app: AppStatus; account: AppStatus["accounts"][number] }) {
  const { state } = useChitti();
  const [picking, setPicking] = useState(false);
  const bots = Object.values(state.bots).map((s) => s.bot);
  const names = app.accounts.map((a) => a.name);
  const withAccess = bots.filter((b) => canUse(b.apps, app.key, account.name));
  const toggle = (botId: string) => {
    const bot = state.bots[botId]?.bot;
    if (bot)
      client.send({
        type: "bot.update",
        botId,
        patch: { apps: toggleAccount(bot.apps, app.key, account.name, names) },
      });
  };
  return (
    <div className="acctrow">
      <span className="grow">
        <b>{account.name}</b>
        <span className={account.state === "expired" ? "bad" : undefined}>
          {account.identity ?? "Connected"}
          {account.state === "expired" ? " · sign in again" : ""}
        </span>
      </span>
      {withAccess.length ? (
        <span className="stack">
          {withAccess.slice(0, 4).map((b) => (
            <Avatar key={b.id} bot={b} status="done" size={22} dot={false} />
          ))}
        </span>
      ) : null}
      {bots.length ? (
        <button
          type="button"
          className="meth"
          aria-expanded={picking}
          aria-label={`Bots that can use ${app.name} ${account.name}`}
          onClick={() => setPicking(!picking)}
        >
          {withAccess.length ? `${withAccess.length} ${withAccess.length === 1 ? "bot" : "bots"}` : "No bots"}
          <ChevronDown className="i s" />
        </button>
      ) : null}
      {picking ? (
        <div className="botpick">
          {bots.map((b) => {
            const on = canUse(b.apps, app.key, account.name);
            return (
              <button
                key={b.id}
                type="button"
                className={`meth${on ? " on" : ""}`}
                aria-pressed={on}
                onClick={() => toggle(b.id)}
              >
                <Avatar bot={b} status="done" size={18} dot={false} />
                {b.id}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function resultNote(result: ConnectResult, name: string) {
  if (result.url) return `Finish signing in to ${name} in the new tab.`;
  if (result.connected) return `${name} is connected.`;
  return result.error ?? "That didn't work. Try again.";
}

function AddAccount({ app }: { app: AppStatus }) {
  const first = !app.accounts.length;
  const token = app.signIn === "token";
  const [name, setName] = useState(first ? "main" : "");
  const [secret, setSecret] = useState("");
  const [open, setOpen] = useState(first && token);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setNote(null);
    setBusy(true);
    const account = name.trim().toLowerCase();
    const result = token
      ? await addAccount(app.key, account, secret.trim())
      : await signInTab(() => addAccount(app.key, account));
    setBusy(false);
    setNote(resultNote(result, app.name));
    if (result.connected) {
      setSecret("");
      refreshConnections();
    }
  };
  if (!open)
    return (
      <button type="button" className="acctadd" onClick={() => setOpen(true)}>
        <Plus className="i s" />
        {first ? `Connect ${app.name}` : "Add another account"}
      </button>
    );
  return (
    <form className="addacct" onSubmit={submit}>
      <input
        className="in"
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Name it, like school or work"
        aria-label={`Name for the new ${app.name} account`}
      />
      {token ? (
        <input
          className="in"
          type="password"
          autoComplete="off"
          value={secret}
          onChange={(e) => setSecret(e.target.value)}
          placeholder={`Paste a ${app.name} token`}
          aria-label={`${app.name} token`}
        />
      ) : null}
      <button type="submit" className="btn pri" disabled={busy || !name.trim() || (token && !secret.trim())}>
        {token ? "Connect" : "Sign in"}
      </button>
      <button type="button" className="btn ghost" onClick={() => setOpen(false)}>
        Cancel
      </button>
      {token && app.tokenPage ? (
        <p className="meta">
          <a href={app.tokenPage} target="_blank" rel="noopener noreferrer">
            Make a token on {app.name}
          </a>
          , give it access to the repos the bots should use, and paste it here. Chitti keeps it in Executor.
        </p>
      ) : null}
      {note ? (
        <p className="meta" role="status">
          {note}
        </p>
      ) : null}
    </form>
  );
}

function AccountDetail({ app }: { app: AppStatus }) {
  const { state } = useChitti();
  return (
    <div className="detail">
      <div className="acctlist">
        {app.accounts.map((account) => (
          <AccountRow key={account.name} app={app} account={account} />
        ))}
        <AddAccount app={app} />
      </div>
      <p className="dlabel">Rules for {app.accounts.length > 1 ? `every ${app.name} account` : app.name}</p>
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
    </div>
  );
}

const PHONE_ICONS: Record<string, LucideIcon> = {
  alarms: AlarmClock,
  calendar: CalendarDays,
  contacts: UserRound,
  messages: MessageSquare,
  location: MapPin,
  notifications: Bell,
  focus: MoonStar,
  device: BatteryMedium,
  open: ExternalLink,
};

function PhoneDetail({ plugin, on }: { plugin: PhonePlugin; on: boolean }) {
  const { state } = useChitti();
  const bots = Object.values(state.bots).map((s) => s.bot);
  return (
    <div className="detail">
      {on ? null : <p className="meta">Turn it on in Chitti on your phone: Settings, then Phone.</p>}
      <p className="dlabel">Bots that can use it</p>
      <div className="botpick">
        {bots.map((b) => {
          const allowed = botMayUsePhone(b.apps, plugin.id);
          return (
            <button
              key={b.id}
              type="button"
              className={`meth${allowed ? " on" : ""}`}
              aria-pressed={allowed}
              onClick={() =>
                client.send({ type: "bot.update", botId: b.id, patch: { apps: togglePhoneApp(b.apps, plugin.id) } })
              }
            >
              <Avatar bot={b} status="done" size={18} dot={false} />
              {b.id}
            </button>
          );
        })}
      </div>
      <p className="meta">Other bots get a card asking you first: No, Once or Always.</p>
      <p className="dlabel">Rules for every bot</p>
      {pluginGroups(plugin).map((group) => {
        const current = phoneRuleFor(state, plugin.id, group);
        return (
          <div key={group} className="pol">
            <span>{PHONE_GROUP_LABELS[group]}</span>
            <span className="seg3">
              {ACTIONS.map((a) => (
                <button
                  key={a.value}
                  type="button"
                  aria-pressed={current === a.value}
                  aria-label={`${a.label}: ${PHONE_GROUP_LABELS[group]} on ${plugin.name}`}
                  className={current === a.value ? `on${a.value === "ask" ? " ask" : ""}` : ""}
                  onClick={() => client.send({ type: "rule.set", app: phoneApp(plugin.id), group, action: a.value })}
                >
                  {a.label}
                </button>
              ))}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function PhoneSection() {
  const { state } = useChitti();
  const [open, setOpen] = useState<string | null>(null);
  const device = phoneDevice(state);
  const ready = device?.plugins ?? [];
  const bots = Object.values(state.bots).map((s) => s.bot);
  return (
    <div className="sec">
      <h3>
        Phone
        <span>
          {device
            ? `${device.name} · ${ready.length} of ${PHONE_PLUGINS.length} on`
            : "Open Chitti on your Android phone to connect it"}
        </span>
      </h3>
      <div className="panel">
        {PHONE_PLUGINS.map((plugin) => {
          const Icon = PHONE_ICONS[plugin.id] ?? Bell;
          const on = ready.includes(plugin.id);
          const users = bots.filter((b) => botMayUsePhone(b.apps, plugin.id));
          const expanded = open === plugin.id;
          return (
            <div key={plugin.id} className="acct">
              <div className="prrow">
                <button
                  type="button"
                  className="pr"
                  aria-expanded={expanded}
                  onClick={() => setOpen(expanded ? null : plugin.id)}
                >
                  <span className="logo">
                    <Icon className="i s" aria-hidden="true" style={{ color: "#333" }} />
                  </span>
                  <span className="grow">
                    <b>{plugin.name}</b>
                    <span>{plugin.about}</span>
                  </span>
                  {users.length ? (
                    <span className="stack">
                      {users.slice(0, 4).map((b) => (
                        <Avatar key={b.id} bot={b} status="done" size={22} dot={false} />
                      ))}
                    </span>
                  ) : null}
                  <span className="status">
                    {on ? <i className="dot" /> : null}
                    {on ? "On" : "Off"}
                  </span>
                </button>
              </div>
              {expanded ? <PhoneDetail plugin={plugin} on={on} /> : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

const PLUGIN_ICONS: Record<string, LucideIcon> = { handoff: ArrowLeftRight, t3: Code2 };

function PluginDetail({ plugin }: { plugin: ChittiPlugin }) {
  const { state } = useChitti();
  const bots = Object.values(state.bots).map((s) => s.bot);
  const threads = Object.values(state.t3Threads).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return (
    <div className="detail">
      <p className="meta">For example: {plugin.example}.</p>
      <p className="dlabel">Bots that can use it</p>
      <div className="botpick">
        {bots.map((b) => {
          const allowed = botMayUsePlugin(b.apps, plugin.id);
          return (
            <button
              key={b.id}
              type="button"
              className={`meth${allowed ? " on" : ""}`}
              aria-pressed={allowed}
              onClick={() =>
                client.send({ type: "bot.update", botId: b.id, patch: { apps: togglePluginApp(b.apps, plugin.id) } })
              }
            >
              <Avatar bot={b} status="done" size={18} dot={false} />
              {b.id}
            </button>
          );
        })}
      </div>
      <p className="dlabel">Rules for every bot</p>
      {pluginRuleGroups(plugin).map((group) => {
        const current = pluginRuleFor(state, plugin.id, group);
        const label = plugin.groups[group]!;
        return (
          <div key={group} className="pol">
            <span>{label}</span>
            <span className="seg3">
              {ACTIONS.map((a) => (
                <button
                  key={a.value}
                  type="button"
                  aria-pressed={current === a.value}
                  aria-label={`${a.label}: ${label} with ${plugin.name}`}
                  className={current === a.value ? `on${a.value === "ask" ? " ask" : ""}` : ""}
                  onClick={() => client.send({ type: "rule.set", app: pluginApp(plugin.id), group, action: a.value })}
                >
                  {a.label}
                </button>
              ))}
            </span>
          </div>
        );
      })}
      {plugin.id === "t3" && threads.length ? (
        <>
          <p className="dlabel">Threads bots started</p>
          <div className="acctlist">
            {threads.slice(0, 8).map((t) => (
              <div key={t.id} className="acctrow">
                <span className="grow">
                  <b>{t.title}</b>
                  <span>
                    {t.botId} · {t.project} · {t.waiting ? "waiting on you" : t.status}
                    {t.pr ? (
                      <>
                        {" · "}
                        <a href={t.pr.url} target="_blank" rel="noopener noreferrer">
                          PR #{t.pr.number} {t.pr.state}
                        </a>
                      </>
                    ) : null}
                  </span>
                </span>
              </div>
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}

function PluginsSection() {
  const { state } = useChitti();
  const [open, setOpen] = useState<string | null>(null);
  const bots = Object.values(state.bots).map((s) => s.bot);
  const onCount = PLUGINS.filter((p) => pluginOn(state, p.id)).length;
  return (
    <div className="sec">
      <h3>
        Plugins
        <span>
          {onCount} of {PLUGINS.length} on
        </span>
      </h3>
      <div className="panel">
        {PLUGINS.map((plugin) => {
          const Icon = PLUGIN_ICONS[plugin.id] ?? Code2;
          const on = pluginOn(state, plugin.id);
          const users = bots.filter((b) => botMayUsePlugin(b.apps, plugin.id));
          const expanded = open === plugin.id;
          return (
            <div key={plugin.id} className="acct">
              <div className="prrow">
                <button
                  type="button"
                  className="pr"
                  aria-expanded={expanded}
                  onClick={() => setOpen(expanded ? null : plugin.id)}
                >
                  <span className="logo">
                    <Icon className="i s" aria-hidden="true" style={{ color: "#333" }} />
                  </span>
                  <span className="grow">
                    <b>{plugin.name}</b>
                    <span>{plugin.about}</span>
                  </span>
                  {users.length ? (
                    <span className="stack">
                      {users.slice(0, 4).map((b) => (
                        <Avatar key={b.id} bot={b} status="done" size={22} dot={false} />
                      ))}
                    </span>
                  ) : null}
                  {on ? (
                    <span className="status">
                      <i className="dot" />
                      On
                    </span>
                  ) : null}
                </button>
                <button
                  type="button"
                  className="btn connect"
                  aria-label={`${on ? "Turn off" : "Turn on"} ${plugin.name}`}
                  onClick={() => client.send({ type: "plugin.set", plugin: plugin.id, on: !on })}
                >
                  {on ? "Turn off" : "Turn on"}
                </button>
              </div>
              {expanded ? <PluginDetail plugin={plugin} /> : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function accountsLine(app: AppStatus) {
  if (!app.accounts.length) return "Not connected yet";
  if (app.accounts.length === 1) return app.accounts[0]!.identity ?? app.accounts[0]!.name;
  return `${app.accounts.length} accounts · ${app.accounts.map((a) => a.name).join(", ")}`;
}

function ConnectMore({
  more,
  consoleUrl,
  note,
  onApp,
  onServer,
}: {
  more: AppStatus[];
  consoleUrl: string | null;
  note: string | undefined;
  onApp: (app: AppStatus) => void;
  onServer: (url: string) => void;
}) {
  const [url, setUrl] = useState("");
  return (
    <div className="detail">
      {more.length ? (
        <div className="skills">
          {more.map((app) => (
            <button key={app.key} type="button" className="meth" onClick={() => onApp(app)}>
              <Brand name={app.key} small />
              {app.name}
            </button>
          ))}
        </div>
      ) : null}
      <form
        className="addacct"
        onSubmit={(e) => {
          e.preventDefault();
          onServer(url.trim());
        }}
      >
        <input
          className="in"
          type="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="Paste an MCP server URL"
          aria-label="MCP server address"
        />
        <button type="submit" className="btn pri" disabled={!url.trim()}>
          Sign in
        </button>
        {note ? (
          <p className="meta" role="status">
            {note}
          </p>
        ) : null}
      </form>
      {consoleUrl ? (
        <p className="meta">
          A Google or Microsoft app, an API key or an OpenAPI spec?{" "}
          <a href={consoleUrl} target="_blank" rel="noopener noreferrer">
            Add it in Executor
          </a>
          .
        </p>
      ) : null}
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
  const [notes, setNotes] = useState<Record<string, string>>({});
  const listed = apps.filter((a) => a.featured || a.integration);
  const more = apps.filter((a) => !a.featured && !a.integration);
  const signIn = async (key: string, name: string, start: () => Promise<ConnectResult>) => {
    setNotes((n) => ({ ...n, [key]: "Opening the sign-in page…" }));
    const result = await signInTab(start);
    setNotes((n) => ({ ...n, [key]: resultNote(result, name) }));
  };
  const connect = (app: AppStatus) => {
    if (app.signIn === "token") return setOpen(app.key);
    const expired = app.accounts.find((a) => a.state === "expired");
    return signIn(app.key, app.name, () => addAccount(app.key, expired?.name ?? "main"));
  };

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
          {listed.map((app) => {
            const users = bots.filter((b) => b.apps.some((a) => a === app.key || a.startsWith(`${app.key}/`)));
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
                      <span>{notes[app.key] ?? accountsLine(app)}</span>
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
                  {app.state === "connected" || (expanded && app.signIn === "token") ? null : (
                    <button type="button" className="btn connect" onClick={() => connect(app)}>
                      {app.state === "expired" ? "Reconnect" : "Connect"}
                    </button>
                  )}
                </div>
                {expanded ? <AccountDetail app={app} /> : null}
              </div>
            );
          })}
          {view?.kriyan ? (
            <div className="acct">
              <div className="prrow">
                <div className="pr">
                  <Brand name="kriyan" />
                  <span className="grow">
                    <b>Kriyan</b>
                    <span>
                      {notes.kriyan ??
                        (view.kriyan.connected
                          ? "Connected. The school bot keeps assignments, classes and exams in sync."
                          : "Not connected yet. The school bot's planner tools use it.")}
                    </span>
                  </span>
                  {view.kriyan.connected ? (
                    <span className="status">
                      <i className="dot" />
                      Planner
                    </span>
                  ) : null}
                </div>
                {view.kriyan.connected ? null : (
                  <button
                    type="button"
                    className="btn connect"
                    onClick={() => signIn("kriyan", "Kriyan", connectKriyan)}
                  >
                    Connect
                  </button>
                )}
              </div>
            </div>
          ) : null}
          <div className="acct">
            <button
              type="button"
              className="pr"
              aria-expanded={open === "+"}
              onClick={() => setOpen(open === "+" ? null : "+")}
            >
              <span className="logo plus">
                <Plus className="i s" />
              </span>
              <span className="grow">
                <b>Connect an account</b>
                <span>
                  {more.length
                    ? `${more
                        .slice(0, 3)
                        .map((a) => a.name)
                        .join(", ")} and more, or any MCP server`
                    : "Any MCP server that lets apps sign in"}
                </span>
              </span>
            </button>
            {open === "+" ? (
              <ConnectMore
                more={more}
                consoleUrl={view?.consoleUrl ?? null}
                note={notes["+"]}
                onApp={(app) => signIn("+", app.name, () => addAccount(app.key, "main"))}
                onServer={(url) => signIn("+", "the server", () => addServer(url))}
              />
            ) : null}
          </div>
        </div>
      </div>

      <PhoneSection />

      <PluginsSection />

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

import { botName, nameOf } from "@chitti/core/bots.logic";
import { accountRows, needsYou } from "@chitti/core/connections.logic";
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
import { Toggle } from "bubli";
import {
  Activity,
  AlarmClock,
  ArrowLeftRight,
  BatteryMedium,
  Bell,
  CalendarDays,
  Code2,
  ExternalLink,
  type LucideIcon,
  MapPin,
  MessageSquare,
  MoonStar,
  ServerCog,
  UserRound,
} from "lucide-react";
import { useState } from "react";
import { client, useChitti, useNow } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { AccountsSection, StoppedWatches } from "./AccountsSection";
import { AddConnectionSheet } from "./AddConnectionSheet";
import { RuleSeg } from "./RuleSeg";
import { useConnections } from "./useConnections";

const DAY = 86_400_000;

function timeShort(at: number, now: number) {
  const d = new Date(at);
  if (d.toDateString() === new Date(now).toDateString())
    return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(/\s?[AP]M$/, "");
  return d.toLocaleDateString("en-US", { weekday: "short" });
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
              {botName(b)}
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
            <RuleSeg
              label={`${PHONE_GROUP_LABELS[group]} on ${plugin.name}`}
              current={current}
              onPick={(value) => client.send({ type: "rule.set", app: phoneApp(plugin.id), group, action: value })}
            />
            {group === "read" ? <StoppedWatches app={phoneApp(plugin.id)} rule={current} /> : null}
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

const PLUGIN_ICONS: Record<string, LucideIcon> = {
  handoff: ArrowLeftRight,
  t3: Code2,
  cto: ServerCog,
  health: Activity,
};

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
              {botName(b)}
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
            <RuleSeg
              label={`${label} with ${plugin.name}`}
              current={current}
              onPick={(value) => client.send({ type: "rule.set", app: pluginApp(plugin.id), group, action: value })}
            />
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
                    {nameOf(state, t.botId)} · {t.project} · {t.waiting ? "waiting on you" : t.status}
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
                <Toggle
                  color="oklch(62% 0.15 150)"
                  checked={on}
                  aria-label={`${plugin.name} on`}
                  onCheckedChange={(next) => client.send({ type: "plugin.set", plugin: plugin.id, on: next })}
                />
              </div>
              {expanded ? <PluginDetail plugin={plugin} /> : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function ConnectionsPage({ phone }: { phone: boolean }) {
  const view = useConnections();
  const { state } = useChitti();
  const now = useNow();
  const [adding, setAdding] = useState(false);
  const activity = state.activity;
  const today = activity.filter((a) => new Date(a.at).toDateString() === new Date(now).toDateString()).length;
  const asked = activity.filter(
    (a) => (a.outcome === "approved" || a.outcome === "declined") && now - a.at < 7 * DAY,
  ).length;
  const apps = view?.apps ?? [];
  const accounts = accountRows(apps).length;
  const needs = needsYou(apps).length + (view?.kriyan && !view.kriyan.connected ? 1 : 0);

  return (
    <div className="page">
      <div className="ph1">
        <h2 hidden={phone}>Connections</h2>
        <p>
          The accounts your bots can use. Chitti keeps the keys on the Mac, and bots ask you before they send, post or
          pay.
        </p>
      </div>
      <div className="tiles">
        <div className="tile">
          <span>Accounts</span>
          <b>{view ? accounts : "–"}</b>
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
          <b>{view ? needs : "–"}</b>
        </div>
      </div>

      <AccountsSection view={view} onAdd={() => setAdding(true)} />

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
                  {nameOf(state, a.botId).slice(0, 9).padEnd(10, " ")}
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
      {adding ? <AddConnectionSheet view={view} onClose={() => setAdding(false)} /> : null}
    </div>
  );
}

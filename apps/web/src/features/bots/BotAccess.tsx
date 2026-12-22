import {
  type AccessGroup,
  type AccessRow,
  accessCommand,
  botAccess,
  botGrants,
  ruleLabel,
} from "@chitti/core/botAccess.logic";
import type { Bot, Command, ConnectionsView, ScreenAccess } from "@chitti/core/protocol";
import { screenAccessOf, screenControls } from "@chitti/core/screenAccess.logic";
import { SegmentedControl } from "bubli";
import {
  ChevronRight,
  Download,
  Earth,
  FolderOpen,
  Globe,
  KeyRound,
  Layers,
  Monitor,
  Plug,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import { useState } from "react";
import { navigate } from "../../lib/router";
import { client, useChitti } from "../../lib/store";
import { useRestView } from "../../lib/useRestView";
import { Brand } from "../../ui/Brand";
import { Bubble } from "../../ui/bubbles";
import { RuleSeg } from "../connections/RuleSeg";
import { InboxAccess } from "./InboxAccess";
import "./botAccess.css";

const icons = { Accounts: Layers, Plugins: Plug, Logins: KeyRound, Phone: Smartphone };
const screenIcons = { browser: Globe, mac: Monitor, downloads: Download, internet: Earth, folders: FolderOpen };

export function useSave() {
  const { status } = useChitti();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const online = status === "online";
  const save = async (command: Command | null) => {
    if (!command || busy || !online) return;
    setBusy(true);
    setError(null);
    const receipt = await client.send(command);
    setBusy(false);
    if (!receipt.ok) setError(receipt.error);
  };
  return { online, busy, error, save };
}

export function ScreenAccessRows({ access, onPick }: { access: ScreenAccess; onPick: (next: ScreenAccess) => void }) {
  return screenControls(access).map((control) => {
    const Icon = screenIcons[control.key];
    return (
      <div className={`prrow setting${control.options.length > 2 ? " wide" : ""}`} key={control.key}>
        <div className="pr">
          <Icon className="i" aria-hidden />
          <span className="grow">
            <b>{control.label}</b>
            <span>{control.detail}</span>
          </span>
        </div>
        <SegmentedControl
          aria-label={control.label}
          value={control.value}
          items={control.options.map((option) => ({ key: option.value, label: option.label }))}
          onValueChange={(value) => {
            if (value !== control.value) onPick(control.pick(value));
          }}
        />
      </div>
    );
  });
}

function ScreenRows({ bot }: { bot: Bot }) {
  const { save } = useSave();
  return (
    <ScreenAccessRows
      access={screenAccessOf(bot)}
      onPick={(screenAccess) => save({ type: "bot.update", botId: bot.id, patch: { screenAccess } })}
    />
  );
}

export function BotPermissions({ bot }: { bot: Bot }) {
  const { state } = useChitti();
  const { data } = useRestView<ConnectionsView>("connections", "/api/connections");
  const { online, busy, error, save } = useSave();
  const grants = botGrants(state, bot, data ?? null);
  return (
    <section className="sec" aria-labelledby={`grants-${bot.id}`}>
      <h3 id={`grants-${bot.id}`}>Always allowed</h3>
      <div className="panel">
        {grants.length ? (
          grants.map((grant) => (
            <div className="prrow setting" key={grant.key}>
              <div className="pr">
                <ShieldCheck className="i" aria-hidden />
                <span className="grow">
                  <b>{grant.what}</b>
                  <span>{grant.where}</span>
                </span>
              </div>
              <button
                type="button"
                className="btn sm"
                disabled={busy || !online}
                aria-label={`Stop allowing: ${grant.what}, ${grant.where}`}
                onClick={() => save(grant.remove)}
              >
                Remove
              </button>
            </div>
          ))
        ) : (
          <div className="pr">
            <span className="grow">
              <span>Nothing yet. When you pick Always allow on a card, it shows here.</span>
            </span>
          </div>
        )}
      </div>
      {error ? (
        <p className="err" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}

export function BotAccess({ bot }: { bot: Bot }) {
  const { state, status } = useChitti();
  const { data, loading, failed, retry } = useRestView<ConnectionsView>("connections", "/api/connections");
  const [open, setOpen] = useState<AccessGroup["title"] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const { busy, error, save } = useSave();
  const groups = botAccess(state, bot, failed ? null : data, query);
  const controls = (row: AccessRow) => {
    const change = row.change;
    if (!change) return null;
    if (status !== "online")
      return (
        <p className="err" role="alert">
          Reconnect to change access.
        </p>
      );
    if (change.kind === "login")
      return (
        <RuleSeg
          label={`Saved login for ${row.title} · ${row.subtitle}`}
          current={change.current}
          onPick={(action) => save(accessCommand(bot.id, row, action))}
        />
      );
    return (
      <>
        {change.impact ? <p className="impact">{change.impact}</p> : null}
        <Bubble
          type="button"
          className={`btn ${change.assigned ? "remove" : "pri"}`}
          disabled={busy}
          onClick={() => save(accessCommand(bot.id, row))}
        >
          {change.assigned ? "Remove access" : row.restriction ? "Save assignment" : "Give access"}
        </Bubble>
      </>
    );
  };
  return (
    <section className="sec bot-access" aria-labelledby={`access-${bot.id}`}>
      <h3 id={`access-${bot.id}`}>Access</h3>
      <div className="panel">
        <ScreenRows bot={bot} />
        {groups.map((group) => {
          const expanded = open === group.title;
          const Icon = icons[group.title];
          const login = group.title === "Logins";
          const remote = login || group.title === "Accounts";
          const rows = group.rows;
          return (
            <div className="access-group" key={group.title}>
              <button
                className="access-toggle group"
                type="button"
                aria-expanded={expanded}
                onClick={() => {
                  setOpen(expanded ? null : group.title);
                  setSelected(null);
                  setQuery("");
                }}
              >
                <Icon className="i" aria-hidden />
                <b className="grow">{group.title}</b>
                <span className="value">{remote && failed ? "Unavailable" : group.summary}</span>
                <ChevronRight className="i s" aria-hidden />
              </button>
              {expanded ? (
                <div className="access-list">
                  <p>{group.note}</p>
                  <button
                    type="button"
                    className="btn ghost access-link"
                    onClick={() => navigate({ name: login ? "passwords" : "connections" })}
                  >
                    {login ? "Open Passwords" : "Open Connections"} <ChevronRight className="i s" aria-hidden />
                  </button>
                  {group.title === "Phone" ? <p>On Android, open Chitti, then Settings and Phone.</p> : null}
                  {remote && (failed || (data?.accountsError && !login)) ? (
                    <button type="button" className="btn" onClick={retry}>
                      Try again
                    </button>
                  ) : null}
                  {login && data?.logins.length ? (
                    <input
                      type="search"
                      className="in"
                      placeholder="Search sites and accounts"
                      aria-label="Search logins"
                      value={query}
                      onChange={(e) => {
                        setQuery(e.target.value);
                        setSelected(null);
                      }}
                    />
                  ) : null}
                  {remote && !data ? <p>{loading ? "Loading…" : "Couldn't load connections."}</p> : null}
                  {remote && data && !rows.length && (login || !data.accountsError) ? (
                    <p>{login ? "No matching logins available." : "No accounts connected."}</p>
                  ) : null}
                  {rows.map((row) => {
                    const active = row.key === selected;
                    return (
                      <div className="access-item" key={row.key}>
                        <button
                          className="access-toggle"
                          type="button"
                          aria-expanded={active}
                          onClick={() => setSelected(active ? null : row.key)}
                        >
                          <span aria-hidden="true">
                            <Brand
                              name={login ? (row.title.split(".").at(-2) ?? row.title) : row.key.split("/")[0]!}
                              small
                            />
                          </span>
                          <span className="grow">
                            <b>{row.title}</b>
                            {row.subtitle && group.title !== "Plugins" ? <span>{row.subtitle}</span> : null}
                            {row.restriction ? <span className="restriction">{row.restriction}</span> : null}
                          </span>
                          <span>{row.grant}</span>
                          <ChevronRight className="i s" aria-hidden />
                        </button>
                        {active ? (
                          <div className="access-detail">
                            <p>{row.detail}</p>
                            {row.rules.length ? (
                              <div>
                                <b>Rules for all bots</b>
                                {row.rules.map((rule) => (
                                  <div key={rule.label} className="access-rule">
                                    <span>{rule.label}</span>
                                    <b>{ruleLabel[rule.action]}</b>
                                  </div>
                                ))}
                              </div>
                            ) : null}
                            {controls(row)}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </div>
          );
        })}
        <InboxAccess key={bot.id} bot={bot} />
      </div>
      {status !== "online" ? <p className="meta">Reconnect to change what it can use.</p> : null}
      <p className="meta">Changes here apply only to this bot. Accounts connect in Connections.</p>
      {error ? (
        <p className="err" role="alert">
          {error}
        </p>
      ) : null}
      {busy ? <p role="status">Saving…</p> : null}
    </section>
  );
}

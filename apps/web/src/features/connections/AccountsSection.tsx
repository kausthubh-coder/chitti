import { canUse, toggleAccount } from "@chitti/core/access.logic";
import { botName } from "@chitti/core/bots.logic";
import { type AccountRow, accountRows, accountTitle, HEALTH_LABEL } from "@chitti/core/connections.logic";
import type { ConnectionApp, ConnectionsView, RuleAction, ToolGroup } from "@chitti/core/protocol";
import { GROUP_LABELS, ruleFor } from "@chitti/core/rules.logic";
import { watchesStoppedBy } from "@chitti/core/signals.logic";
import { Eye, EyeOff, Plus, RotateCw } from "lucide-react";
import { type FormEvent, useState } from "react";
import { client, useChitti, useNow } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { Brand } from "../../ui/Brand";
import { Bubble } from "../../ui/bubbles";
import { RuleSeg } from "./RuleSeg";
import {
  checkAccount,
  connectKriyan,
  reconnectAccount,
  refreshConnections,
  removeAccount,
  signInTab,
} from "./useConnections";

const GROUPS: ToolGroup[] = ["read", "write", "send", "delete"];

export function agoLine(at: number | null, now: number) {
  if (!at) return "not checked yet";
  const minutes = Math.round((now - at) / 60_000);
  if (minutes < 1) return "checked just now";
  if (minutes < 60) return `checked ${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `checked ${hours} h ago`;
  return `checked ${new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
}

export function HealthPill({ health }: { health: AccountRow["account"]["health"] }) {
  return (
    <span className={`status health-${health}${health === "working" ? "" : " bad"}`}>
      <i className="dot" />
      {HEALTH_LABEL[health]}
    </span>
  );
}

export function BotPicker({ app, name }: { app: ConnectionApp; name: string }) {
  const { state } = useChitti();
  const bots = Object.values(state.bots).map((s) => s.bot);
  const names = app.accounts.map((a) => a.name);
  if (!bots.length) return <p className="meta">No bots yet.</p>;
  return (
    <div className="botpick">
      {bots.map((b) => {
        const on = canUse(b.apps, app.key, name);
        return (
          <button
            key={b.id}
            type="button"
            className={`meth${on ? " on" : ""}`}
            aria-pressed={on}
            onClick={() =>
              client.send({
                type: "bot.update",
                botId: b.id,
                patch: { apps: toggleAccount(b.apps, app.key, name, names) },
              })
            }
          >
            <Avatar bot={b} status="done" size={18} dot={false} />
            {botName(b)}
          </button>
        );
      })}
    </div>
  );
}

export function StoppedWatches({ app, rule }: { app: string; rule: RuleAction }) {
  const { state } = useChitti();
  const count = rule === "allow" ? 0 : watchesStoppedBy(state, app);
  if (!count) return null;
  return (
    <p className="meta stops">
      {rule === "ask" ? "Ask" : "Never"} stops {count} {count === 1 ? "watch" : "watches"}: they only run on Allow.
    </p>
  );
}

export function TokenField({
  label,
  value,
  onChange,
  autoFocus = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoFocus?: boolean;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="signin-pw">
      <input
        className="in"
        type={show ? "text" : "password"}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Paste it here"
        aria-label={label}
        maxLength={4096}
        ref={(input) => {
          if (input && autoFocus && !input.dataset.focused) {
            input.dataset.focused = "1";
            input.focus();
          }
        }}
      />
      <button
        type="button"
        className="btn ico"
        aria-label={show ? `Hide ${label}` : `Show ${label}`}
        aria-pressed={show}
        onClick={() => setShow(!show)}
      >
        {show ? <EyeOff className="i" /> : <Eye className="i" />}
      </button>
    </div>
  );
}

function NewToken({ row, onDone }: { row: AccountRow; onDone: () => void }) {
  const { app, account } = row;
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setNote(null);
    const result = await reconnectAccount(app.key, account.name, token.trim());
    setBusy(false);
    setToken("");
    if (result.connected) {
      refreshConnections();
      onDone();
    } else setNote(result.error ?? "That didn't work. Try again.");
  };
  return (
    <form className="newtoken" onSubmit={submit}>
      <span className="dlabel">New {app.name} token</span>
      <TokenField label={`New ${app.name} token`} value={token} onChange={setToken} autoFocus />
      {app.tokenPage ? (
        <p className="meta">
          <a href={app.tokenPage} target="_blank" rel="noopener noreferrer">
            Make a token on {app.name}
          </a>
          . Chitti checks it before it replaces the old one.
        </p>
      ) : null}
      {note ? (
        <p className="err" role="alert">
          {note}
        </p>
      ) : null}
      <div className="rowacts">
        <Bubble type="submit" className="btn pri" disabled={busy || !token.trim()}>
          {busy ? "Checking…" : "Save token"}
        </Bubble>
        <button type="button" className="btn ghost" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function AccountDetail({
  row,
  retoken,
  setRetoken,
}: {
  row: AccountRow;
  retoken: boolean;
  setRetoken: (on: boolean) => void;
}) {
  const { app, account } = row;
  const { state } = useChitti();
  const now = useNow();
  const [checking, setChecking] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const check = async () => {
    setChecking(true);
    setNote(null);
    const result = await checkAccount(app.key, account.name);
    setChecking(false);
    if ("error" in result) setNote(result.error);
    refreshConnections();
  };
  const remove = async () => {
    const failed = await removeAccount(app.key, account.name);
    if (failed) setNote(failed);
    else refreshConnections();
    setConfirming(false);
  };
  return (
    <div className="detail">
      <div className="healthline">
        <span>
          {account.problem ?? (account.identity ? `Signed in as ${account.identity}` : "Connected")}
          {" · "}
          {agoLine(account.checkedAt, now)}
        </span>
        <button type="button" className="btn ghost sm" onClick={check} disabled={checking}>
          <RotateCw className={`i s${checking ? " spin" : ""}`} />
          {checking ? "Checking…" : "Check now"}
        </button>
      </div>
      {note ? (
        <p className="err" role="alert">
          {note}
        </p>
      ) : null}
      {retoken ? <NewToken row={row} onDone={() => setRetoken(false)} /> : null}
      <p className="dlabel">Bots that can use it</p>
      <BotPicker app={app} name={account.name} />
      <p className="dlabel">Rules for {app.accounts.length > 1 ? `every ${app.name} account` : app.name}</p>
      {GROUPS.map((group) => {
        const current = ruleFor(state, app.key, group);
        return (
          <div key={group} className="pol">
            <span>
              {GROUP_LABELS[group]}
              {app.examples[group]?.length ? <code>{app.examples[group]!.join(", ")}</code> : null}
            </span>
            <RuleSeg
              label={`${GROUP_LABELS[group]} on ${app.name}`}
              current={current}
              askOnly={group === "send"}
              onPick={(value) => client.send({ type: "rule.set", app: app.key, group, action: value })}
            />
            {group === "read" ? <StoppedWatches app={app.key} rule={current} /> : null}
          </div>
        );
      })}
      <div className="danger-row">
        {confirming ? (
          <>
            <span>Remove {accountTitle(row)}? Bots lose it right away. You can add it again later.</span>
            <span className="rowacts">
              <button type="button" className="btn del" onClick={remove}>
                Remove
              </button>
              <button type="button" className="btn ghost" onClick={() => setConfirming(false)}>
                Cancel
              </button>
            </span>
          </>
        ) : (
          <>
            {app.signIn === "token" && !retoken ? (
              <button type="button" className="btn ghost" onClick={() => setRetoken(true)}>
                Replace token
              </button>
            ) : null}
            <button type="button" className="btn ghost del-ghost" onClick={() => setConfirming(true)}>
              Remove account
            </button>
          </>
        )}
      </div>
    </div>
  );
}

function AccountItem({
  row,
  expanded,
  onToggle,
  onNote,
  note,
}: {
  row: AccountRow;
  expanded: boolean;
  onToggle: (open: boolean) => void;
  onNote: (note: string) => void;
  note: string | undefined;
}) {
  const { app, account } = row;
  const { state } = useChitti();
  const [retoken, setRetoken] = useState(false);
  const users = Object.values(state.bots)
    .map((s) => s.bot)
    .filter((b) => canUse(b.apps, app.key, account.name));
  const reconnect = async () => {
    if (app.signIn === "token") {
      setRetoken(true);
      onToggle(true);
      return;
    }
    onNote("Opening the sign-in page…");
    const result = await signInTab(() => reconnectAccount(app.key, account.name));
    onNote(
      result.url
        ? `Finish signing in to ${app.name} in the new tab.`
        : result.connected
          ? `${app.name} is back.`
          : (result.error ?? "That didn't work. Try again."),
    );
  };
  return (
    <div className="acct">
      <div className="prrow">
        <button type="button" className="pr" aria-expanded={expanded} onClick={() => onToggle(!expanded)}>
          <Brand name={app.key} />
          <span className="grow">
            <b>{accountTitle(row)}</b>
            <span className={account.health === "working" || note ? undefined : "bad"}>
              {note ?? account.problem ?? account.identity ?? "Connected"}
            </span>
          </span>
          {users.length ? (
            <span className="stack">
              {users.slice(0, 4).map((b) => (
                <Avatar key={b.id} bot={b} status="done" size={22} dot={false} />
              ))}
            </span>
          ) : null}
          <HealthPill health={account.health} />
        </button>
        {account.health === "working" ? null : (
          <Bubble type="button" className="btn connect" onClick={reconnect}>
            Reconnect
          </Bubble>
        )}
      </div>
      {expanded ? <AccountDetail row={row} retoken={retoken} setRetoken={setRetoken} /> : null}
    </div>
  );
}

export function AccountsSection({ view, onAdd }: { view: ConnectionsView | null; onAdd: () => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const rows = accountRows(view?.apps ?? []);
  const kriyanSignIn = async () => {
    setNotes((n) => ({ ...n, kriyan: "Opening the sign-in page…" }));
    const result = await signInTab(connectKriyan);
    setNotes((n) => ({
      ...n,
      kriyan: result.url ? "Finish signing in to Kriyan in the new tab." : (result.error ?? "Kriyan is connected."),
    }));
  };
  return (
    <div className="sec">
      <h3>
        Accounts
        {view?.executorError ? <span className="bad">{view.executorError}</span> : null}
      </h3>
      <div className="panel">
        {!view ? <div className="pr skeleton" aria-busy="true" /> : null}
        {rows.map((row) => {
          const key = `${row.app.key}/${row.account.name}`;
          return (
            <AccountItem
              key={key}
              row={row}
              expanded={open === key}
              onToggle={(next) => setOpen(next ? key : null)}
              note={notes[key]}
              onNote={(note) => setNotes((n) => ({ ...n, [key]: note }))}
            />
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
                        ? "Assignments, classes and exams for the school bot"
                        : "Not connected. The school bot's planner uses it.")}
                  </span>
                </span>
                <HealthPill health={view.kriyan.connected ? "working" : "signin"} />
              </div>
              {view.kriyan.connected ? null : (
                <Bubble type="button" className="btn connect" onClick={kriyanSignIn}>
                  Connect
                </Bubble>
              )}
            </div>
          </div>
        ) : null}
        <button type="button" className="pr addrow" onClick={onAdd}>
          <span className="logo plus">
            <Plus className="i s" />
          </span>
          <span className="grow">
            <b>Add a connection</b>
            <span>Cloudflare, Notion, Vercel, any MCP server</span>
          </span>
        </button>
      </div>
    </div>
  );
}

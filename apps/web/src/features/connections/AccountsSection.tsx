import { canUse, toggleAccount } from "@chitti/core/access.logic";
import { botName } from "@chitti/core/bots.logic";
import { type AccountRow, accountRows, accountTitle, agoLine, HEALTH_LABEL } from "@chitti/core/connections.logic";
import type { ConnectionApp, ConnectionsView, ConnectResult, RuleAction, ToolGroup } from "@chitti/core/protocol";
import { GROUP_LABELS, ruleFor } from "@chitti/core/rules.logic";
import { watchesStoppedBy } from "@chitti/core/signals.logic";
import { Tooltip } from "bubli";
import { Plus, RotateCw } from "lucide-react";
import { useState } from "react";
import { client, useChitti, useNow } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { Brand } from "../../ui/Brand";
import { Bubble } from "../../ui/bubbles";
import { RuleSeg } from "./RuleSeg";
import { checkAccount, connectKriyan, reconnectAccount, removeAccount, useSignInTab } from "./useConnections";
import "./connectionFeedback.css";

const GROUPS: ToolGroup[] = ["read", "write", "send", "delete"];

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
  const names = [...new Set([...app.accounts.map((a) => a.name), name])];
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
            <Avatar bot={b} face="resting" size={18} dot={false} />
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

function AccountDetail({ row }: { row: AccountRow }) {
  const { app, account } = row;
  const { state } = useChitti();
  const [checking, setChecking] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const check = async () => {
    setChecking(true);
    setNote(null);
    const result = await checkAccount(app.key, account.name);
    setChecking(false);
    if ("error" in result) setNote(result.error);
  };
  const remove = async () => {
    const failed = await removeAccount(app.key, account.name);
    if (failed) setNote(failed);
    setConfirming(false);
  };
  return (
    <div className="detail">
      <div className="healthline">
        <AccountSummary row={row} expanded />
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
      <p className="dlabel">Bots that can use it</p>
      <BotPicker app={app} name={account.name} />
      <p className="dlabel">Rules for {app.accounts.length > 1 ? `every ${app.name} account` : app.name}</p>
      {GROUPS.map((group) => {
        const current = ruleFor(state, app.key, group);
        return (
          <div key={group} className="pol">
            <span>{GROUP_LABELS[group]}</span>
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
          <button type="button" className="btn ghost del-ghost" onClick={() => setConfirming(true)}>
            Remove account
          </button>
        )}
      </div>
    </div>
  );
}

export const SIGN_IN_NOTICE =
  "Cancel stops waiting here. The other tab can still finish signing in. Any access you granted stays in place.";

function SignInButton({
  name,
  label,
  start,
}: {
  name: string;
  label: "Connect" | "Reconnect";
  start: (signal: AbortSignal) => Promise<ConnectResult>;
}) {
  const { opening, open, cancel } = useSignInTab();
  const [result, setResult] = useState<ConnectResult>();
  const pending = opening || Boolean(result?.url);
  const onClick = async () => {
    setResult(undefined);
    if (pending) {
      cancel();
      return;
    }
    const next = await open(start);
    if (next) setResult(next);
  };
  return (
    <>
      <Bubble type="button" className="btn connect" onClick={onClick}>
        {pending ? "Cancel" : label}
      </Bubble>
      {pending ? (
        <p className="connection-progress meta" role="status">
          <b>
            {label === "Reconnect" ? "Reconnecting" : "Connecting"} {name}.
          </b>{" "}
          {result?.url ? (
            <>
              Finish signing in on the other tab. {SIGN_IN_NOTICE}{" "}
              <a className="linkbtn" href={result.url} target="_blank" rel="noopener noreferrer">
                Open sign-in again
              </a>
            </>
          ) : (
            "Opening the sign-in page…"
          )}
        </p>
      ) : result?.connected ? (
        <p className="connection-progress meta" role="status">
          {name} is connected.
        </p>
      ) : result ? (
        <p className="connection-progress err" role="alert">
          {result.error ?? "That didn't work. Try again."}
        </p>
      ) : null}
    </>
  );
}

function AccountSummary({ row, expanded = false }: { row: AccountRow; expanded?: boolean }) {
  const { app, account } = row;
  const now = useNow();
  return (
    <span className="account-summary">
      {!expanded || accountTitle(row) === app.name ? (
        <b>
          {app.name} · {account.name}
        </b>
      ) : null}
      {account.identity ? <span>{account.identity}</span> : null}
      <span>
        {HEALTH_LABEL[account.health]} · {agoLine(account.checkedAt, now)}
      </span>
      {account.problem ? <span className="bad">{account.problem}</span> : null}
    </span>
  );
}

function AccountItem({
  row,
  expanded,
  onToggle,
}: {
  row: AccountRow;
  expanded: boolean;
  onToggle: (open: boolean) => void;
}) {
  const { app, account } = row;
  const { state } = useChitti();
  const users = Object.values(state.bots)
    .map((s) => s.bot)
    .filter((b) => canUse(b.apps, app.key, account.name));
  return (
    <div className="acct connection-account">
      <div className="prrow">
        <Tooltip content={<AccountSummary row={row} />}>
          <button type="button" className="pr" aria-expanded={expanded} onClick={() => onToggle(!expanded)}>
            <Brand name={app.key} />
            <span className="grow">
              <b>{accountTitle(row)}</b>
              {!expanded ? (
                <span className={account.health === "working" ? undefined : "bad"}>
                  {account.problem ??
                    (account.health === "working" ? account.identity : null) ??
                    HEALTH_LABEL[account.health]}
                </span>
              ) : null}
            </span>
            {users.length ? (
              <span className="stack">
                {users.slice(0, 4).map((b) => (
                  <Avatar key={b.id} bot={b} face="resting" size={22} dot={false} />
                ))}
              </span>
            ) : null}
            {account.health === "working" ? <HealthPill health="working" /> : null}
          </button>
        </Tooltip>
        {account.health === "working" ? null : (
          <SignInButton
            key={account.health}
            name={app.name}
            label="Reconnect"
            start={(signal) => reconnectAccount(app.key, account.name, signal)}
          />
        )}
      </div>
      {expanded ? <AccountDetail row={row} /> : null}
    </div>
  );
}

export function AccountsSection({ view, onAdd }: { view: ConnectionsView | null; onAdd: () => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const rows = accountRows(view?.apps ?? []);
  return (
    <div className="sec">
      <h3>
        Accounts
        {view?.accountsError ? <span className="bad">{view.accountsError}</span> : null}
      </h3>
      <div className="panel">
        {!view ? <div className="pr skeleton" aria-busy="true" /> : null}
        {rows.map((row) => {
          const key = `${row.app.key}/${row.account.name}`;
          return (
            <AccountItem key={key} row={row} expanded={open === key} onToggle={(next) => setOpen(next ? key : null)} />
          );
        })}
        {view?.kriyan ? (
          <div className="acct connection-account">
            <div className="prrow">
              <div className="pr">
                <Brand name="kriyan" />
                <span className="grow">
                  <b>Kriyan</b>
                  <span>
                    {view.kriyan.connected
                      ? "Assignments, classes and exams for the school bot"
                      : "Not connected. The school bot's planner uses it."}
                  </span>
                </span>
                {view.kriyan.connected ? <HealthPill health="working" /> : null}
              </div>
              {view.kriyan.connected ? null : <SignInButton name="Kriyan" label="Connect" start={connectKriyan} />}
            </div>
          </div>
        ) : null}
        <button type="button" className="pr addrow" onClick={onAdd}>
          <span className="logo plus">
            <Plus className="i s" />
          </span>
          <span className="grow">
            <b>Add a connection</b>
            <span>Gmail, GitHub, Cloudflare and more</span>
          </span>
        </button>
      </div>
    </div>
  );
}

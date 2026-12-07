import { addGroups, looksLikeServerUrl } from "@chitti/core/connections.logic";
import type { ConnectionApp, ConnectionsView, ServerProbe, SignInKind } from "@chitti/core/protocol";
import { ArrowLeft, Check, ChevronRight, Globe, KeyRound, LogIn, Search, X } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Brand } from "../../ui/Brand";
import { Bubble, Pane } from "../../ui/bubbles";
import { BotPicker, HealthPill, TokenField } from "./AccountsSection";
import {
  addAccount,
  addServerWith,
  type ConnectResult,
  probeServer,
  refreshConnections,
  signInTab,
} from "./useConnections";

type Target = { kind: "app"; app: ConnectionApp } | { kind: "server"; url: string; probe: ServerProbe };
type Step =
  | { name: "pick" }
  | { name: "form"; target: Target; auth: SignInKind }
  | { name: "waiting"; target: Target; account: string }
  | { name: "done"; key: string; account: string };

const ACCOUNT_NAME = /^[a-z][a-z0-9-]{0,23}$/;

function targetName(target: Target) {
  return target.kind === "app" ? target.app.name : target.probe.name;
}

function targetKey(target: Target) {
  return target.kind === "app" ? target.app.key : target.probe.key;
}

function hostOf(url: string) {
  try {
    return new URL(url.trim()).host;
  } catch {
    return url.trim();
  }
}

function PickStep({
  apps,
  onApp,
  onServer,
}: {
  apps: ConnectionApp[];
  onApp: (app: ConnectionApp) => void;
  onServer: (url: string, probe: ServerProbe) => void;
}) {
  const [query, setQuery] = useState("");
  const [probing, setProbing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  const q = query.trim().toLowerCase();
  const isUrl = looksLikeServerUrl(query);
  const matches = (app: ConnectionApp) => !q || isUrl || app.name.toLowerCase().includes(q);
  const groups = addGroups(apps.filter(matches));
  const list = [...groups.popular, ...groups.yours, ...groups.more];
  const probe = async () => {
    setProbing(true);
    setError(null);
    const result = await probeServer(query.trim());
    setProbing(false);
    if ("error" in result) setError(result.error);
    else onServer(query.trim(), result);
  };
  const row = (app: ConnectionApp) => (
    <button key={app.key} type="button" className="pr" onClick={() => onApp(app)}>
      <Brand name={app.key} />
      <span className="grow">
        <b>{app.name}</b>
        <span>
          {app.accounts.length
            ? app.accounts.map((a) => a.name).join(", ")
            : app.signIn === "token"
              ? "Paste an API token"
              : "Sign in"}
        </span>
      </span>
      <ChevronRight className="i s chev" aria-hidden="true" />
    </button>
  );
  return (
    <>
      <form
        className="addsearch"
        onSubmit={(e) => {
          e.preventDefault();
          if (isUrl) probe();
          else if (list[0]) onApp(list[0]);
        }}
      >
        <Search className="i s" aria-hidden="true" />
        <input
          ref={input}
          className="in"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setError(null);
          }}
          placeholder="Search apps or paste a server address"
          aria-label="Search apps or paste an MCP server address"
          autoCapitalize="none"
          spellCheck={false}
        />
      </form>
      {isUrl ? (
        <div className="panel">
          <button type="button" className="pr" onClick={probe} disabled={probing}>
            <span className="logo plus">
              <Globe className="i s" />
            </span>
            <span className="grow">
              <b>{hostOf(query)}</b>
              <span>{probing ? "Looking at the server…" : "Connect this MCP server"}</span>
            </span>
            <ChevronRight className="i s chev" aria-hidden="true" />
          </button>
        </div>
      ) : null}
      {error ? (
        <p className="err" role="alert">
          {error}
        </p>
      ) : null}
      {isUrl
        ? null
        : (
            [
              ["Popular", groups.popular],
              ["Add another account", groups.yours],
              ["More apps", groups.more],
            ] as const
          ).map(([label, group]) =>
            group.length ? (
              <div key={label} className="addgroup">
                <p className="dlabel">{label}</p>
                <div className="panel">{group.map(row)}</div>
              </div>
            ) : null,
          )}
      {!list.length && !isUrl ? (
        <p className="meta">
          No app called “{query.trim()}”. Paste its MCP server address instead, like https://mcp.example.com/mcp.
        </p>
      ) : null}
    </>
  );
}

function FormStep({
  target,
  auth,
  setAuth,
  takenNames,
  onStarted,
  onConnected,
}: {
  target: Target;
  auth: SignInKind;
  setAuth: (auth: SignInKind) => void;
  takenNames: string[];
  onStarted: (account: string) => void;
  onConnected: (account: string) => void;
}) {
  const name = targetName(target);
  const first = !takenNames.length;
  const [account, setAccount] = useState(first ? "main" : "");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alias = account.trim().toLowerCase();
  const aliasProblem = !alias
    ? null
    : !ACCOUNT_NAME.test(alias)
      ? "Use lowercase letters, numbers and dashes, starting with a letter."
      : takenNames.includes(alias)
        ? `${name} already has an account called ${alias}.`
        : null;
  const app = target.kind === "app" ? target.app : null;
  const tokenPage = app?.tokenPage ?? null;
  const tokenHint = app?.tokenHint ?? null;
  const canSwitch = target.kind === "server";
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const start = (): Promise<ConnectResult> =>
      target.kind === "app"
        ? addAccount(target.app.key, alias, auth === "token" ? token.trim() : undefined)
        : addServerWith(target.url, auth, alias, auth === "token" ? token.trim() : undefined);
    const result = auth === "token" ? await start() : await signInTab(start);
    setBusy(false);
    setToken("");
    if (result.connected) {
      refreshConnections();
      onConnected(alias);
    } else if (result.url) onStarted(alias);
    else setError(result.error ?? "That didn't work. Try again.");
  };
  return (
    <form className="addform" onSubmit={submit}>
      <label className="fl">
        <span>Account name</span>
        <input
          className="in"
          value={account}
          onChange={(e) => setAccount(e.target.value)}
          placeholder="work, personal, school"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={24}
          aria-invalid={Boolean(aliasProblem)}
        />
        <small>{aliasProblem ?? `Bots see it as ${targetKey(target)}/${alias || "name"}.`}</small>
      </label>
      {auth === "token" ? (
        <div className="fl">
          <span>{target.kind === "app" ? `${name} API token` : "Token"}</span>
          <TokenField label={`${name} token`} value={token} onChange={setToken} autoFocus={!first} />
          <small>
            {tokenHint ? `${tokenHint} ` : null}
            {tokenPage ? (
              <a href={tokenPage} target="_blank" rel="noopener noreferrer">
                Make one on {name}
              </a>
            ) : (
              "Chitti sends it to the server as a bearer token."
            )}
          </small>
        </div>
      ) : (
        <p className="meta">
          {name}'s own sign-in opens in a new tab. Pick what bots may reach there, then come back here.
        </p>
      )}
      {error ? (
        <p className="err" role="alert">
          {error}
        </p>
      ) : null}
      <div className="signin-foot">
        <p className="keeps">
          <KeyRound className="i s" aria-hidden="true" />
          {auth === "token"
            ? "Kept on the Mac. Bots never see it."
            : "Chitti keeps the sign-in on the Mac. Bots never see it."}
        </p>
        <Bubble
          type="submit"
          className="btn pri press"
          disabled={busy || !alias || Boolean(aliasProblem) || (auth === "token" && !token.trim())}
        >
          {busy ? (auth === "token" ? "Checking…" : "Opening…") : auth === "token" ? "Connect" : `Sign in to ${name}`}
        </Bubble>
      </div>
      {canSwitch ? (
        <button type="button" className="linkbtn" onClick={() => setAuth(auth === "token" ? "oauth" : "token")}>
          {auth === "token" ? "Sign in instead" : "Use a token instead"}
        </button>
      ) : null}
    </form>
  );
}

function WaitingStep({ name, onRetry }: { name: string; onRetry: () => void }) {
  return (
    <div className="addwait">
      <span className="logo plus big">
        <LogIn className="i" />
      </span>
      <p>
        <b>Finish signing in to {name} in the new tab.</b>
        <span>This updates by itself when you come back.</span>
      </p>
      <button type="button" className="linkbtn" onClick={onRetry}>
        The tab didn't open? Try again
      </button>
    </div>
  );
}

function DoneStep({ app, account, onClose }: { app: ConnectionApp; account: string; onClose: () => void }) {
  const found = app.accounts.find((a) => a.name === account);
  return (
    <div className="adddone">
      <div className="donehead">
        <span className="logo plus big ok">
          <Check className="i" />
        </span>
        <p>
          <b>
            {app.name}
            {account === "main" ? "" : ` · ${account}`} is connected
          </b>
          <span>
            {found?.identity ? `${found.identity} · ` : ""}
            {app.tools} tools
          </span>
        </p>
        {found ? <HealthPill health={found.health} /> : null}
      </div>
      <p className="dlabel">Which bots can use it?</p>
      <BotPicker app={app} name={account} />
      <p className="meta">Sending, posting, paying and submitting always ask you first.</p>
      <div className="signin-foot">
        <span />
        <Bubble type="button" className="btn pri press" onClick={onClose}>
          Done
        </Bubble>
      </div>
    </div>
  );
}

export function AddConnectionSheet({ view, onClose }: { view: ConnectionsView | null; onClose: () => void }) {
  const [step, setStep] = useState<Step>({ name: "pick" });
  const apps = view?.apps ?? [];
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  useEffect(() => {
    if (step.name !== "waiting") return;
    const key = targetKey(step.target);
    const account = apps.find((a) => a.key === key)?.accounts.find((a) => a.name === step.account);
    if (account?.health === "working") setStep({ name: "done", key, account: step.account });
  }, [apps, step]);
  useEffect(() => {
    if (step.name !== "waiting") return;
    const t = setInterval(refreshConnections, 4_000);
    return () => clearInterval(t);
  }, [step.name]);
  const doneApp = step.name === "done" ? apps.find((a) => a.key === step.key) : undefined;
  const title =
    step.name === "pick"
      ? "Add a connection"
      : step.name === "done"
        ? "Connected"
        : `Connect ${targetName(step.target)}`;
  const icon =
    step.name === "form" || step.name === "waiting" ? (
      step.target.kind === "app" ? (
        <Brand name={step.target.app.key} />
      ) : (
        <span className="logo plus">
          <Globe className="i s" />
        </span>
      )
    ) : null;
  return createPortal(
    <>
      <div className="scrim" onClick={onClose} aria-hidden="true" />
      <Pane className="sheet addsheet" role="dialog" aria-modal="true" aria-label={title}>
        <div className="signin-head">
          <span className="addtitle">
            {step.name === "form" || step.name === "waiting" ? (
              <button
                type="button"
                className="btn ico"
                aria-label="Back"
                onClick={() =>
                  setStep(step.name === "waiting" ? { ...step, name: "form", auth: "oauth" } : { name: "pick" })
                }
              >
                <ArrowLeft className="i" />
              </button>
            ) : null}
            {icon}
            <h3>{title}</h3>
          </span>
          <button type="button" className="btn ico" aria-label="Close" onClick={onClose}>
            <X className="i" />
          </button>
        </div>
        {step.name === "pick" ? (
          <PickStep
            apps={apps}
            onApp={(app) => setStep({ name: "form", target: { kind: "app", app }, auth: app.signIn })}
            onServer={(url, probe) => {
              const known = probe.known ? apps.find((a) => a.key === probe.key) : undefined;
              setStep({
                name: "form",
                target: known ? { kind: "app", app: known } : { kind: "server", url, probe },
                auth: known?.signIn ?? probe.signIn,
              });
            }}
          />
        ) : step.name === "form" ? (
          <FormStep
            target={step.target}
            auth={step.auth}
            setAuth={(auth) => setStep({ ...step, auth })}
            takenNames={apps.find((a) => a.key === targetKey(step.target))?.accounts.map((a) => a.name) ?? []}
            onStarted={(account) => setStep({ name: "waiting", target: step.target, account })}
            onConnected={(account) => setStep({ name: "done", key: targetKey(step.target), account })}
          />
        ) : step.name === "waiting" ? (
          <WaitingStep
            name={targetName(step.target)}
            onRetry={() => setStep({ name: "form", target: step.target, auth: "oauth" })}
          />
        ) : doneApp ? (
          <DoneStep app={doneApp} account={step.account} onClose={onClose} />
        ) : (
          <p className="meta">Loading the new account…</p>
        )}
      </Pane>
    </>,
    document.querySelector(".cx") ?? document.body,
  );
}

import { addGroups } from "@chitti/core/connections.logic";
import type { ConnectionApp, ConnectionsView } from "@chitti/core/protocol";
import { ArrowLeft, Check, ChevronRight, KeyRound, LogIn, Search, X } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Brand } from "../../ui/Brand";
import { Bubble, Pane } from "../../ui/bubbles";
import { BotPicker, HealthPill } from "./AccountsSection";
import { addAccount, signInTab } from "./useConnections";

type Step =
  | { name: "pick" }
  | { name: "form"; target: ConnectionApp }
  | { name: "waiting"; target: ConnectionApp; account: string; url: string }
  | { name: "done"; key: string; account: string };

const ACCOUNT_NAME = /^[a-z][a-z0-9-]{0,23}$/;

function PickStep({ apps, onApp }: { apps: ConnectionApp[]; onApp: (app: ConnectionApp) => void }) {
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  const q = query.trim().toLowerCase();
  const matches = (app: ConnectionApp) => !q || app.name.toLowerCase().includes(q);
  const groups = addGroups(apps.filter(matches));
  const list = [...groups.popular, ...groups.yours, ...groups.more];
  const row = (app: ConnectionApp) => (
    <button key={app.key} type="button" className="pr" onClick={() => onApp(app)}>
      <Brand name={app.key} />
      <span className="grow">
        <b>{app.name}</b>
        <span>{app.accounts.length ? app.accounts.map((a) => a.name).join(", ") : "Sign in"}</span>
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
          if (list[0]) onApp(list[0]);
        }}
      >
        <Search className="i s" aria-hidden="true" />
        <input
          ref={input}
          className="in"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search apps"
          aria-label="Search apps"
          autoCapitalize="none"
          spellCheck={false}
        />
      </form>
      {(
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
      {!list.length ? <p className="meta">No app called “{query.trim()}”.</p> : null}
    </>
  );
}

function FormStep({
  target,
  takenNames,
  onStarted,
}: {
  target: ConnectionApp;
  takenNames: string[];
  onStarted: (account: string, url: string) => void;
}) {
  const name = target.name;
  const first = !takenNames.length;
  const [account, setAccount] = useState(first ? "main" : "");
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
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const result = await signInTab(() => addAccount(target.key, alias));
    setBusy(false);
    if (result.url) onStarted(alias, result.url);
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
        <small>{aliasProblem ?? `Bots see it as ${target.key}/${alias || "name"}.`}</small>
      </label>
      <p className="meta">Finish connecting {name} on Composio's page, then come back here.</p>
      {error ? (
        <p className="err" role="alert">
          {error}
        </p>
      ) : null}
      <div className="signin-foot">
        <p className="keeps">
          <KeyRound className="i s" aria-hidden="true" />
          Composio stores the sign-in.
        </p>
        <Bubble type="submit" className="btn pri press" disabled={busy || !alias || Boolean(aliasProblem)}>
          {busy ? "Opening…" : `Sign in to ${name}`}
        </Bubble>
      </div>
    </form>
  );
}

function WaitingStep({ name, url }: { name: string; url: string }) {
  return (
    <div className="addwait">
      <span className="logo plus big">
        <LogIn className="i" />
      </span>
      <p>
        <b>Finish signing in to {name} in the new tab.</b>
        <span>This updates by itself when you come back.</span>
      </p>
      <a className="linkbtn" href={url} target="_blank" rel="noopener noreferrer">
        Open sign-in again
      </a>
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
          {found?.identity ? <span>{found.identity}</span> : null}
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
    const key = step.target.key;
    const account = apps.find((a) => a.key === key)?.accounts.find((a) => a.name === step.account);
    if (account?.health === "working") setStep({ name: "done", key, account: step.account });
  }, [apps, step]);
  const doneApp = step.name === "done" ? apps.find((a) => a.key === step.key) : undefined;
  const title =
    step.name === "pick" ? "Add a connection" : step.name === "done" ? "Connected" : `Connect ${step.target.name}`;
  const icon = step.name === "form" || step.name === "waiting" ? <Brand name={step.target.key} /> : null;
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
                  setStep(step.name === "waiting" ? { name: "form", target: step.target } : { name: "pick" })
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
          <PickStep apps={apps} onApp={(app) => setStep({ name: "form", target: app })} />
        ) : step.name === "form" ? (
          <FormStep
            target={step.target}
            takenNames={apps.find((a) => a.key === step.target.key)?.accounts.map((a) => a.name) ?? []}
            onStarted={(account, url) => setStep({ name: "waiting", target: step.target, account, url })}
          />
        ) : step.name === "waiting" ? (
          <WaitingStep name={step.target.name} url={step.url} />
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

import { botName } from "@chitti/core/bots.logic";
import { botsAllowedLogin, loginAccessLine, matchesLogin } from "@chitti/core/logins.logic";
import type { RuleAction } from "@chitti/core/protocol";
import { loginRuleFor } from "@chitti/core/rules.logic";
import { Eye, EyeOff, KeyRound, Plus, X } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { client, useChitti } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { Brand } from "../../ui/Brand";
import { addLogin, refreshConnections, useConnections, type VaultLogin } from "./useConnections";

const ACTIONS: { value: RuleAction; label: string }[] = [
  { value: "allow", label: "Allow" },
  { value: "ask", label: "Ask" },
  { value: "never", label: "Never" },
];

function LoginDetail({ login }: { login: VaultLogin }) {
  const { state } = useChitti();
  const bots = Object.values(state.bots).map((s) => s.bot);
  return (
    <div className="detail">
      <p className="dlabel">Bots that can sign in with it</p>
      {bots.map((b) => {
        const current = loginRuleFor(state, b.id, login.id);
        return (
          <div key={b.id} className="pol">
            <span className="polbot">
              <Avatar bot={b} status="done" size={18} dot={false} />
              {botName(b)}
            </span>
            <span className="seg3">
              {ACTIONS.map((a) => (
                <button
                  key={a.value}
                  type="button"
                  aria-pressed={current === a.value}
                  aria-label={`${a.label}: ${botName(b)} signs in to ${login.host}`}
                  className={current === a.value ? `on${a.value === "ask" ? " ask" : ""}` : ""}
                  onClick={() =>
                    client.send({
                      type: "rule.set",
                      app: `login:${login.id}`,
                      group: "read",
                      botId: b.id,
                      action: a.value,
                    })
                  }
                >
                  {a.label}
                </button>
              ))}
            </span>
          </div>
        );
      })}
      {bots.length ? (
        <p className="meta">Ask shows you a card the first time: No, Once or Always.</p>
      ) : (
        <p className="meta">No bots yet.</p>
      )}
    </div>
  );
}

function AddLoginSheet({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const previous = document.activeElement;
    first.current?.focus();
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const host = String(fields.get("host") ?? "");
    form.reset();
    setShow(false);
    setBusy(true);
    setError(null);
    const failed = await addLogin({
      host,
      username: String(fields.get("username") ?? ""),
      password: String(fields.get("password") ?? ""),
      authenticator: String(fields.get("authenticator") ?? ""),
    });
    setBusy(false);
    if (failed) {
      setError(failed);
      const hostField = form.elements.namedItem("host");
      if (hostField instanceof HTMLInputElement) hostField.value = host;
    } else onSaved();
  };
  return createPortal(
    <>
      <div className="scrim" onClick={busy ? undefined : onClose} aria-hidden="true" />
      <form
        className="sheet signin-sheet"
        aria-label="Add a login"
        onSubmit={submit}
        onKeyDown={(e) => e.key === "Escape" && !busy && onClose()}
      >
        <div className="signin-head">
          <h3>Add a login</h3>
          <button type="button" className="btn ico" aria-label="Close" onClick={onClose} disabled={busy}>
            <X className="i" />
          </button>
        </div>
        <label className="fl">
          <span>Website</span>
          <input
            ref={first}
            className="in"
            name="host"
            placeholder="github.com"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            required
            maxLength={2048}
          />
        </label>
        <label className="fl">
          <span>Email or username</span>
          <input
            className="in"
            name="username"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            required
            maxLength={1024}
          />
        </label>
        <div className="fl">
          <span id="addlogin-pw">Password</span>
          <div className="signin-pw">
            <input
              className="in"
              name="password"
              aria-labelledby="addlogin-pw"
              type={show ? "text" : "password"}
              autoComplete="new-password"
              required
              maxLength={4096}
            />
            <button
              type="button"
              className="btn ico"
              aria-label={show ? "Hide password" : "Show password"}
              aria-pressed={show}
              onClick={() => setShow(!show)}
            >
              {show ? <EyeOff className="i" /> : <Eye className="i" />}
            </button>
          </div>
        </div>
        <label className="fl">
          <span>Authenticator setup key (optional)</span>
          <input
            className="in"
            name="authenticator"
            type="password"
            autoComplete="off"
            maxLength={2048}
            placeholder="From the site's 2FA page"
          />
        </label>
        {error ? (
          <p className="err" role="alert">
            {error}
          </p>
        ) : null}
        <div className="signin-foot">
          <p>Saved to the agent vault. Bots never see it, and each one asks you before using it.</p>
          <button type="submit" className="btn pri press" disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </>,
    document.querySelector(".cx") ?? document.body,
  );
}

export function PasswordsPage({ phone }: { phone: boolean }) {
  const view = useConnections();
  const { state } = useChitti();
  const [open, setOpen] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const logins = (view?.logins ?? []).filter((l) => matchesLogin(l, query));
  return (
    <div className="page">
      <div className="ph1">
        <h2 hidden={phone}>Passwords</h2>
        <p>Bots sign in with logins from your 1Password agent vault. They never see a password.</p>
      </div>
      <div className="sec">
        <h3>
          Logins
          <span>
            1Password · {view?.vault.name ?? "agent"} vault · {view?.vault.items ?? 0} items
          </span>
        </h3>
        <input
          className="in loginsearch"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search logins"
          aria-label="Search logins"
        />
        <div className="panel">
          {logins.map((l) => {
            const allowed = botsAllowedLogin(state, l.id);
            const expanded = open === l.id;
            return (
              <div key={l.id} className="acct">
                <div className="prrow">
                  <button
                    type="button"
                    className="pr"
                    aria-expanded={expanded}
                    onClick={() => setOpen(expanded ? null : l.id)}
                  >
                    <Brand name={l.host.split(".").at(-2) ?? l.host} />
                    <span className="grow">
                      <b>{l.host}</b>
                      <span>
                        {l.account ? `${l.account} · ` : ""}
                        {loginAccessLine(allowed)}
                      </span>
                    </span>
                    {allowed.length ? (
                      <span className="stack">
                        {allowed.slice(0, 4).map((b) => (
                          <Avatar key={b.id} bot={b} status="done" size={22} dot={false} />
                        ))}
                      </span>
                    ) : null}
                    <span className="meth">
                      {l.method === "passkey" ? <KeyRound className="i s" /> : null}
                      {l.method === "passkey" ? "Passkey" : "Password"}
                    </span>
                  </button>
                </div>
                {expanded ? <LoginDetail login={l} /> : null}
              </div>
            );
          })}
          {view && !view.logins.length ? (
            <p className="meta pad side">
              No logins in the agent vault yet. Add one here, or a bot asks you to save one the first time it signs in
              somewhere.
            </p>
          ) : null}
          {view?.logins.length && !logins.length ? (
            <p className="meta pad side">No logins match "{query.trim()}".</p>
          ) : null}
          <button type="button" className="pr" onClick={() => setAdding(true)}>
            <span className="logo plus">
              <Plus className="i s" />
            </span>
            <span className="grow">
              <b>Add a login</b>
              <span>Saved to the agent vault in 1Password</span>
            </span>
          </button>
        </div>
      </div>
      {adding ? (
        <AddLoginSheet
          onClose={() => setAdding(false)}
          onSaved={() => {
            setAdding(false);
            setQuery("");
            refreshConnections();
          }}
        />
      ) : null}
    </div>
  );
}

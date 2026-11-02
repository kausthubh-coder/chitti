import { botName } from "@chitti/core/bots.logic";
import {
  botsAllowedLogin,
  expiryLine,
  loginAccessLine,
  matchesLogin,
  offSites,
  siteApp,
  siteOff,
} from "@chitti/core/logins.logic";
import { loginRuleFor } from "@chitti/core/rules.logic";
import { SegmentedControl } from "bubli";
import { Eye, EyeOff, KeyRound, Plus, X } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { client, useChitti, useNow } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { Brand } from "../../ui/Brand";
import { Bubble, Pane } from "../../ui/bubbles";
import { RuleSeg } from "./RuleSeg";
import {
  addLogin,
  forgetPasskey,
  refreshConnections,
  refreshSignIns,
  type SignInsView,
  signOutBot,
  useConnections,
  useSignIns,
  type VaultLogin,
} from "./useConnections";

const brandOf = (host: string) => host.split(".").at(-2) ?? host;

function SiteSwitch({ site }: { site: string }) {
  const { state } = useChitti();
  const off = siteOff(state, site);
  return (
    <div className="pol">
      <span>Bots can sign in to {site}</span>
      <SegmentedControl
        aria-label={`Bots sign in to ${site}`}
        value={off ? "Off" : "On"}
        items={[
          { key: "On", label: "On" },
          { key: "Off", label: <span className={off ? "ask" : ""}>Off</span> },
        ]}
        onValueChange={(label) =>
          client.send({
            type: "rule.set",
            app: siteApp(site),
            group: "read",
            action: label === "Off" ? "never" : "allow",
          })
        }
      />
    </div>
  );
}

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
            <RuleSeg
              label={`${botName(b)} signs in to ${login.host}`}
              current={current}
              onPick={(value) =>
                client.send({ type: "rule.set", app: `login:${login.id}`, group: "read", botId: b.id, action: value })
              }
            />
          </div>
        );
      })}
      {bots.length ? (
        <p className="meta">Ask shows you a card the first time: No, Once or Always.</p>
      ) : (
        <p className="meta">No bots yet.</p>
      )}
      <SiteSwitch site={login.site} />
    </div>
  );
}

function SessionDetail({ session, onDone }: { session: SignInsView["sessions"][number]; onDone: () => void }) {
  const { state } = useChitti();
  const now = useNow();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const signOut = async (botId: string) => {
    setBusy(botId);
    setError(null);
    const failed = await signOutBot(botId, session.site);
    setBusy(null);
    if (failed) setError(failed);
    else onDone();
  };
  return (
    <div className="detail">
      <p className="dlabel">Bots signed in</p>
      {session.bots.map(({ botId, expiresAt }) => {
        const bot = state.bots[botId]?.bot;
        return (
          <div key={botId} className="pol">
            <span className="polbot">
              {bot ? <Avatar bot={bot} status="done" size={18} dot={false} /> : null}
              {bot ? botName(bot) : botId}
              <span className="meta">{expiryLine(expiresAt, now)}</span>
            </span>
            <Bubble
              type="button"
              className="btn"
              disabled={busy !== null}
              aria-label={`Sign ${bot ? botName(bot) : botId} out of ${session.site}`}
              onClick={() => signOut(botId)}
            >
              {busy === botId ? "Signing out…" : "Sign out"}
            </Bubble>
          </div>
        );
      })}
      {error ? (
        <p className="err" role="alert">
          {error}
        </p>
      ) : null}
      <p className="meta">Sign out deletes that bot's cookies for {session.site} in its Chrome.</p>
      <SiteSwitch site={session.site} />
    </div>
  );
}

function PasskeyDetail({
  site,
  passkeys,
  onDone,
}: {
  site: string;
  passkeys: SignInsView["passkeys"];
  onDone: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const remove = async (rpId: string, credentialId: string) => {
    setBusy(credentialId);
    setError(null);
    const failed = await forgetPasskey(rpId, credentialId);
    setBusy(null);
    if (failed) setError(failed);
    else onDone();
  };
  return (
    <div className="detail">
      <p className="dlabel">Chitti's passkeys</p>
      {passkeys.map((p) => (
        <div key={p.credentialId} className="pol">
          <span className="polbot">
            <KeyRound className="i s" />
            {p.rpId} · {p.credentialId.slice(0, 8)}
          </span>
          <Bubble
            type="button"
            className="btn"
            disabled={busy !== null}
            aria-label={`Remove passkey ${p.credentialId.slice(0, 8)} for ${p.rpId}`}
            onClick={() => remove(p.rpId, p.credentialId)}
          >
            {busy === p.credentialId ? "Removing…" : "Remove"}
          </Bubble>
        </div>
      ))}
      {error ? (
        <p className="err" role="alert">
          {error}
        </p>
      ) : null}
      <p className="meta">
        Remove deletes Chitti's copy. {site} still lists the passkey in its security settings; remove it there too.
      </p>
      <SiteSwitch site={site} />
    </div>
  );
}

function AddLoginSheet({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);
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
      <Pane as="form" className="sheet signin-sheet" aria-label="Add a login" onSubmit={submit}>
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
          <Bubble type="submit" className="btn pri press" disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </Bubble>
        </div>
      </Pane>
    </>,
    document.querySelector(".cx") ?? document.body,
  );
}

export function PasswordsPage({ phone }: { phone: boolean }) {
  const view = useConnections();
  const signIns = useSignIns();
  const { state } = useChitti();
  const now = useNow();
  const [open, setOpen] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const q = query.trim().toLowerCase();
  const siteMatches = (site: string) => !q || site.includes(q);
  const logins = (view?.logins ?? []).filter((l) => matchesLogin(l, query));
  const sessions = (signIns?.sessions ?? []).filter((s) => siteMatches(s.site));
  const passkeySites = [...new Set((signIns?.passkeys ?? []).map((p) => p.site))].filter(siteMatches);
  const off = offSites(state).filter(siteMatches);
  const toggle = (key: string) => setOpen(open === key ? null : key);
  return (
    <div className="page">
      <div className="ph1">
        <h2 hidden={phone}>Passwords</h2>
        <p>Bots sign in with logins from your 1Password agent vault. They never see a password.</p>
      </div>
      <input
        className="in loginsearch"
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search sites, logins and accounts"
        aria-label="Search passwords"
      />
      <div className="sec">
        <h3>
          Signed in
          <span>From each bot's Chrome</span>
        </h3>
        <div className="panel">
          {sessions.map((session) => {
            const expanded = open === `session:${session.site}`;
            const bots = session.bots.map((b) => state.bots[b.botId]?.bot).filter((b) => b !== undefined);
            return (
              <div key={session.site} className="acct">
                <div className="prrow">
                  <button
                    type="button"
                    className="pr"
                    aria-expanded={expanded}
                    onClick={() => toggle(`session:${session.site}`)}
                  >
                    <Brand name={brandOf(session.site)} />
                    <span className="grow">
                      <b>{session.site}</b>
                      <span>
                        {siteOff(state, session.site) ? "Off · " : ""}
                        {bots.map(botName).join(", ")}
                        {session.bots.length === 1 ? ` · ${expiryLine(session.bots[0]!.expiresAt, now)}` : ""}
                      </span>
                    </span>
                    <span className="stack">
                      {bots.slice(0, 4).map((b) => (
                        <Avatar key={b.id} bot={b} status="done" size={22} dot={false} />
                      ))}
                    </span>
                  </button>
                </div>
                {expanded ? <SessionDetail session={session} onDone={refreshSignIns} /> : null}
              </div>
            );
          })}
          {signIns && !sessions.length ? (
            <p className="meta pad side">
              {q ? `No signed-in sites match "${query.trim()}".` : "No bot is signed in anywhere yet."}
            </p>
          ) : null}
        </div>
      </div>

      <div className="sec">
        <h3>
          Chitti's passkeys
          <span>Made when a bot signed in</span>
        </h3>
        <div className="panel">
          {passkeySites.map((site) => {
            const keys = (signIns?.passkeys ?? []).filter((p) => p.site === site);
            const expanded = open === `passkey:${site}`;
            return (
              <div key={site} className="acct">
                <div className="prrow">
                  <button
                    type="button"
                    className="pr"
                    aria-expanded={expanded}
                    onClick={() => toggle(`passkey:${site}`)}
                  >
                    <Brand name={brandOf(site)} />
                    <span className="grow">
                      <b>{site}</b>
                      <span>
                        {siteOff(state, site) ? "Off · " : ""}
                        {keys.length === 1 ? "1 passkey" : `${keys.length} passkeys`}
                      </span>
                    </span>
                    <span className="meth">
                      <KeyRound className="i s" />
                      Passkey
                    </span>
                  </button>
                </div>
                {expanded ? <PasskeyDetail site={site} passkeys={keys} onDone={refreshSignIns} /> : null}
              </div>
            );
          })}
          {signIns && !passkeySites.length ? (
            <p className="meta pad side">
              {q
                ? `No passkeys match "${query.trim()}".`
                : "None yet. When a site offers to make a passkey while a bot signs in, Chitti keeps it here."}
            </p>
          ) : null}
        </div>
      </div>

      {off.length ? (
        <div className="sec">
          <h3>
            Turned off
            <span>No bot signs in here</span>
          </h3>
          <div className="panel">
            {off.map((site) => (
              <div key={site} className="acct">
                <div className="prrow">
                  <div className="pr">
                    <Brand name={brandOf(site)} />
                    <span className="grow">
                      <b>{site}</b>
                      <span>Chitti refuses to sign any bot in here</span>
                    </span>
                  </div>
                  <Bubble
                    type="button"
                    className="btn connect"
                    aria-label={`Turn sign-in back on for ${site}`}
                    onClick={() =>
                      client.send({ type: "rule.set", app: siteApp(site), group: "read", action: "allow" })
                    }
                  >
                    Turn on
                  </Bubble>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <div className="sec">
        <h3>
          Logins
          <span>
            1Password · {view?.vault.name ?? "agent"} vault · {view?.vault.items ?? 0} items
          </span>
        </h3>
        <div className="panel">
          {logins.map((l) => {
            const allowed = botsAllowedLogin(state, l.id);
            const expanded = open === `login:${l.id}`;
            return (
              <div key={l.id} className="acct">
                <div className="prrow">
                  <button type="button" className="pr" aria-expanded={expanded} onClick={() => toggle(`login:${l.id}`)}>
                    <Brand name={brandOf(l.host)} />
                    <span className="grow">
                      <b>{l.host}</b>
                      <span>
                        {l.account ? `${l.account} · ` : ""}
                        {siteOff(state, l.site) ? "Off: no bot signs in here" : loginAccessLine(allowed)}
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

import { botName } from "@chitti/core/bots.logic";
import { botsAllowedLogin, expiryLine, offSites, onePasswordLine, siteApp, siteOff } from "@chitti/core/logins.logic";
import type { ConnectionsView, RuleAction, VaultLogin } from "@chitti/core/protocol";
import { loginRuleFor, RULE_CHOICES } from "@chitti/core/rules.logic";
import { Ban, KeyRound, Plus, Search } from "lucide-react";
import { useState } from "react";
import { navigate } from "../../lib/router";
import { useChitti, useNow } from "../../lib/store";
import { useSave } from "../../lib/useSave";
import { Brand } from "../../ui/Brand";
import { ActRow, Faces, Field, Group, OpenRow, PickRow, Problem, Row, Sheet, SwitchRow } from "../../ui/kit";
import { Frame } from "../settings/Frame";
import { ItemHead } from "./AccountsPage";
import { OnePassword } from "./OnePassword";
import { addLogin, forgetPasskey, type SignInsView, signOutBot, useConnections, useSignIns } from "./useConnections";

const brandOf = (host: string) => host.split(".").at(-2) ?? host;

type Site = { key: string; host: string; site: string; login: VaultLogin | null };

function sitesOf(view: ConnectionsView | null, signIns: SignInsView | null, off: string[]): Site[] {
  const logins = view?.logins ?? [];
  const known = new Set(logins.map(({ site }) => site));
  const seen = [...(signIns?.sessions ?? []), ...(signIns?.passkeys ?? [])].map(({ site }) => site);
  const others = [...new Set([...seen, ...off])].filter((site) => !known.has(site)).sort();
  return [
    ...logins.map((login) => ({ key: login.id, host: login.host, site: login.site, login })),
    ...others.map((site) => ({ key: siteApp(site), host: site, site, login: null })),
  ];
}

export function PasswordsPage({ item }: { item?: string }) {
  const view = useConnections();
  const signIns = useSignIns();
  const { state } = useChitti();
  const [query, setQuery] = useState("");
  const [sheet, setSheet] = useState<"login" | "vault" | null>(null);
  const sites = sitesOf(view, signIns, offSites(state));
  if (item) {
    const site = sites.find(({ key }) => key === item);
    if (site) return <SitePage key={item} site={site} signIns={signIns} />;
    return (
      <Frame title="Login" parent={{ name: "passwords" }}>
        <p className="none">{view && signIns ? "This login is gone." : "Loading…"}</p>
      </Frame>
    );
  }
  const q = query.trim().toLowerCase();
  const shown = sites.filter(({ host, login }) =>
    [host, login?.title ?? "", login?.account ?? ""].some((text) => text.toLowerCase().includes(q)),
  );
  const saveTo = view?.onePassword.vaults[0]?.name;
  const use = ({ site, login }: Site) => {
    if (siteOff(state, site)) return "Never";
    const allowed = login ? botsAllowedLogin(state, login.id) : [];
    return allowed.length ? <Faces bots={allowed} /> : login ? "Asks you" : null;
  };
  return (
    <Frame title="Passwords">
      <p className="lead">Bots sign in with these. They never see a password.</p>
      {sites.length > 8 ? (
        <label className="searchbox">
          <Search className="i s" aria-hidden />
          <input
            className="writein"
            type="search"
            aria-label="Search passwords"
            placeholder="Search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
      ) : null}
      <Group label="Saved logins">
        {shown.map((site) => (
          <OpenRow
            key={site.key}
            brand={brandOf(site.host)}
            title={site.host}
            sub={[
              site.login?.account,
              site.login?.method === "passkey" || signIns?.passkeys.some((p) => p.site === site.site)
                ? "Passkey"
                : null,
              site.login ? null : "Not in 1Password",
            ]
              .filter(Boolean)
              .join(" · ")}
            value={use(site)}
            onOpen={() => navigate({ name: "passwords", item: site.key })}
          />
        ))}
        {view && (!shown.length || !(q || saveTo)) ? (
          <p className="none">
            {q
              ? `Nothing matches "${query.trim()}".`
              : saveTo
                ? "Nothing here yet. Add a login here or in 1Password."
                : "Connect 1Password to use your logins. Until then, you sign in yourself when a site asks."}
          </p>
        ) : null}
        {saveTo ? <ActRow icon={Plus} title="Add a login" onAct={() => setSheet("login")} /> : null}
      </Group>
      {view ? (
        <Group label="Where they're kept">
          <OpenRow
            brand="op"
            title="1Password"
            sub={view.onePassword.state === "failing" ? undefined : onePasswordLine(view.onePassword)}
            bad={view.onePassword.state === "failing" ? onePasswordLine(view.onePassword) : undefined}
            onOpen={() => setSheet("vault")}
          />
        </Group>
      ) : null}
      {sheet === "vault" && view ? <OnePassword status={view.onePassword} onClose={() => setSheet(null)} /> : null}
      {sheet === "login" && saveTo ? <AddLogin vault={saveTo} onClose={() => setSheet(null)} /> : null}
    </Frame>
  );
}

function AddLogin({ vault, onClose }: { vault: string; onClose: () => void }) {
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const submit = async (form: HTMLFormElement) => {
    const typed = new FormData(form);
    const text = (name: string) => String(typed.get(name) ?? "");
    const fields = {
      host: text("host"),
      username: text("username"),
      password: text("password"),
      authenticator: text("authenticator"),
    };
    form.reset();
    setShow(false);
    setBusy(true);
    setProblem(null);
    const failed = await addLogin(fields);
    setBusy(false);
    if (!failed) return onClose();
    setProblem(failed);
    const host = form.elements.namedItem("host");
    if (host instanceof HTMLInputElement) host.value = fields.host;
  };
  return (
    <Sheet title="Add a login" action={{ label: "Save", ready: !busy }} onClose={onClose} onSubmit={submit}>
      <Group help={`Saved to your ${vault} vault. Bots never see it, and each one asks you before using it.`}>
        <Field label="Website" name="host" placeholder="github.com" required maxLength={2048} />
        <Field label="Email or username" name="username" required maxLength={1024} />
        <Field
          label="Password"
          name="password"
          type={show ? "text" : "password"}
          autoComplete="new-password"
          required
          maxLength={4096}
        />
        <SwitchRow title="Show the password" on={show} onChange={setShow} />
        <Field
          label="Authenticator setup key (optional)"
          name="authenticator"
          type="password"
          placeholder="From the site's 2FA page"
          maxLength={2048}
        />
      </Group>
      <Problem>{problem}</Problem>
    </Sheet>
  );
}

function SitePage({ site: { host, site, login }, signIns }: { site: Site; signIns: SignInsView | null }) {
  const { state } = useChitti();
  const now = useNow(60_000);
  const { off, problem, save } = useSave();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const signedIn = signIns?.sessions.find((s) => s.site === site)?.bots ?? [];
  const passkeys = (signIns?.passkeys ?? []).filter((p) => p.site === site);
  const run = async (act: () => Promise<string | null>) => {
    setBusy(true);
    setFailed(await act());
    setBusy(false);
  };
  return (
    <Frame
      title={host}
      parent={{ name: "passwords" }}
      hero={
        <ItemHead art={<Brand name={brandOf(host)} />} title={host}>
          {login?.account ? <p>{login.account}</p> : null}
        </ItemHead>
      }
    >
      {login ? (
        <Group label="Who may sign in with it" help="Asks you means a card the first time: No, Once or Always.">
          {Object.values(state.bots).map((s) => (
            <PickRow
              key={s.bot.id}
              bot={s}
              title={botName(s.bot)}
              name={`${botName(s.bot)} signs in to ${host}`}
              options={RULE_CHOICES}
              picked={loginRuleFor(state, s.bot.id, login.id)}
              disabled={off}
              onPick={(action) =>
                save({
                  type: "rule.set",
                  app: `login:${login.id}`,
                  group: "read",
                  botId: s.bot.id,
                  action: action as RuleAction,
                })
              }
            />
          ))}
        </Group>
      ) : null}
      {signedIn.length ? (
        <Group label="Signed in now" help={`Signing out clears that bot's cookies for ${site}.`}>
          {signedIn.map(({ botId, expiresAt }) => {
            const s = state.bots[botId];
            const name = s ? botName(s.bot) : botId;
            return (
              <Row
                key={botId}
                bot={s}
                title={name}
                sub={expiryLine(expiresAt, now)}
                end={
                  <button
                    type="button"
                    className="ksmall"
                    disabled={busy}
                    aria-label={`Sign ${name} out of ${site}`}
                    onClick={() => run(() => signOutBot(botId, site))}
                  >
                    Sign out
                  </button>
                }
              />
            );
          })}
        </Group>
      ) : null}
      {passkeys.length ? (
        <Group label="Passkeys Chitti made" help={`Removing one deletes Chitti's copy. Remove it on ${site} too.`}>
          {passkeys.map(({ rpId, credentialId }) => (
            <Row
              key={credentialId}
              icon={KeyRound}
              title={rpId}
              sub={credentialId.slice(0, 8)}
              end={
                <button
                  type="button"
                  className="ksmall"
                  disabled={busy}
                  aria-label={`Remove passkey ${credentialId.slice(0, 8)} for ${rpId}`}
                  onClick={() => run(() => forgetPasskey(rpId, credentialId))}
                >
                  Remove
                </button>
              }
            />
          ))}
        </Group>
      ) : null}
      <Problem>{failed ?? problem}</Problem>
      <Group
        help={
          login
            ? `The password is in your ${login.vault} vault. Chitti fills it in, and bots never see it. Change it there.`
            : undefined
        }
      >
        <SwitchRow
          icon={Ban}
          title="Never sign in here"
          on={siteOff(state, site)}
          disabled={off}
          onChange={(on) =>
            save({ type: "rule.set", app: siteApp(site), group: "read", action: on ? "never" : "allow" })
          }
        />
      </Group>
    </Frame>
  );
}

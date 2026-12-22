import { siteLetter } from "@chitti/core/botAccess.logic";
import { botName } from "@chitti/core/bots.logic";
import {
  botsAllowedLogin,
  expiryLine,
  offSites,
  onePasswordLine,
  type SignInsView,
  type Site,
  siteApp,
  siteOff,
  sitesOf,
} from "@chitti/core/logins.logic";
import type { RuleAction } from "@chitti/core/protocol";
import { loginRuleFor, RULE_CHOICES } from "@chitti/core/rules.logic";
import { Ban, KeyRound, Plus } from "lucide-react-native";
import { useState } from "react";
import { postPrivate, useApi, useChitti, useNow } from "../../lib/store";
import { useSave } from "../../lib/useSave";
import { Brand } from "../../ui/Brand";
import { Page } from "../../ui/Page";
import {
  ActRow,
  Faces,
  Field,
  Group,
  ItemHead,
  Lead,
  Note,
  OpenRow,
  PickRow,
  Problem,
  Row,
  Small,
  SwitchRow,
} from "../../ui/rows";
import { SearchBox } from "../../ui/SearchBox";
import { ModalSheet } from "../../ui/Sheet";
import { openSettings } from "../settings/pages";
import { useConnectionsView } from "./connectionsApi";
import { OnePassword } from "./OnePassword";
import { useClearOnLeave } from "./SecretSheet";

export function PasswordsPage({ item }: { item?: string }) {
  const view = useConnectionsView();
  const signIns = useApi<SignInsView>("/api/sign-ins");
  const { state } = useChitti();
  const [query, setQuery] = useState("");
  const [sheet, setSheet] = useState<"login" | "vault" | null>(null);
  const sites = sitesOf(view, signIns, offSites(state));
  if (item) {
    const site = sites.find(({ key }) => key === item);
    if (site) return <SitePage site={site} signIns={signIns} />;
    return (
      <Page title="Login">
        <Group>
          <Note>{view && signIns ? "This login is gone." : "Loading…"}</Note>
        </Group>
      </Page>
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
    <Page title="Passwords">
      <Lead>Bots sign in with these. They never see a password.</Lead>
      {sites.length > 8 ? (
        <SearchBox label="Search passwords" placeholder="Search" query={query} onQuery={setQuery} />
      ) : null}
      <Group label="Saved logins">
        {shown.map((site) => (
          <OpenRow
            key={site.key}
            brand={siteLetter(site.host)}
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
            onOpen={() => openSettings("passwords", site.key)}
          />
        ))}
        {!view ? (
          <Note>Loading…</Note>
        ) : !shown.length || !(q || saveTo) ? (
          <Note>
            {q
              ? `Nothing matches "${query.trim()}".`
              : saveTo
                ? "Nothing here yet. Add a login here or in 1Password."
                : "Connect 1Password to use your logins. Until then, you sign in yourself when a site asks."}
          </Note>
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
    </Page>
  );
}

const BLANK = { username: "", password: "", authenticator: "" };

function AddLogin({ vault, onClose }: { vault: string; onClose: () => void }) {
  const [host, setHost] = useState("");
  const [typed, setTyped] = useState(BLANK);
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const clear = () => {
    setTyped(BLANK);
    setShow(false);
  };
  useClearOnLeave(clear);
  const submit = async () => {
    const fields = { host, ...typed };
    clear();
    setBusy(true);
    setProblem(null);
    const failed = await postPrivate("/api/logins", fields, "Couldn't save the login. Try again.");
    setBusy(false);
    if (failed) setProblem(failed);
    else onClose();
  };
  const field = (name: keyof typeof BLANK) => ({
    value: typed[name],
    onChangeText: (text: string) => setTyped((now) => ({ ...now, [name]: text })),
  });
  return (
    <ModalSheet
      title="Add a login"
      action={{ label: "Save", ready: !busy && Boolean(host.trim() && typed.username && typed.password), run: submit }}
      onClose={onClose}
    >
      <Group help={`Saved to your ${vault} vault. Bots never see it, and each one asks you before using it.`}>
        <Field
          label="Website"
          value={host}
          onChangeText={setHost}
          placeholder="github.com"
          keyboardType="url"
          maxLength={2048}
          autoFocus
        />
        <Field label="Email or username" {...field("username")} maxLength={1024} />
        <Field label="Password" {...field("password")} secureTextEntry={!show} maxLength={4096} />
        <SwitchRow title="Show the password" on={show} onChange={setShow} />
        <Field
          label="Authenticator setup key (optional)"
          {...field("authenticator")}
          secureTextEntry
          placeholder="From the site's 2FA page"
          maxLength={2048}
        />
      </Group>
      <Problem>{problem}</Problem>
    </ModalSheet>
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
  const post = async (path: string, body: unknown, otherwise: string) => {
    setBusy(true);
    setFailed(await postPrivate(path, body, otherwise));
    setBusy(false);
  };
  return (
    <Page
      title={host}
      hero={<ItemHead art={<Brand name={siteLetter(host)} size={60} />} title={host} sub={login?.account ?? undefined} />}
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
                  <Small
                    title="Sign out"
                    label={`Sign ${name} out of ${site}`}
                    disabled={busy}
                    onPress={() =>
                      post("/api/sign-ins/sign-out", { botId, site }, "Couldn't sign out. Try again.")
                    }
                  />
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
                <Small
                  title="Remove"
                  label={`Remove passkey ${credentialId.slice(0, 8)} for ${rpId}`}
                  disabled={busy}
                  onPress={() =>
                    post(
                      "/api/sign-ins/forget-passkey",
                      { rpId, credentialId },
                      "Couldn't remove the passkey. Try again.",
                    )
                  }
                />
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
    </Page>
  );
}

import { botName } from "@chitti/core/bots.logic";
import {
  botsAllowedLogin,
  expiryLine,
  loginAccessLine,
  matchesLogin,
  offSites,
  onePasswordLine,
  SERVICE_ACCOUNT_SETUP,
  siteApp,
  siteOff,
} from "@chitti/core/logins.logic";
import type { Bot, ConnectionsView, OnePasswordStatus } from "@chitti/core/protocol";
import { loginRuleFor } from "@chitti/core/rules.logic";
import { router } from "expo-router";
import { KeyRound, Plus } from "lucide-react-native";
import { type ReactNode, useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import { getClient, postPrivate, useApi, useChitti, useNow } from "../lib/store";
import { TYPE, useTheme } from "../lib/theme";
import { Avatar } from "../ui/Avatar";
import { Brand } from "../ui/Brand";
import { GlassSwitch } from "../ui/Glass";
import { Button, Divider, Panel, Section, T } from "../ui/kit";
import { Page } from "../ui/Page";
import { RulePicker } from "../ui/RulePicker";

type SignIns = {
  sessions: { site: string; bots: { botId: string; expiresAt: number | null }[] }[];
  passkeys: { site: string; rpId: string; credentialId: string }[];
};

const brandOf = (host: string) => host.split(".").at(-2) ?? host;

function Avatars({ bots }: { bots: Bot[] }) {
  return (
    <View style={{ flexDirection: "row" }}>
      {bots.slice(0, 3).map((b, j) => (
        <View key={b.id} style={{ marginLeft: j ? -6 : 0 }}>
          <Avatar bot={b} face="resting" size={22} dot={false} />
        </View>
      ))}
    </View>
  );
}

function Row({
  site,
  title,
  subtitle,
  right,
  expanded,
  onPress,
  children,
}: {
  site: string;
  title: string;
  subtitle: string;
  right?: ReactNode;
  expanded: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  const { c } = useTheme();
  return (
    <View>
      <Pressable
        onPress={onPress}
        android_ripple={{ color: c.select }}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          minHeight: 62,
          paddingHorizontal: 16,
          backgroundColor: expanded ? c.hover : "transparent",
        }}
      >
        <Brand name={brandOf(site)} />
        <View style={{ flex: 1 }}>
          <T v="label" style={{ fontSize: 15 }} lines={1}>
            {title}
          </T>
          <T v="meta" color={c.ink3} lines={1}>
            {subtitle}
          </T>
        </View>
        {right}
      </Pressable>
      {expanded ? (
        <View style={{ paddingHorizontal: 16, paddingBottom: 14, backgroundColor: c.hover, gap: 4 }}>{children}</View>
      ) : null}
    </View>
  );
}

function SiteSwitch({ site }: { site: string }) {
  const { state } = useChitti();
  const on = !siteOff(state, site);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48 }}>
      <T style={{ flex: 1, fontSize: 15 }}>Bots can sign in to {site}</T>
      <GlassSwitch
        on={on}
        label={`Bots can sign in to ${site}`}
        onChange={(next) => {
          getClient().send({ type: "rule.set", app: siteApp(site), group: "read", action: next ? "allow" : "never" });
        }}
      />
    </View>
  );
}

function ActionRow({ label, icon, action }: { label: string; icon?: ReactNode; action: ReactNode }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 52 }}>
      {icon}
      <T style={{ flex: 1, fontSize: 15 }} lines={1}>
        {label}
      </T>
      {action}
    </View>
  );
}

function SessionDetail({ session }: { session: SignIns["sessions"][number] }) {
  const { c } = useTheme();
  const { state } = useChitti();
  const now = useNow();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const signOut = async (botId: string) => {
    setBusy(botId);
    setError(null);
    const failed = await postPrivate(
      "/api/sign-ins/sign-out",
      { botId, site: session.site },
      "Couldn't sign out. Try again.",
    );
    setBusy(null);
    if (failed) setError(failed);
  };
  return (
    <>
      <T v="cap" color={c.ink3} style={{ paddingTop: 8 }}>
        Bots signed in
      </T>
      {session.bots.map(({ botId, expiresAt }) => {
        const bot = state.bots[botId]?.bot;
        const name = bot ? botName(bot) : botId;
        return (
          <ActionRow
            key={botId}
            label={`${name} · ${expiryLine(expiresAt, now)}`}
            icon={bot ? <Avatar bot={bot} face="resting" size={20} dot={false} /> : null}
            action={
              <Button
                title={busy === botId ? "Signing out…" : "Sign out"}
                disabled={busy !== null}
                onPress={() => signOut(botId)}
                accessibilityLabel={`Sign ${name} out of ${session.site}`}
                style={{ paddingHorizontal: 14 }}
              />
            }
          />
        );
      })}
      {error ? <T color={c.need}>{error}</T> : null}
      <T v="meta" color={c.ink3}>
        Sign out deletes that bot's cookies for {session.site} in its Chrome.
      </T>
      <SiteSwitch site={session.site} />
    </>
  );
}

function PasskeyDetail({ site, passkeys }: { site: string; passkeys: SignIns["passkeys"] }) {
  const { c } = useTheme();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const remove = async (rpId: string, credentialId: string) => {
    setBusy(credentialId);
    setError(null);
    const failed = await postPrivate(
      "/api/sign-ins/forget-passkey",
      { rpId, credentialId },
      "Couldn't remove the passkey. Try again.",
    );
    setBusy(null);
    if (failed) setError(failed);
  };
  return (
    <>
      <T v="cap" color={c.ink3} style={{ paddingTop: 8 }}>
        Chitti's passkeys
      </T>
      {passkeys.map((p) => (
        <ActionRow
          key={p.credentialId}
          label={`${p.rpId} · ${p.credentialId.slice(0, 8)}`}
          icon={<KeyRound size={16} color={c.ink2} />}
          action={
            <Button
              title={busy === p.credentialId ? "Removing…" : "Remove"}
              disabled={busy !== null}
              onPress={() => remove(p.rpId, p.credentialId)}
              accessibilityLabel={`Remove passkey ${p.credentialId.slice(0, 8)} for ${p.rpId}`}
              style={{ paddingHorizontal: 14 }}
            />
          }
        />
      ))}
      {error ? <T color={c.need}>{error}</T> : null}
      <T v="meta" color={c.ink3}>
        Remove deletes Chitti's copy. {site} still lists the passkey in its security settings; remove it there too.
      </T>
      <SiteSwitch site={site} />
    </>
  );
}

function OnePassword({
  status,
  expanded,
  onPress,
}: {
  status: OnePasswordStatus;
  expanded: boolean;
  onPress: () => void;
}) {
  const { c } = useTheme();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const connect = () => router.push("/connect-one-password");
  const disconnect = async () => {
    setBusy(true);
    setError(null);
    const failed = await postPrivate("/api/one-password/disconnect", {}, "Couldn't disconnect 1Password. Try again.");
    setBusy(false);
    if (failed) setError(failed);
    else setAsking(false);
  };
  return (
    <Row
      site="op"
      title="1Password"
      subtitle={onePasswordLine(status)}
      right={
        status.state === "connected" ? null : (
          <Button
            title={status.state === "off" ? "Connect" : "Reconnect"}
            onPress={connect}
            style={{ paddingHorizontal: 14 }}
          />
        )
      }
      expanded={expanded && status.state !== "off"}
      onPress={onPress}
    >
      {status.vaults.length ? (
        <T v="cap" color={c.ink3} style={{ paddingTop: 8 }}>
          Vaults bots can use
        </T>
      ) : null}
      {status.vaults.map((vault) => (
        <ActionRow
          key={vault.name}
          label={vault.name}
          action={
            <T v="meta" color={c.ink3}>
              {vault.logins === 1 ? "1 login" : `${vault.logins} logins`}
            </T>
          }
        />
      ))}
      <T v="meta" color={c.ink3}>
        {SERVICE_ACCOUNT_SETUP.change}
      </T>
      {asking ? (
        <>
          <T style={{ fontSize: 15, paddingTop: 8 }}>{SERVICE_ACCOUNT_SETUP.disconnect}</T>
          <View style={{ flexDirection: "row", gap: 8, paddingVertical: 8 }}>
            <Button title="Keep" disabled={busy} onPress={() => setAsking(false)} />
            <Button
              primary
              title={busy ? "Disconnecting…" : "Confirm disconnect"}
              disabled={busy}
              onPress={disconnect}
            />
          </View>
        </>
      ) : (
        <View style={{ flexDirection: "row", gap: 8, paddingVertical: 8 }}>
          <Button title="Change vaults" onPress={connect} />
          <Button title="Disconnect" onPress={() => setAsking(true)} />
        </View>
      )}
      {error ? <T color={c.need}>{error}</T> : null}
    </Row>
  );
}

export default function Passwords() {
  const { c } = useTheme();
  const { state } = useChitti();
  const now = useNow();
  const v = useApi<ConnectionsView>("/api/connections");
  const signIns = useApi<SignIns>("/api/sign-ins");
  const [open, setOpen] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const bots = Object.values(state.bots).map((s) => s.bot);
  const q = query.trim().toLowerCase();
  const siteMatches = (site: string) => !q || site.includes(q);
  const logins = (v?.logins ?? []).filter((l) => matchesLogin(l, query));
  const sessions = (signIns?.sessions ?? []).filter((s) => siteMatches(s.site));
  const passkeySites = [...new Set((signIns?.passkeys ?? []).map((p) => p.site))].filter(siteMatches);
  const off = offSites(state).filter(siteMatches);
  const saveTo = v?.onePassword.vaults[0]?.name;
  const toggle = (key: string) => setOpen(open === key ? null : key);
  const empty = (text: string) => (
    <T v="meta" color={c.ink3} style={{ padding: 16 }}>
      {text}
    </T>
  );
  return (
    <Page title="Passwords" lead="Bots sign in with your saved logins. They never see a password.">
      {v ? (
        <Panel>
          <OnePassword
            status={v.onePassword}
            expanded={open === "1password"}
            onPress={() => (v.onePassword.state === "off" ? router.push("/connect-one-password") : toggle("1password"))}
          />
        </Panel>
      ) : null}
      <TextInput
        value={query}
        onChangeText={setQuery}
        placeholder="Search sites, logins and accounts"
        placeholderTextColor={c.ink3}
        accessibilityLabel="Search passwords"
        autoCapitalize="none"
        autoCorrect={false}
        style={[
          TYPE.body,
          { minHeight: 48, borderRadius: 24, paddingHorizontal: 16, backgroundColor: c.bubble, color: c.ink },
        ]}
      />
      <Section title="Signed in" aside="From each bot's Chrome">
        <Panel>
          {sessions.map((session, i) => {
            const signedIn = session.bots.map((b) => state.bots[b.botId]?.bot).filter((b) => b !== undefined);
            const names = signedIn.map(botName).join(", ");
            const left = session.bots.length === 1 ? ` · ${expiryLine(session.bots[0]!.expiresAt, now)}` : "";
            return (
              <View key={session.site}>
                {i ? <Divider /> : null}
                <Row
                  site={session.site}
                  title={session.site}
                  subtitle={`${siteOff(state, session.site) ? "Off · " : ""}${names}${left}`}
                  right={<Avatars bots={signedIn} />}
                  expanded={open === `session:${session.site}`}
                  onPress={() => toggle(`session:${session.site}`)}
                >
                  <SessionDetail session={session} />
                </Row>
              </View>
            );
          })}
          {signIns && !sessions.length
            ? empty(q ? `No signed-in sites match "${query.trim()}".` : "No bot is signed in anywhere yet.")
            : null}
        </Panel>
      </Section>
      <Section title="Chitti's passkeys" aside="Made when a bot signed in">
        <Panel>
          {passkeySites.map((site, i) => {
            const keys = (signIns?.passkeys ?? []).filter((p) => p.site === site);
            const count = keys.length === 1 ? "1 passkey" : `${keys.length} passkeys`;
            return (
              <View key={site}>
                {i ? <Divider /> : null}
                <Row
                  site={site}
                  title={site}
                  subtitle={`${siteOff(state, site) ? "Off · " : ""}${count}`}
                  right={<KeyRound size={15} color={c.ink2} />}
                  expanded={open === `passkey:${site}`}
                  onPress={() => toggle(`passkey:${site}`)}
                >
                  <PasskeyDetail site={site} passkeys={keys} />
                </Row>
              </View>
            );
          })}
          {signIns && !passkeySites.length
            ? empty(
                q
                  ? `No passkeys match "${query.trim()}".`
                  : "None yet. When a site offers to make a passkey while a bot signs in, Chitti keeps it here.",
              )
            : null}
        </Panel>
      </Section>
      {off.length ? (
        <Section title="Turned off" aside="No bot signs in here">
          <Panel>
            {off.map((site, i) => (
              <View key={site}>
                {i ? <Divider /> : null}
                <View
                  style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 62, paddingHorizontal: 16 }}
                >
                  <Brand name={brandOf(site)} />
                  <View style={{ flex: 1 }}>
                    <T v="label" style={{ fontSize: 15 }} lines={1}>
                      {site}
                    </T>
                    <T v="meta" color={c.ink3}>
                      Chitti refuses to sign any bot in here
                    </T>
                  </View>
                  <Button
                    title="Turn on"
                    accessibilityLabel={`Turn sign-in back on for ${site}`}
                    onPress={() =>
                      getClient().send({ type: "rule.set", app: siteApp(site), group: "read", action: "allow" })
                    }
                    style={{ paddingHorizontal: 14 }}
                  />
                </View>
              </View>
            ))}
          </Panel>
        </Section>
      ) : null}
      <Section title="Logins" aside="From 1Password">
        <Panel>
          {logins.map((l, i) => {
            const allowed = botsAllowedLogin(state, l.id);
            const access = siteOff(state, l.site) ? "Off: no bot signs in here" : loginAccessLine(allowed);
            return (
              <View key={l.id}>
                {i ? <Divider /> : null}
                <Row
                  site={l.host}
                  title={l.host}
                  subtitle={`${l.account ? `${l.account} · ` : ""}${access}`}
                  right={
                    <>
                      <Avatars bots={allowed} />
                      {l.method === "passkey" ? <KeyRound size={15} color={c.ink2} /> : null}
                    </>
                  }
                  expanded={open === `login:${l.id}`}
                  onPress={() => toggle(`login:${l.id}`)}
                >
                  <T v="cap" color={c.ink3} style={{ paddingTop: 8 }}>
                    Bots that can sign in with it
                  </T>
                  {bots.map((b) => (
                    <RulePicker
                      key={b.id}
                      label={botName(b)}
                      icon={<Avatar bot={b} face="resting" size={20} dot={false} />}
                      where={l.host}
                      current={loginRuleFor(state, b.id, l.id)}
                      pick={(a) =>
                        getClient().send({
                          type: "rule.set",
                          app: `login:${l.id}`,
                          group: "read",
                          botId: b.id,
                          action: a,
                        })
                      }
                    />
                  ))}
                  <T v="meta" color={c.ink3}>
                    {bots.length ? "Ask shows you a card the first time: No, Once or Always." : "No bots yet."}
                  </T>
                  <T v="meta" color={c.ink3}>
                    In your {l.vault} vault.
                  </T>
                  <SiteSwitch site={l.site} />
                </Row>
              </View>
            );
          })}
          {v && !v.logins.length
            ? empty(
                saveTo
                  ? "No logins in these vaults yet. Add one here or in 1Password."
                  : "Connect 1Password to use your logins.",
              )
            : null}
          {v?.logins.length && !logins.length ? empty(`No logins match "${query.trim()}".`) : null}
          {saveTo ? (
            <>
              {v?.logins.length ? <Divider /> : null}
              <Pressable
                onPress={() => router.push({ pathname: "/add-login", params: { vault: saveTo } })}
                android_ripple={{ color: c.select }}
                accessibilityRole="button"
                style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 62, paddingHorizontal: 16 }}
              >
                <View
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 9,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: c.sunken,
                  }}
                >
                  <Plus size={18} color={c.ink2} />
                </View>
                <View style={{ flex: 1 }}>
                  <T v="label" style={{ fontSize: 15 }}>
                    Add a login
                  </T>
                  <T v="meta" color={c.ink3}>
                    Saved to your {saveTo} vault in 1Password
                  </T>
                </View>
              </Pressable>
            </>
          ) : null}
        </Panel>
      </Section>
    </Page>
  );
}

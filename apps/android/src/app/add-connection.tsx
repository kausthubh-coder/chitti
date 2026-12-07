import { addGroups, looksLikeServerUrl } from "@chitti/core/connections.logic";
import type { ConnectionApp, ConnectResult, ServerProbe, SignInKind } from "@chitti/core/protocol";
import { router } from "expo-router";
import { ArrowLeft, Check, ChevronRight, Eye, EyeOff, Globe, KeyRound, Search, X } from "lucide-react-native";
import { type ReactNode, useEffect, useState } from "react";
import { AppState, Linking, Pressable, TextInput, View } from "react-native";
import { BotChips, HealthDot } from "../features/connections/AccountBits";
import {
  addAccount,
  addServerWith,
  openSignIn,
  probeServer,
  useConnectionsView,
} from "../features/connections/connectionsApi";
import { Sheet } from "../features/sheet/Sheet";
import { refreshApi, useChitti } from "../lib/store";
import { TYPE, useTheme } from "../lib/theme";
import { Brand } from "../ui/Brand";
import { Button, Divider, Panel, Section, T } from "../ui/kit";

type Target = { kind: "app"; app: ConnectionApp } | { kind: "server"; url: string; probe: ServerProbe };
type Step =
  | { name: "pick" }
  | { name: "form"; target: Target; auth: SignInKind }
  | { name: "waiting"; target: Target; account: string }
  | { name: "done"; key: string; account: string };

const ACCOUNT_NAME = /^[a-z][a-z0-9-]{0,23}$/;
const targetName = (t: Target) => (t.kind === "app" ? t.app.name : t.probe.name);
const targetKey = (t: Target) => (t.kind === "app" ? t.app.key : t.probe.key);

function Row({ icon, title, sub, onPress }: { icon: ReactNode; title: string; sub: string; onPress: () => void }) {
  const { c } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      android_ripple={{ color: c.select }}
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${sub}`}
      style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 60, paddingHorizontal: 14 }}
    >
      {icon}
      <View style={{ flex: 1 }}>
        <T v="label" style={{ fontSize: 15 }}>
          {title}
        </T>
        <T v="meta" color={c.ink3} lines={1}>
          {sub}
        </T>
      </View>
      <ChevronRight size={18} color={c.ink3} />
    </Pressable>
  );
}

function GlobeTile() {
  const { c } = useTheme();
  return (
    <View
      style={{
        width: 32,
        height: 32,
        borderRadius: 9,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: c.bubble,
      }}
    >
      <Globe size={18} color={c.ink2} />
    </View>
  );
}

function PickStep({ apps, onPick }: { apps: ConnectionApp[]; onPick: (target: Target, auth: SignInKind) => void }) {
  const { c } = useTheme();
  const [query, setQuery] = useState("");
  const [probing, setProbing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const q = query.trim().toLowerCase();
  const isUrl = looksLikeServerUrl(query);
  const groups = addGroups(apps.filter((app) => !q || isUrl || app.name.toLowerCase().includes(q)));
  const list = [...groups.popular, ...groups.yours, ...groups.more];
  const probe = async () => {
    setProbing(true);
    setError(null);
    const result = await probeServer(query.trim());
    setProbing(false);
    if ("error" in result) return setError(result.error);
    const known = result.known ? apps.find((a) => a.key === result.key) : undefined;
    onPick(
      known ? { kind: "app", app: known } : { kind: "server", url: query.trim(), probe: result },
      known?.signIn ?? result.signIn,
    );
  };
  return (
    <>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          minHeight: 48,
          borderRadius: 14,
          backgroundColor: c.bubble,
          paddingHorizontal: 14,
        }}
      >
        <Search size={18} color={c.ink3} />
        <TextInput
          value={query}
          onChangeText={(text) => {
            setQuery(text);
            setError(null);
          }}
          placeholder="Search apps or paste a server address"
          placeholderTextColor={c.ink3}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          accessibilityLabel="Search apps or paste an MCP server address"
          style={[TYPE.body, { flex: 1, color: c.ink, minHeight: 48 }]}
        />
      </View>
      {isUrl ? (
        <Panel>
          <Row
            icon={<GlobeTile />}
            title={
              query
                .trim()
                .replace(/^https:\/\//, "")
                .split("/")[0] ?? query
            }
            sub={probing ? "Looking at the server…" : "Connect this MCP server"}
            onPress={probe}
          />
        </Panel>
      ) : null}
      {error ? <T color={c.need}>{error}</T> : null}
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
              <Section key={label} title={label}>
                <Panel>
                  {group.map((app, i) => (
                    <View key={app.key}>
                      {i ? <Divider /> : null}
                      <Row
                        icon={<Brand name={app.key} />}
                        title={app.name}
                        sub={
                          app.accounts.length
                            ? `${app.accounts.length} ${app.accounts.length === 1 ? "account" : "accounts"} · add another`
                            : app.signIn === "token"
                              ? "Paste an API token"
                              : "Sign in"
                        }
                        onPress={() => onPick({ kind: "app", app }, app.signIn)}
                      />
                    </View>
                  ))}
                </Panel>
              </Section>
            ) : null,
          )}
      {!list.length && !isUrl ? (
        <T v="meta" color={c.ink3}>
          No app called “{query.trim()}”. Paste its MCP server address instead.
        </T>
      ) : null}
    </>
  );
}

function FormStep({
  target,
  auth,
  setAuth,
  taken,
  onStarted,
  onConnected,
}: {
  target: Target;
  auth: SignInKind;
  setAuth: (auth: SignInKind) => void;
  taken: string[];
  onStarted: (account: string) => void;
  onConnected: (account: string) => void;
}) {
  const { c } = useTheme();
  const name = targetName(target);
  const [account, setAccount] = useState(taken.length ? "" : "main");
  const [token, setToken] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => s !== "active" && setToken(""));
    return () => sub.remove();
  }, []);
  const alias = account.trim().toLowerCase();
  const aliasProblem = !alias
    ? null
    : !ACCOUNT_NAME.test(alias)
      ? "Use lowercase letters, numbers and dashes, starting with a letter."
      : taken.includes(alias)
        ? `${name} already has an account called ${alias}.`
        : null;
  const app = target.kind === "app" ? target.app : null;
  const submit = async () => {
    setBusy(true);
    setError(null);
    const secret = auth === "token" ? token.trim() : undefined;
    setToken("");
    const start: Promise<ConnectResult> =
      target.kind === "app"
        ? addAccount(target.app.key, alias, secret)
        : addServerWith(target.url, auth, alias, secret);
    const result = await openSignIn(start);
    setBusy(false);
    if (result.connected) onConnected(alias);
    else if (result.url) onStarted(alias);
    else setError(result.error ?? "That didn't work. Try again.");
  };
  const field = [
    TYPE.body,
    { minHeight: 48, borderRadius: 14, backgroundColor: c.bubble, paddingHorizontal: 16, color: c.ink },
  ];
  return (
    <>
      <View style={{ gap: 6 }}>
        <T v="cap" color={c.ink3}>
          Account name
        </T>
        <TextInput
          style={field}
          value={account}
          onChangeText={setAccount}
          placeholder="work, personal, school"
          placeholderTextColor={c.ink3}
          autoCapitalize="none"
          autoCorrect={false}
          maxLength={24}
          accessibilityLabel="Account name"
        />
        <T v="meta" color={aliasProblem ? c.need : c.ink3}>
          {aliasProblem ?? `Bots see it as ${targetKey(target)}/${alias || "name"}.`}
        </T>
      </View>
      {auth === "token" ? (
        <View style={{ gap: 6 }}>
          <T v="cap" color={c.ink3}>
            {target.kind === "app" ? `${name} API token` : "Token"}
          </T>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <TextInput
              style={[...field, { flex: 1 }]}
              value={token}
              onChangeText={setToken}
              placeholder="Paste it here"
              placeholderTextColor={c.ink3}
              secureTextEntry={!show}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="off"
              maxLength={4096}
              accessibilityLabel={`${name} token`}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={show ? "Hide token" : "Show token"}
              onPress={() => setShow(!show)}
              style={{ width: 48, minHeight: 48, borderRadius: 14, alignItems: "center", justifyContent: "center" }}
            >
              {show ? <EyeOff size={20} color={c.ink2} /> : <Eye size={20} color={c.ink2} />}
            </Pressable>
          </View>
          <T v="meta" color={c.ink3}>
            {app?.tokenHint ?? "Chitti sends it to the server as a bearer token."}
          </T>
          {app?.tokenPage ? (
            <Pressable
              accessibilityRole="link"
              onPress={() => app.tokenPage && Linking.openURL(app.tokenPage)}
              style={{ minHeight: 44, justifyContent: "center" }}
            >
              <T v="label" style={{ textDecorationLine: "underline" }}>
                Make one on {name}
              </T>
            </Pressable>
          ) : null}
        </View>
      ) : (
        <T v="meta" color={c.ink2}>
          {name}'s own sign-in opens in the browser. Pick what bots may reach there, then come back here.
        </T>
      )}
      {error ? <T color={c.need}>{error}</T> : null}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <KeyRound size={16} color={c.ink3} />
        <T v="meta" color={c.ink3} style={{ flex: 1 }}>
          Kept on the Mac. Bots never see it.
        </T>
        <Button
          primary
          title={busy ? (auth === "token" ? "Checking…" : "Opening…") : auth === "token" ? "Connect" : "Sign in"}
          disabled={busy || !alias || Boolean(aliasProblem) || (auth === "token" && !token.trim())}
          onPress={submit}
        />
      </View>
      {target.kind === "server" ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => setAuth(auth === "token" ? "oauth" : "token")}
          style={{ minHeight: 44, justifyContent: "center" }}
        >
          <T v="meta" color={c.ink2} style={{ textDecorationLine: "underline" }}>
            {auth === "token" ? "Sign in instead" : "Use a token instead"}
          </T>
        </Pressable>
      ) : null}
    </>
  );
}

export default function AddConnection() {
  const { c } = useTheme();
  const { state } = useChitti();
  const v = useConnectionsView();
  const apps = v?.apps ?? [];
  const bots = Object.values(state.bots).map((s) => s.bot);
  const [step, setStep] = useState<Step>({ name: "pick" });
  useEffect(() => {
    if (step.name !== "waiting") return;
    const sub = AppState.addEventListener("change", (s) => s === "active" && refreshApi());
    const t = setInterval(refreshApi, 4_000);
    return () => {
      sub.remove();
      clearInterval(t);
    };
  }, [step.name]);
  useEffect(() => {
    if (step.name !== "waiting") return;
    const key = targetKey(step.target);
    const found = apps.find((a) => a.key === key)?.accounts.find((a) => a.name === step.account);
    if (found?.health === "working") setStep({ name: "done", key, account: step.account });
  }, [apps, step]);
  const doneApp = step.name === "done" ? apps.find((a) => a.key === step.key) : undefined;
  const doneAccount = step.name === "done" ? doneApp?.accounts.find((a) => a.name === step.account) : undefined;
  const title =
    step.name === "pick"
      ? "Add a connection"
      : step.name === "done"
        ? "Connected"
        : `Connect ${targetName(step.target)}`;
  return (
    <Sheet footer={step.name === "done" ? <Button primary title="Done" onPress={() => router.back()} /> : undefined}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        {step.name === "form" || step.name === "waiting" ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back"
            onPress={() => setStep({ name: "pick" })}
            style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center", marginLeft: -10 }}
          >
            <ArrowLeft size={22} color={c.ink2} />
          </Pressable>
        ) : null}
        {step.name === "form" || step.name === "waiting" ? (
          step.target.kind === "app" ? (
            <Brand name={step.target.app.key} />
          ) : (
            <GlobeTile />
          )
        ) : null}
        <T v="title" style={{ flex: 1 }} lines={1}>
          {title}
        </T>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close"
          hitSlop={8}
          onPress={() => router.back()}
          style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}
        >
          <X size={22} color={c.ink3} />
        </Pressable>
      </View>
      {step.name === "pick" ? (
        <PickStep apps={apps} onPick={(target, auth) => setStep({ name: "form", target, auth })} />
      ) : step.name === "form" ? (
        <FormStep
          target={step.target}
          auth={step.auth}
          setAuth={(auth) => setStep({ ...step, auth })}
          taken={apps.find((a) => a.key === targetKey(step.target))?.accounts.map((a) => a.name) ?? []}
          onStarted={(account) => setStep({ name: "waiting", target: step.target, account })}
          onConnected={(account) => {
            refreshApi();
            setStep({ name: "done", key: targetKey(step.target), account });
          }}
        />
      ) : step.name === "waiting" ? (
        <View style={{ gap: 6, paddingVertical: 8 }}>
          <T v="label">Finish signing in to {targetName(step.target)} in the browser.</T>
          <T v="meta" color={c.ink3}>
            This updates by itself when you come back.
          </T>
        </View>
      ) : doneApp ? (
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            <View
              style={{
                width: 44,
                height: 44,
                borderRadius: 13,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: `${c.ok}24`,
              }}
            >
              <Check size={22} color={c.ok} />
            </View>
            <View style={{ flex: 1 }}>
              <T v="label">
                {doneApp.name}
                {step.name === "done" && step.account !== "main" ? ` · ${step.account}` : ""} is connected
              </T>
              <T v="meta" color={c.ink3}>
                {doneAccount?.identity ? `${doneAccount.identity} · ` : ""}
                {doneApp.tools} tools
              </T>
            </View>
            {doneAccount ? <HealthDot health={doneAccount.health} /> : null}
          </View>
          <T v="cap" color={c.ink3} style={{ paddingTop: 8 }}>
            Which bots can use it?
          </T>
          {step.name === "done" ? <BotChips bots={bots} app={doneApp} name={step.account} /> : null}
          <T v="meta" color={c.ink3}>
            Sending, posting, paying and submitting always ask you first.
          </T>
        </View>
      ) : (
        <T v="meta" color={c.ink3}>
          Loading the new account…
        </T>
      )}
    </Sheet>
  );
}

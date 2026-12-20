import { addGroups } from "@chitti/core/connections.logic";
import type { ConnectionApp } from "@chitti/core/protocol";
import { router } from "expo-router";
import { ArrowLeft, Check, ChevronRight, KeyRound, Search, X } from "lucide-react-native";
import { type ReactNode, useEffect, useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import { BotChips, HealthDot } from "../features/connections/AccountBits";
import { addAccount, openSignIn, useConnectionsView } from "../features/connections/connectionsApi";
import { Sheet } from "../features/sheet/Sheet";
import { useChitti } from "../lib/store";
import { TYPE, useTheme } from "../lib/theme";
import { Brand } from "../ui/Brand";
import { Button, Divider, Panel, Section, T } from "../ui/kit";

type Step =
  | { name: "pick" }
  | { name: "form"; target: ConnectionApp }
  | { name: "waiting"; target: ConnectionApp; account: string }
  | { name: "done"; key: string; account: string };

const ACCOUNT_NAME = /^[a-z][a-z0-9-]{0,23}$/;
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

function PickStep({ apps, onPick }: { apps: ConnectionApp[]; onPick: (target: ConnectionApp) => void }) {
  const { c } = useTheme();
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const groups = addGroups(apps.filter((app) => !q || app.name.toLowerCase().includes(q)));
  const list = [...groups.popular, ...groups.yours, ...groups.more];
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
          onChangeText={setQuery}
          placeholder="Search apps"
          placeholderTextColor={c.ink3}
          autoCapitalize="none"
          autoCorrect={false}
          accessibilityLabel="Search apps"
          style={[TYPE.body, { flex: 1, color: c.ink, minHeight: 48 }]}
        />
      </View>
      {(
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
                        : "Sign in"
                    }
                    onPress={() => onPick(app)}
                  />
                </View>
              ))}
            </Panel>
          </Section>
        ) : null,
      )}
      {!list.length ? (
        <T v="meta" color={c.ink3}>
          No app called “{query.trim()}”.
        </T>
      ) : null}
    </>
  );
}

function FormStep({
  target,
  taken,
  onStarted,
}: {
  target: ConnectionApp;
  taken: string[];
  onStarted: (account: string) => void;
}) {
  const { c } = useTheme();
  const name = target.name;
  const [account, setAccount] = useState(taken.length ? "" : "main");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alias = account.trim().toLowerCase();
  const aliasProblem = !alias
    ? null
    : !ACCOUNT_NAME.test(alias)
      ? "Use lowercase letters, numbers and dashes, starting with a letter."
      : taken.includes(alias)
        ? `${name} already has an account called ${alias}.`
        : null;
  const submit = async () => {
    setBusy(true);
    setError(null);
    const result = await openSignIn(addAccount(target.key, alias));
    setBusy(false);
    if (result.url) onStarted(alias);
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
          {aliasProblem ?? `Bots see it as ${target.key}/${alias || "name"}.`}
        </T>
      </View>
      <T v="meta" color={c.ink2}>
        Finish connecting {name} on Composio's page, then come back here.
      </T>
      {error ? <T color={c.need}>{error}</T> : null}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <KeyRound size={16} color={c.ink3} />
        <T v="meta" color={c.ink3} style={{ flex: 1 }}>
          Composio stores the sign-in.
        </T>
        <Button
          primary
          title={busy ? "Opening…" : "Sign in"}
          disabled={busy || !alias || Boolean(aliasProblem)}
          onPress={submit}
        />
      </View>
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
    const key = step.target.key;
    const found = apps.find((a) => a.key === key)?.accounts.find((a) => a.name === step.account);
    if (found?.health === "working") setStep({ name: "done", key, account: step.account });
  }, [apps, step]);
  const doneApp = step.name === "done" ? apps.find((a) => a.key === step.key) : undefined;
  const doneAccount = step.name === "done" ? doneApp?.accounts.find((a) => a.name === step.account) : undefined;
  const title =
    step.name === "pick" ? "Add a connection" : step.name === "done" ? "Connected" : `Connect ${step.target.name}`;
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
        {step.name === "form" || step.name === "waiting" ? <Brand name={step.target.key} /> : null}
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
        <PickStep apps={apps} onPick={(target) => setStep({ name: "form", target })} />
      ) : step.name === "form" ? (
        <FormStep
          target={step.target}
          taken={apps.find((a) => a.key === step.target.key)?.accounts.map((a) => a.name) ?? []}
          onStarted={(account) => setStep({ name: "waiting", target: step.target, account })}
        />
      ) : step.name === "waiting" ? (
        <View style={{ gap: 6, paddingVertical: 8 }}>
          <T v="label">Finish signing in to {step.target.name} in the browser.</T>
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
              {doneAccount?.identity ? (
                <T v="meta" color={c.ink3}>
                  {doneAccount.identity}
                </T>
              ) : null}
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

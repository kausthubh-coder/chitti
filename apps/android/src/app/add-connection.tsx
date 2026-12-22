import type { AppSearch } from "@chitti/core/protocol";
import { router } from "expo-router";
import { ArrowLeft, Check, ChevronRight, Search, X } from "lucide-react-native";
import { type ReactNode, useEffect, useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import { BotChips, HealthDot } from "../features/connections/AccountBits";
import { addAccount, openSignIn, useConnectionsView } from "../features/connections/connectionsApi";
import { Sheet } from "../features/sheet/Sheet";
import { useApi, useChitti } from "../lib/store";
import { TYPE, useTheme } from "../lib/theme";
import { Brand } from "../ui/Brand";
import { Button, Divider, Panel, T } from "../ui/kit";

type FoundApp = AppSearch["apps"][number];
type Step =
  | { name: "pick" }
  | { name: "waiting"; target: FoundApp; account: string }
  | { name: "done"; key: string; account: string };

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

function PickStep({ onPick, problem }: { onPick: (target: FoundApp) => void; problem: string | null }) {
  const { c } = useTheme();
  const [query, setQuery] = useState("");
  const found = useApi<AppSearch>(`/api/connections/apps?q=${encodeURIComponent(query.trim())}`);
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
      {(problem ?? found?.problem) ? <T color={c.need}>{problem ?? found?.problem}</T> : null}
      {found?.apps.length ? (
        <Panel>
          {found.apps.map((app, i) => (
            <View key={app.key}>
              {i ? <Divider /> : null}
              <Row
                icon={<Brand name={app.key} />}
                title={app.name}
                sub={app.connected ? "Add another account" : (app.about ?? "Sign in")}
                onPress={() => onPick(app)}
              />
            </View>
          ))}
        </Panel>
      ) : found && !found.problem ? (
        <T v="meta" color={c.ink3}>
          No app called “{query.trim()}”.
        </T>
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
  const [problem, setProblem] = useState<string | null>(null);
  const pick = async (target: FoundApp) => {
    setProblem(null);
    const result = await openSignIn(addAccount(target.key));
    if (result.url && result.account) setStep({ name: "waiting", target, account: result.account });
    else setProblem(result.error ?? "That didn't work. Try again.");
  };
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
        {step.name === "waiting" ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back"
            onPress={() => setStep({ name: "pick" })}
            style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center", marginLeft: -10 }}
          >
            <ArrowLeft size={22} color={c.ink2} />
          </Pressable>
        ) : null}
        {step.name === "waiting" ? <Brand name={step.target.key} /> : null}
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
        <PickStep onPick={pick} problem={problem} />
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

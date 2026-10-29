import { canUse, toggleAccount } from "@chitti/core/access.logic";
import { botName } from "@chitti/core/bots.logic";
import {
  botMayUsePlugin,
  PLUGINS,
  pluginApp,
  pluginOn,
  pluginRuleFor,
  pluginRuleGroups,
  togglePluginApp,
} from "@chitti/core/plugins.logic";
import type { RuleAction, ToolGroup } from "@chitti/core/protocol";
import { GROUP_LABELS, ruleFor } from "@chitti/core/rules.logic";
import { ArrowLeftRight, ChevronDown, Code2, Plus } from "lucide-react-native";
import { useState } from "react";
import { Linking, Pressable, TextInput, View } from "react-native";
import { feel } from "../lib/haptics";
import { getClient, getServer, useApi, useChitti } from "../lib/store";
import { useTheme } from "../lib/theme";
import { Avatar } from "../ui/Avatar";
import { Brand } from "../ui/Brand";
import { Button, Divider, Panel, Section, T } from "../ui/kit";
import { Page } from "../ui/Page";

type AccountStatus = { name: string; identity: string | null; state: "connected" | "expired" };
type AppStatus = {
  key: string;
  name: string;
  integration: string | null;
  accounts: AccountStatus[];
  tools: number;
  state: "connected" | "expired" | "not-connected";
  featured: boolean;
  signIn: "oauth" | "token";
  tokenPage: string | null;
};
type ViewData = {
  consoleUrl: string | null;
  apps: AppStatus[];
  kriyan: { connected: boolean } | null;
  logins: { host: string; method: "passkey" | "password" }[];
  vault: { name: string; items: number };
};

const GROUPS: ToolGroup[] = ["read", "write", "send", "delete"];

type Bot = ReturnType<typeof useChitti>["state"]["bots"][string]["bot"];

function AccountRow({ bots, app, account }: { bots: Bot[]; app: AppStatus; account: AccountStatus }) {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  const names = app.accounts.map((a) => a.name);
  const withAccess = bots.filter((b) => canUse(b.apps, app.key, account.name));
  return (
    <View style={{ paddingHorizontal: 14, paddingVertical: 12, gap: 10 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <View style={{ flex: 1 }}>
          <T v="label">{account.name}</T>
          <T v="meta" color={account.state === "expired" ? c.need : c.ink3} lines={1}>
            {account.identity ?? "Connected"}
            {account.state === "expired" ? " · sign in again" : ""}
          </T>
        </View>
        <View style={{ flexDirection: "row" }}>
          {withAccess.slice(0, 3).map((b, j) => (
            <View key={b.id} style={{ marginLeft: j ? -6 : 0 }}>
              <Avatar bot={b} status="done" size={22} dot={false} />
            </View>
          ))}
        </View>
        {bots.length ? (
          <Pressable
            onPress={() => setOpen(!open)}
            accessibilityRole="button"
            accessibilityState={{ expanded: open }}
            accessibilityLabel={`Bots that can use ${app.name} ${account.name}`}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 4,
              minHeight: 44,
              paddingHorizontal: 12,
              borderRadius: 22,
              backgroundColor: c.bubble,
            }}
          >
            <T v="cap" color={c.ink2}>
              {withAccess.length ? `${withAccess.length} ${withAccess.length === 1 ? "bot" : "bots"}` : "No bots"}
            </T>
            <ChevronDown size={14} color={c.ink3} />
          </Pressable>
        ) : null}
      </View>
      {open ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {bots.map((b) => {
            const on = canUse(b.apps, app.key, account.name);
            return (
              <Pressable
                key={b.id}
                onPress={() => {
                  feel.toggle();
                  getClient().send({
                    type: "bot.update",
                    botId: b.id,
                    patch: { apps: toggleAccount(b.apps, app.key, account.name, names) },
                  });
                }}
                accessibilityRole="switch"
                accessibilityState={{ checked: on }}
                accessibilityLabel={`${b.id} may use ${app.name} ${account.name}`}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  height: 36,
                  paddingHorizontal: 12,
                  borderRadius: 18,
                  backgroundColor: on ? c.ink : c.bubble,
                }}
              >
                <Avatar bot={b} status="done" size={18} dot={false} />
                <T v="cap" color={on ? c.bg : c.ink2}>
                  {botName(b)}
                </T>
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

type ConnectResult = { url?: string; connected?: true; error?: string };

async function connectVia(path: string, body: unknown, name: string): Promise<string> {
  const res: ConnectResult = await fetch(`${getServer()}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
    .then((r) => r.json() as Promise<ConnectResult>)
    .catch(() => ({ error: "Couldn't reach the Mac." }));
  if (res.url) {
    Linking.openURL(res.url);
    return `Finish signing in to ${name} in the browser.`;
  }
  if (res.connected) return `${name} is connected.`;
  return res.error ?? "That didn't work. Try again.";
}

function Field(props: {
  value: string;
  onChangeText: (v: string) => void;
  placeholder: string;
  label: string;
  secret?: boolean;
}) {
  const { c } = useTheme();
  return (
    <TextInput
      value={props.value}
      onChangeText={props.onChangeText}
      placeholder={props.placeholder}
      placeholderTextColor={c.ink2}
      autoCapitalize="none"
      autoCorrect={false}
      secureTextEntry={props.secret}
      accessibilityLabel={props.label}
      style={{
        flex: 1,
        minHeight: 44,
        borderRadius: 22,
        paddingHorizontal: 16,
        backgroundColor: c.bubble,
        color: c.ink,
      }}
    />
  );
}

function AddAccount({ app }: { app: AppStatus }) {
  const { c } = useTheme();
  const token = app.signIn === "token";
  const [name, setName] = useState(app.accounts.length ? "" : "main");
  const [secret, setSecret] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const submit = async () => {
    setNote(null);
    const account = name.trim().toLowerCase();
    setNote(
      await connectVia(
        "/api/connections/accounts",
        token ? { app: app.key, name: account, token: secret.trim() } : { app: app.key, name: account },
        app.name,
      ),
    );
    setSecret("");
  };
  return (
    <View style={{ gap: 8, paddingTop: 12 }}>
      <T v="label">{app.accounts.length ? "Add account" : `Connect ${app.name}`}</T>
      <Field
        value={name}
        onChangeText={setName}
        placeholder="Name it, like school"
        label={`Name for the new ${app.name} account`}
      />
      <View style={{ flexDirection: "row", gap: 8 }}>
        {token ? (
          <Field
            value={secret}
            onChangeText={setSecret}
            placeholder={`Paste a ${app.name} token`}
            label={`${app.name} token`}
            secret
          />
        ) : null}
        <Button
          title={token ? "Connect" : "Sign in"}
          onPress={submit}
          disabled={!name.trim() || (token && !secret.trim())}
          style={{ minHeight: 44, flexGrow: token ? 0 : 1 }}
        />
      </View>
      {token && app.tokenPage ? (
        <Pressable onPress={() => app.tokenPage && Linking.openURL(app.tokenPage)} accessibilityRole="link">
          <T v="meta" color={c.ink2}>
            Make a token on {app.name}, give it access to the repos the bots should use, and paste it here.
          </T>
        </Pressable>
      ) : null}
      {note ? (
        <T v="meta" color={c.ink3}>
          {note}
        </T>
      ) : null}
    </View>
  );
}

function ConnectMore({ more, consoleUrl }: { more: AppStatus[]; consoleUrl: string | null }) {
  const { c } = useTheme();
  const [url, setUrl] = useState("");
  const [note, setNote] = useState<string | null>(null);
  return (
    <View style={{ paddingHorizontal: 16, paddingBottom: 14, backgroundColor: c.hover, gap: 10 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {more.map((app) => (
          <Pressable
            key={app.key}
            onPress={async () =>
              setNote(await connectVia("/api/connections/accounts", { app: app.key, name: "main" }, app.name))
            }
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              minHeight: 40,
              paddingHorizontal: 12,
              borderRadius: 20,
              backgroundColor: c.bubble,
            }}
          >
            <Brand name={app.key} size={22} />
            <T v="meta">{app.name}</T>
          </Pressable>
        ))}
      </View>
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Field value={url} onChangeText={setUrl} placeholder="Paste an MCP server URL" label="MCP server address" />
        <Button
          title="Sign in"
          onPress={async () => setNote(await connectVia("/api/connections/servers", { url: url.trim() }, "the server"))}
          disabled={!url.trim()}
          style={{ minHeight: 44 }}
        />
      </View>
      {note ? (
        <T v="meta" color={c.ink3}>
          {note}
        </T>
      ) : null}
      {consoleUrl ? (
        <Pressable onPress={() => Linking.openURL(consoleUrl)} accessibilityRole="link">
          <T v="meta" color={c.ink2}>
            A Google or Microsoft app, an API key or an OpenAPI spec? Add it in Executor.
          </T>
        </Pressable>
      ) : null}
    </View>
  );
}

const ACTIONS: [RuleAction, string][] = [
  ["allow", "Allow"],
  ["ask", "Ask"],
  ["never", "Never"],
];

function RulePicker({
  label,
  where,
  current,
  pick,
}: {
  label: string;
  where: string;
  current: RuleAction;
  pick: (a: RuleAction) => void;
}) {
  const { c } = useTheme();
  return (
    <View style={{ gap: 8, paddingVertical: 8 }}>
      <T style={{ fontSize: 15 }}>{label}</T>
      <View
        style={{
          flexDirection: "row",
          gap: 2,
          padding: 2,
          borderRadius: 10,
          backgroundColor: c.sunken,
          borderWidth: 1,
          borderColor: c.line,
          alignSelf: "flex-start",
        }}
      >
        {ACTIONS.map(([a, text]) => (
          <Pressable
            key={a}
            onPress={() => {
              feel.toggle();
              pick(a);
            }}
            accessibilityLabel={`${text}: ${label} on ${where}`}
            accessibilityState={{ selected: current === a }}
            style={{
              height: 34,
              paddingHorizontal: 14,
              borderRadius: 8,
              justifyContent: "center",
              backgroundColor: current === a ? c.bg : "transparent",
              borderWidth: current === a ? 1 : 0,
              borderColor: c.line2,
            }}
          >
            <T v="cap" color={current === a ? (a === "ask" ? c.need : c.ink) : c.ink3}>
              {text}
            </T>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const PLUGIN_ICONS = { handoff: ArrowLeftRight, t3: Code2 };

function PluginsSection({ bots }: { bots: Bot[] }) {
  const { c } = useTheme();
  const { state } = useChitti();
  const [open, setOpen] = useState<string | null>(null);
  return (
    <Section title="Plugins">
      <Panel>
        {PLUGINS.map((plugin, i) => {
          const Icon = PLUGIN_ICONS[plugin.id];
          const on = pluginOn(state, plugin.id);
          const users = bots.filter((b) => botMayUsePlugin(b.apps, plugin.id));
          const expanded = open === plugin.id;
          return (
            <View key={plugin.id}>
              {i ? <Divider /> : null}
              <Pressable
                onPress={() => setOpen(expanded ? null : plugin.id)}
                android_ripple={{ color: c.select }}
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
                <View
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 9,
                    backgroundColor: "#fff",
                    alignItems: "center",
                    justifyContent: "center",
                    borderWidth: 1,
                    borderColor: "rgba(0,0,0,0.08)",
                  }}
                >
                  <Icon size={18} color="#333" strokeWidth={1.75} />
                </View>
                <View style={{ flex: 1 }}>
                  <T v="label" style={{ fontSize: 15 }}>
                    {plugin.name}
                  </T>
                  <T v="meta" color={c.ink3} lines={2}>
                    {plugin.about}
                  </T>
                </View>
                <View style={{ flexDirection: "row" }}>
                  {users.slice(0, 3).map((b, j) => (
                    <View key={b.id} style={{ marginLeft: j ? -6 : 0 }}>
                      <Avatar bot={b} status="done" size={22} dot={false} />
                    </View>
                  ))}
                </View>
                <Pressable
                  onPress={() => {
                    feel.toggle();
                    getClient().send({ type: "plugin.set", plugin: plugin.id, on: !on });
                  }}
                  accessibilityRole="switch"
                  accessibilityState={{ checked: on }}
                  accessibilityLabel={`${plugin.name} on`}
                  style={{
                    minHeight: 36,
                    minWidth: 56,
                    paddingHorizontal: 12,
                    borderRadius: 18,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: on ? c.ink : c.bubble,
                  }}
                >
                  <T v="cap" color={on ? c.bg : c.ink2}>
                    {on ? "On" : "Off"}
                  </T>
                </Pressable>
              </Pressable>
              {expanded ? (
                <View style={{ paddingHorizontal: 16, paddingBottom: 14, backgroundColor: c.hover, gap: 4 }}>
                  <T v="cap" color={c.ink3} style={{ paddingTop: 8 }}>
                    Bots that can use it
                  </T>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingVertical: 6 }}>
                    {bots.map((b) => {
                      const allowed = botMayUsePlugin(b.apps, plugin.id);
                      return (
                        <Pressable
                          key={b.id}
                          onPress={() => {
                            feel.toggle();
                            getClient().send({
                              type: "bot.update",
                              botId: b.id,
                              patch: { apps: togglePluginApp(b.apps, plugin.id) },
                            });
                          }}
                          accessibilityRole="switch"
                          accessibilityState={{ checked: allowed }}
                          accessibilityLabel={`${b.id} may use ${plugin.name}`}
                          style={{
                            flexDirection: "row",
                            alignItems: "center",
                            gap: 6,
                            height: 36,
                            paddingHorizontal: 12,
                            borderRadius: 18,
                            backgroundColor: allowed ? c.ink : c.bubble,
                          }}
                        >
                          <Avatar bot={b} status="done" size={18} dot={false} />
                          <T v="cap" color={allowed ? c.bg : c.ink2}>
                            {botName(b)}
                          </T>
                        </Pressable>
                      );
                    })}
                  </View>
                  <T v="cap" color={c.ink3} style={{ paddingTop: 8 }}>
                    Rules for every bot
                  </T>
                  {pluginRuleGroups(plugin).map((g) => (
                    <RulePicker
                      key={g}
                      label={plugin.groups[g]!}
                      where={plugin.name}
                      current={pluginRuleFor(state, plugin.id, g)}
                      pick={(a) =>
                        getClient().send({ type: "rule.set", app: pluginApp(plugin.id), group: g, action: a })
                      }
                    />
                  ))}
                </View>
              ) : null}
            </View>
          );
        })}
      </Panel>
    </Section>
  );
}

export default function Connections() {
  const { c } = useTheme();
  const { state } = useChitti();
  const v = useApi<ViewData>("/api/connections");
  const [open, setOpen] = useState<string | null>(null);
  const bots = Object.values(state.bots).map((s) => s.bot);
  const today = state.activity.filter((a) => new Date(a.at).toDateString() === new Date().toDateString()).length;
  const asked = state.activity.filter(
    (a) => (a.outcome === "approved" || a.outcome === "declined") && Date.now() - a.at < 7 * 86_400_000,
  ).length;
  const apps = v?.apps ?? [];
  const listed = apps.filter((a) => a.featured || a.integration);
  const more = apps.filter((a) => !a.featured && !a.integration);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const connect = async (app: AppStatus) => {
    if (app.signIn === "token") return setOpen(app.key);
    const expired = app.accounts.find((a) => a.state === "expired");
    const note = await connectVia(
      "/api/connections/accounts",
      { app: app.key, name: expired?.name ?? "main" },
      app.name,
    );
    setNotes((n) => ({ ...n, [app.key]: note }));
  };
  const tiles: [string, string | number, boolean][] = [
    ["Accounts", v ? apps.filter((a) => a.state === "connected").length : "–", false],
    ["Tool calls today", today, false],
    ["Asked you, this week", asked, false],
    ["Needs you", apps.filter((a) => a.state === "expired").length, apps.some((a) => a.state === "expired")],
  ];
  return (
    <Page
      title="Connections"
      lead="Your accounts live in Executor on the Mac. Bots reach them through Chitti, under your rules."
    >
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
        {tiles.map(([label, value, need]) => (
          <View
            key={label}
            style={{
              width: "48%",
              flexGrow: 1,
              borderRadius: 14,
              borderWidth: 1,
              borderColor: c.line2,
              padding: 14,
              gap: 2,
            }}
          >
            <T v="meta" color={c.ink3}>
              {label}
            </T>
            <T v="title" color={need ? c.need : c.ink} style={{ fontSize: 24, lineHeight: 30 }}>
              {String(value)}
            </T>
          </View>
        ))}
      </View>
      <Section title="Accounts">
        <Panel>
          {listed.map((app, i) => {
            const users = bots.filter((b) => b.apps.some((a) => a === app.key || a.startsWith(`${app.key}/`)));
            const expanded = open === app.key;
            return (
              <View key={app.key}>
                {i ? <Divider /> : null}
                <Pressable
                  onPress={() => setOpen(expanded ? null : app.key)}
                  android_ripple={{ color: c.select }}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 12,
                    minHeight: 62,
                    paddingHorizontal: 16,
                    backgroundColor: expanded ? c.hover : "transparent",
                  }}
                >
                  <Brand name={app.key} />
                  <View style={{ flex: 1 }}>
                    <T v="label" style={{ fontSize: 15 }}>
                      {app.name}
                    </T>
                    <T v="meta" color={c.ink3} lines={notes[app.key] ? 2 : 1}>
                      {notes[app.key] ??
                        (!app.accounts.length
                          ? "Not connected yet"
                          : app.accounts.length === 1
                            ? (app.accounts[0]!.identity ?? app.accounts[0]!.name)
                            : `${app.accounts.length} accounts · ${app.accounts.map((a) => a.name).join(", ")}`)}
                    </T>
                  </View>
                  <View style={{ flexDirection: "row" }}>
                    {users.slice(0, 3).map((b, j) => (
                      <View key={b.id} style={{ marginLeft: j ? -6 : 0 }}>
                        <Avatar bot={b} status="done" size={22} dot={false} />
                      </View>
                    ))}
                  </View>
                  {app.state === "connected" ? (
                    <T v="meta" color={c.ink3}>
                      {app.tools} tools
                    </T>
                  ) : expanded && app.signIn === "token" ? null : (
                    <Button
                      title={app.state === "expired" ? "Reconnect" : "Connect"}
                      onPress={() => connect(app)}
                      style={{ minHeight: 36, paddingHorizontal: 12 }}
                    />
                  )}
                </Pressable>
                {expanded ? (
                  <View style={{ paddingHorizontal: 16, paddingBottom: 14, backgroundColor: c.hover, gap: 4 }}>
                    <View
                      style={{
                        borderRadius: 14,
                        backgroundColor: c.bg,
                        borderWidth: 1,
                        borderColor: c.line,
                        marginTop: 4,
                      }}
                    >
                      {app.accounts.map((a, i) => (
                        <View key={a.name}>
                          {i ? <Divider /> : null}
                          <AccountRow bots={bots} app={app} account={a} />
                        </View>
                      ))}
                      {app.accounts.length ? <Divider /> : null}
                      <View style={{ paddingHorizontal: 14, paddingBottom: 12 }}>
                        <AddAccount app={app} />
                      </View>
                    </View>
                    <T v="cap" color={c.ink3} style={{ paddingTop: 12 }}>
                      Rules for {app.accounts.length > 1 ? `every ${app.name} account` : app.name}
                    </T>
                    {GROUPS.map((g) => (
                      <RulePicker
                        key={g}
                        label={GROUP_LABELS[g]}
                        where={app.name}
                        current={ruleFor(state, app.key, g)}
                        pick={(a) => getClient().send({ type: "rule.set", app: app.key, group: g, action: a })}
                      />
                    ))}
                  </View>
                ) : null}
              </View>
            );
          })}
          {v?.kriyan ? (
            <View>
              <Divider />
              <View
                style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 62, paddingHorizontal: 16 }}
              >
                <Brand name="kriyan" />
                <View style={{ flex: 1 }}>
                  <T v="label" style={{ fontSize: 15 }}>
                    Kriyan
                  </T>
                  <T v="meta" color={c.ink3} lines={2}>
                    {notes.kriyan ??
                      (v.kriyan.connected
                        ? "Connected. The school bot keeps your planner in sync."
                        : "Not connected yet")}
                  </T>
                </View>
                {v.kriyan.connected ? (
                  <T v="meta" color={c.ink3}>
                    Planner
                  </T>
                ) : (
                  <Button
                    title="Connect"
                    onPress={async () => {
                      const note = await connectVia("/api/kriyan/connect", {}, "Kriyan");
                      setNotes((n) => ({ ...n, kriyan: note }));
                    }}
                    style={{ minHeight: 36, paddingHorizontal: 12 }}
                  />
                )}
              </View>
            </View>
          ) : null}
          <Divider />
          <Pressable
            onPress={() => setOpen(open === "+" ? null : "+")}
            android_ripple={{ color: c.select }}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 12,
              minHeight: 62,
              paddingHorizontal: 16,
              backgroundColor: open === "+" ? c.hover : "transparent",
            }}
          >
            <View
              style={{
                width: 36,
                height: 36,
                borderRadius: 10,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: c.bubble,
              }}
            >
              <Plus size={18} color={c.ink2} />
            </View>
            <View style={{ flex: 1 }}>
              <T v="label" style={{ fontSize: 15 }}>
                Connect an account
              </T>
              <T v="meta" color={c.ink3} lines={1}>
                {more.length
                  ? `${more
                      .slice(0, 3)
                      .map((a) => a.name)
                      .join(", ")} and more, or any MCP server`
                  : "Any MCP server"}
              </T>
            </View>
          </Pressable>
          {open === "+" ? <ConnectMore more={more} consoleUrl={v?.consoleUrl ?? null} /> : null}
        </Panel>
      </Section>
      <PluginsSection bots={bots} />
      <Section title="Recent activity">
        <View style={{ borderRadius: 14, backgroundColor: c.sunken, padding: 14, gap: 4 }}>
          {[...state.activity]
            .reverse()
            .slice(0, 8)
            .map((a) => (
              <T key={a.id} v="meta" color={c.ink2} lines={1} style={{ fontFamily: "monospace", fontSize: 12 }}>
                {a.botId.padEnd(9)} {a.tool.slice(0, 26).padEnd(27)} {a.outcome}
              </T>
            ))}
          {!state.activity.length ? (
            <T v="meta" color={c.ink3}>
              Nothing yet.
            </T>
          ) : null}
        </View>
      </Section>
    </Page>
  );
}

import { canUse, toggleAccount } from "@chitti/core/access.logic";
import { botName, nameOf } from "@chitti/core/bots.logic";
import {
  type AccountRow,
  accountRows,
  accountTitle,
  agoLine,
  HEALTH_LABEL,
  needsYou,
} from "@chitti/core/connections.logic";
import {
  botMayUsePlugin,
  PLUGINS,
  pluginApp,
  pluginOn,
  pluginRuleFor,
  pluginRuleGroups,
  togglePluginApp,
} from "@chitti/core/plugins.logic";
import type { AccountHealth, ConnectionApp, ToolGroup } from "@chitti/core/protocol";
import { GROUP_LABELS, ruleFor } from "@chitti/core/rules.logic";
import { router } from "expo-router";
import { ArrowLeftRight, Code2, Plus, RotateCw, ServerCog } from "lucide-react-native";
import { useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import {
  checkAccount,
  connectKriyan,
  openSignIn,
  reconnectAccount,
  removeAccount,
  useConnectionsView,
} from "../../features/connections/connectionsApi";
import { feel } from "../../lib/haptics";
import { getClient, refreshApi, useChitti } from "../../lib/store";
import { TYPE, useTheme } from "../../lib/theme";
import { Avatar } from "../../ui/Avatar";
import { Brand } from "../../ui/Brand";
import { GlassSwitch } from "../../ui/Glass";
import { Button, Divider, Panel, Section, T } from "../../ui/kit";
import { Page } from "../../ui/Page";
import { RulePicker } from "../../ui/RulePicker";
import { StoppedWatches } from "../../ui/StoppedWatches";

const GROUPS: ToolGroup[] = ["read", "write", "send", "delete"];

type Bot = ReturnType<typeof useChitti>["state"]["bots"][string]["bot"];

export function HealthDot({ health }: { health: AccountHealth }) {
  const { c } = useTheme();
  const color = health === "working" ? c.ok : health === "signin" ? c.orange : c.need;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }} />
      <T v="meta" color={health === "working" ? c.ink3 : color}>
        {HEALTH_LABEL[health]}
      </T>
    </View>
  );
}

export function BotChips({ bots, app, name }: { bots: Bot[]; app: ConnectionApp; name: string }) {
  const { c } = useTheme();
  const names = app.accounts.map((a) => a.name);
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingVertical: 6 }}>
      {bots.map((b) => {
        const on = canUse(b.apps, app.key, name);
        return (
          <Pressable
            key={b.id}
            onPress={() => {
              feel.toggle();
              getClient().send({
                type: "bot.update",
                botId: b.id,
                patch: { apps: toggleAccount(b.apps, app.key, name, names) },
              });
            }}
            accessibilityRole="switch"
            accessibilityState={{ checked: on }}
            accessibilityLabel={`${botName(b)} may use ${app.name} ${name}`}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              minHeight: 44,
              paddingHorizontal: 12,
              borderRadius: 22,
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
  );
}

function NewToken({ row, onDone }: { row: AccountRow; onDone: () => void }) {
  const { c } = useTheme();
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setError(null);
    const result = await reconnectAccount(row.app.key, row.account.name, token.trim());
    setBusy(false);
    setToken("");
    if (result.connected) {
      refreshApi();
      onDone();
    } else setError(result.error ?? "That didn't work. Try again.");
  };
  return (
    <View style={{ gap: 8, padding: 12, borderRadius: 14, backgroundColor: c.bg, borderWidth: 1, borderColor: c.line }}>
      <T v="cap" color={c.ink3}>
        New {row.app.name} token
      </T>
      <TextInput
        value={token}
        onChangeText={setToken}
        placeholder="Paste it here"
        placeholderTextColor={c.ink3}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        autoFocus
        accessibilityLabel={`New ${row.app.name} token`}
        style={[TYPE.body, { minHeight: 48, borderRadius: 14, backgroundColor: c.bubble, paddingHorizontal: 16, color: c.ink }]}
      />
      <T v="meta" color={c.ink3}>
        Chitti checks it before it replaces the old one.
      </T>
      {error ? <T color={c.need}>{error}</T> : null}
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Button primary title={busy ? "Checking…" : "Save token"} disabled={busy || !token.trim()} onPress={save} />
        <Button title="Cancel" onPress={onDone} />
      </View>
    </View>
  );
}

function AccountDetail({ row, bots, retoken, setRetoken }: { row: AccountRow; bots: Bot[]; retoken: boolean; setRetoken: (on: boolean) => void }) {
  const { c } = useTheme();
  const { state } = useChitti();
  const { app, account } = row;
  const [checking, setChecking] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const check = async () => {
    setChecking(true);
    setNote(null);
    const result = await checkAccount(app.key, account.name);
    setChecking(false);
    if ("error" in result) setNote(result.error);
    refreshApi();
  };
  const remove = async () => {
    const failed = await removeAccount(app.key, account.name);
    setConfirming(false);
    if (failed) setNote(failed);
    else refreshApi();
  };
  return (
    <View style={{ paddingHorizontal: 16, paddingBottom: 14, backgroundColor: c.hover, gap: 4 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48 }}>
        <T v="meta" color={c.ink2} style={{ flex: 1 }} lines={2}>
          {account.problem ?? (account.identity ? `Signed in as ${account.identity}` : "Connected")} ·{" "}
          {agoLine(account.checkedAt, Date.now())}
        </T>
        <Button
          title={checking ? "Checking…" : "Check now"}
          icon={<RotateCw size={14} color={c.ink2} />}
          disabled={checking}
          onPress={check}
          style={{ paddingHorizontal: 12 }}
        />
      </View>
      {note ? <T color={c.need}>{note}</T> : null}
      {retoken ? <NewToken row={row} onDone={() => setRetoken(false)} /> : null}
      <T v="cap" color={c.ink3} style={{ paddingTop: 8 }}>
        Bots that can use it
      </T>
      <BotChips bots={bots} app={app} name={account.name} />
      <T v="cap" color={c.ink3} style={{ paddingTop: 8 }}>
        Rules for {app.accounts.length > 1 ? `every ${app.name} account` : app.name}
      </T>
      {GROUPS.map((g) => (
        <View key={g}>
          <RulePicker
            label={GROUP_LABELS[g]}
            where={app.name}
            current={ruleFor(state, app.key, g)}
            askOnly={g === "send"}
            pick={(a) => getClient().send({ type: "rule.set", app: app.key, group: g, action: a })}
          />
          {g === "read" ? <StoppedWatches app={app.key} rule={ruleFor(state, app.key, g)} /> : null}
        </View>
      ))}
      <Divider />
      {confirming ? (
        <View style={{ gap: 8, paddingTop: 10 }}>
          <T v="meta" color={c.ink2}>
            Remove {accountTitle(row)}? Bots lose it right away. You can add it again later.
          </T>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button primary title="Remove" onPress={remove} style={{ backgroundColor: c.need }} />
            <Button title="Cancel" onPress={() => setConfirming(false)} />
          </View>
        </View>
      ) : (
        <View style={{ flexDirection: "row", gap: 8, paddingTop: 10, justifyContent: "space-between" }}>
          {app.signIn === "token" && !retoken ? <Button title="Replace token" onPress={() => setRetoken(true)} /> : <View />}
          <Button title="Remove account" onPress={() => setConfirming(true)} />
        </View>
      )}
    </View>
  );
}

function AccountItem({ row, bots, expanded, onToggle }: { row: AccountRow; bots: Bot[]; expanded: boolean; onToggle: (open: boolean) => void }) {
  const { c } = useTheme();
  const { app, account } = row;
  const [retoken, setRetoken] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const users = bots.filter((b) => canUse(b.apps, app.key, account.name));
  const reconnect = async () => {
    if (app.signIn === "token") {
      setRetoken(true);
      onToggle(true);
      return;
    }
    const result = await openSignIn(reconnectAccount(app.key, account.name));
    setNote(
      result.url
        ? `Finish signing in to ${app.name} in the browser.`
        : result.connected
          ? `${app.name} is back.`
          : (result.error ?? "That didn't work. Try again."),
    );
  };
  return (
    <View>
      <Pressable
        onPress={() => onToggle(!expanded)}
        android_ripple={{ color: c.select }}
        accessibilityState={{ expanded }}
        accessibilityLabel={`${accountTitle(row)}, ${HEALTH_LABEL[account.health]}`}
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          minHeight: 64,
          paddingHorizontal: 16,
          paddingVertical: 10,
          backgroundColor: expanded ? c.hover : "transparent",
        }}
      >
        <Brand name={app.key} />
        <View style={{ flex: 1, gap: 2 }}>
          <T v="label" style={{ fontSize: 15 }} lines={1}>
            {accountTitle(row)}
          </T>
          <T v="meta" color={account.health === "working" || note ? c.ink3 : c.need} lines={2}>
            {note ?? account.problem ?? account.identity ?? "Connected"}
          </T>
          {account.health === "working" ? null : <HealthDot health={account.health} />}
        </View>
        <View style={{ flexDirection: "row" }}>
          {users.slice(0, 3).map((b, j) => (
            <View key={b.id} style={{ marginLeft: j ? -6 : 0 }}>
              <Avatar bot={b} status="done" size={22} dot={false} />
            </View>
          ))}
        </View>
        {account.health === "working" ? (
          <HealthDot health="working" />
        ) : (
          <Button title="Reconnect" onPress={reconnect} style={{ paddingHorizontal: 14 }} />
        )}
      </Pressable>
      {expanded ? <AccountDetail row={row} bots={bots} retoken={retoken} setRetoken={setRetoken} /> : null}
    </View>
  );
}

const PLUGIN_ICONS = { handoff: ArrowLeftRight, t3: Code2, cto: ServerCog };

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
                <GlassSwitch
                  on={on}
                  label={`${plugin.name} on`}
                  onChange={(next) => getClient().send({ type: "plugin.set", plugin: plugin.id, on: next })}
                />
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
                          accessibilityLabel={`${botName(b)} may use ${plugin.name}`}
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
  const v = useConnectionsView();
  const [open, setOpen] = useState<string | null>(null);
  const [kriyanNote, setKriyanNote] = useState<string | null>(null);
  const bots = Object.values(state.bots).map((s) => s.bot);
  const today = state.activity.filter((a) => new Date(a.at).toDateString() === new Date().toDateString()).length;
  const asked = state.activity.filter(
    (a) => (a.outcome === "approved" || a.outcome === "declined") && Date.now() - a.at < 7 * 86_400_000,
  ).length;
  const apps = v?.apps ?? [];
  const rows = accountRows(apps);
  const needs = needsYou(apps).length + (v?.kriyan && !v.kriyan.connected ? 1 : 0);
  const tiles: [string, string | number, boolean][] = [
    ["Accounts", v ? rows.length : "–", false],
    ["Tool calls today", today, false],
    ["Asked you, this week", asked, false],
    ["Needs you", v ? needs : "–", needs > 0],
  ];
  return (
    <Page
      tab
      title="Connections"
      lead="The accounts your bots can use. Chitti keeps the keys on the Mac, and bots ask you before they send, post or pay."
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
      <Section title="Accounts" aside={v?.executorError ?? undefined}>
        <Panel>
          {rows.map((row, i) => {
            const key = `${row.app.key}/${row.account.name}`;
            return (
              <View key={key}>
                {i ? <Divider /> : null}
                <AccountItem
                  row={row}
                  bots={bots}
                  expanded={open === key}
                  onToggle={(next) => setOpen(next ? key : null)}
                />
              </View>
            );
          })}
          {v?.kriyan ? (
            <View>
              {rows.length ? <Divider /> : null}
              <View
                style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 64, paddingHorizontal: 16 }}
              >
                <Brand name="kriyan" />
                <View style={{ flex: 1 }}>
                  <T v="label" style={{ fontSize: 15 }}>
                    Kriyan
                  </T>
                  <T v="meta" color={c.ink3} lines={2}>
                    {kriyanNote ??
                      (v.kriyan.connected
                        ? "Assignments, classes and exams for the school bot"
                        : "Not connected. The school bot's planner uses it.")}
                  </T>
                </View>
                {v.kriyan.connected ? (
                  <HealthDot health="working" />
                ) : (
                  <Button
                    title="Connect"
                    onPress={async () => {
                      const result = await openSignIn(connectKriyan());
                      setKriyanNote(
                        result.url ? "Finish signing in to Kriyan in the browser." : (result.error ?? null),
                      );
                    }}
                    style={{ paddingHorizontal: 14 }}
                  />
                )}
              </View>
            </View>
          ) : null}
          <Divider />
          <Pressable
            onPress={() => router.push("/add-connection")}
            android_ripple={{ color: c.select }}
            accessibilityRole="button"
            style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 64, paddingHorizontal: 16 }}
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
                Add a connection
              </T>
              <T v="meta" color={c.ink3} lines={1}>
                Cloudflare, Notion, Vercel, any MCP server
              </T>
            </View>
          </Pressable>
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
                {nameOf(state, a.botId).slice(0, 8).padEnd(9)} {a.tool.slice(0, 26).padEnd(27)} {a.outcome}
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

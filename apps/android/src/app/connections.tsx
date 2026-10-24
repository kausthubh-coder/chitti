import type { RuleAction, ToolGroup } from "@chitti/core/protocol";
import { GROUP_LABELS, ruleFor } from "@chitti/core/rules.logic";
import { KeyRound, Plus } from "lucide-react-native";
import { useState } from "react";
import { Linking, Pressable, View } from "react-native";
import { getClient, useApi, useChitti } from "../lib/store";
import { useTheme } from "../lib/theme";
import { Avatar } from "../ui/Avatar";
import { Brand } from "../ui/Brand";
import { Button, Divider, Panel, Section, T } from "../ui/kit";
import { Page } from "../ui/Page";

type AppStatus = {
  key: string;
  name: string;
  identity: string | null;
  tools: number;
  state: "connected" | "expired" | "not-connected";
};
type ViewData = {
  consoleUrl: string | null;
  apps: AppStatus[];
  logins: { host: string; method: "passkey" | "password" }[];
  vault: { name: string; items: number };
};

const GROUPS: ToolGroup[] = ["read", "write", "send", "delete"];
const ACTIONS: [RuleAction, string][] = [
  ["allow", "Allow"],
  ["ask", "Ask"],
  ["never", "Never"],
];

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
          {apps.map((app, i) => {
            const users = bots.filter((b) => b.apps.includes(app.key));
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
                    <T v="meta" color={c.ink3} lines={1}>
                      {app.identity ?? (app.state === "not-connected" ? "Not connected yet" : "Connected")}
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
                  ) : (
                    <Button
                      title={app.state === "expired" ? "Reconnect" : "Connect"}
                      onPress={() => v?.consoleUrl && Linking.openURL(v.consoleUrl)}
                      style={{ minHeight: 36, paddingHorizontal: 12 }}
                    />
                  )}
                </Pressable>
                {expanded ? (
                  <View style={{ paddingHorizontal: 16, paddingBottom: 14, backgroundColor: c.hover, gap: 4 }}>
                    {GROUPS.map((g) => {
                      const current = ruleFor(state, app.key, g);
                      return (
                        <View key={g} style={{ gap: 8, paddingVertical: 8 }}>
                          <T style={{ fontSize: 15 }}>{GROUP_LABELS[g]}</T>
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
                            {ACTIONS.map(([a, label]) => (
                              <Pressable
                                key={a}
                                onPress={() =>
                                  getClient().send({ type: "rule.set", app: app.key, group: g, action: a })
                                }
                                accessibilityLabel={`${label}: ${GROUP_LABELS[g]} on ${app.name}`}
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
                                  {label}
                                </T>
                              </Pressable>
                            ))}
                          </View>
                        </View>
                      );
                    })}
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingTop: 6 }}>
                      {bots.map((b) => {
                        const on = b.apps.includes(app.key);
                        return (
                          <Pressable
                            key={b.id}
                            onPress={() =>
                              getClient().send({
                                type: "bot.update",
                                botId: b.id,
                                patch: { apps: on ? b.apps.filter((x) => x !== app.key) : [...b.apps, app.key] },
                              })
                            }
                            accessibilityRole="checkbox"
                            accessibilityState={{ checked: on }}
                            style={{
                              flexDirection: "row",
                              alignItems: "center",
                              gap: 6,
                              height: 32,
                              paddingHorizontal: 10,
                              borderRadius: 16,
                              backgroundColor: c.bg,
                              borderWidth: 1,
                              borderColor: on ? c.ink : c.line2,
                            }}
                          >
                            {on ? (
                              <Avatar bot={b} status="done" size={18} dot={false} />
                            ) : (
                              <Plus size={14} color={c.ink3} />
                            )}
                            <T v="cap" color={on ? c.ink : c.ink3}>
                              {b.id}
                            </T>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                ) : null}
              </View>
            );
          })}
        </Panel>
      </Section>
      <Section title="Logins" aside={`1Password · ${v?.vault.name ?? "agent"} · ${v?.vault.items ?? 0}`}>
        <Panel>
          {(v?.logins ?? []).slice(0, 10).map((l, i) => (
            <View key={l.host}>
              {i ? <Divider /> : null}
              <View
                style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingHorizontal: 16 }}
              >
                <Brand name={l.host.split(".").at(-2) ?? l.host} />
                <View style={{ flex: 1 }}>
                  <T v="label" style={{ fontSize: 15 }} lines={1}>
                    {l.host}
                  </T>
                  <T v="meta" color={c.ink3}>
                    {l.method === "passkey" ? "Chitti's passkey" : "Password from 1Password"}
                  </T>
                </View>
                {l.method === "passkey" ? <KeyRound size={15} color={c.ink2} /> : null}
              </View>
            </View>
          ))}
        </Panel>
      </Section>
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

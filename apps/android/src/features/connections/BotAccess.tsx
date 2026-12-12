import { type AccessGroup, type AccessRow, accessCommand, botAccess, ruleLabel } from "@chitti/core/botAccess.logic";
import { type Bot, type ConnectionsView, RuleAction } from "@chitti/core/protocol";
import { router } from "expo-router";
import { ChevronRight, KeyRound, Layers, Plug, Smartphone } from "lucide-react-native";
import { useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import { getClient, useApiResult, useChitti } from "../../lib/store";
import { TYPE, useTheme } from "../../lib/theme";
import { Brand } from "../../ui/Brand";
import { GlassSegments } from "../../ui/GlassSegments";
import { Button, T } from "../../ui/kit";

const icons = { Accounts: Layers, Plugins: Plug, Logins: KeyRound, Phone: Smartphone };

export function BotAccess({ bot }: { bot: Bot }) {
  const { state, status } = useChitti();
  const { c } = useTheme();
  const { data, loading, failed, retry } = useApiResult<ConnectionsView>("/api/connections");
  const [open, setOpen] = useState<AccessGroup["title"] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (command: ReturnType<typeof accessCommand>) => {
    if (!command || busy || status !== "online") return;
    setBusy(true);
    setError(null);
    const receipt = await getClient().send(command);
    setBusy(false);
    if (!receipt.ok) setError(receipt.error);
  };
  const unavailable = failed || (!loading && !data);
  const groups = botAccess(state, bot, unavailable ? null : data, query);
  const controls = (row: AccessRow) => {
    const change = row.change;
    if (!change) return null;
    if (status !== "online")
      return (
        <T v="meta" color={c.need}>
          Reconnect to change access.
        </T>
      );
    if (change.kind === "login")
      return (
        <GlassSegments
          role="radio"
          height={44}
          value={change.current}
          segments={RuleAction.options.map((action) => ({
            value: action,
            label: ruleLabel[action],
            a11y: `${ruleLabel[action]} for ${row.title}, ${row.subtitle}`,
          }))}
          onPick={(action) => save(accessCommand(bot.id, row, action))}
        />
      );
    return (
      <>
        {change.impact ? <T v="meta">{change.impact}</T> : null}
        <Button
          title={change.assigned ? "Remove access" : row.restriction ? "Save assignment" : "Give access"}
          primary={!change.assigned}
          disabled={busy}
          onPress={() => save(accessCommand(bot.id, row))}
        />
      </>
    );
  };
  return (
    <View style={{ gap: 4 }}>
      <T v="sub">Access</T>
      <T v="meta" color={c.ink2}>
        Changes here apply only to this bot.
      </T>
      {groups.map((group) => {
        const expanded = open === group.title;
        const Icon = icons[group.title];
        const login = group.title === "Logins";
        const remote = login || group.title === "Accounts";
        const rows = group.rows;
        const summary = remote && unavailable ? "Unavailable" : group.summary;
        return (
          <View key={group.title} style={{ borderBottomWidth: 1, borderColor: c.line }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={group.title}
              accessibilityValue={{ text: summary }}
              accessibilityState={{ expanded }}
              onPress={() => {
                setOpen(expanded ? null : group.title);
                setSelected(null);
                setQuery("");
              }}
              style={({ pressed }) => ({
                minHeight: 52,
                flexDirection: "row",
                alignItems: "center",
                gap: 10,
                backgroundColor: pressed ? c.hover : "transparent",
              })}
            >
              <Icon size={18} color={c.ink2} />
              <T v="label" style={{ flex: 1 }}>
                {group.title}
              </T>
              <T v="meta" color={c.ink2} style={{ maxWidth: "50%" }}>
                {summary}
              </T>
              <ChevronRight size={16} color={c.ink3} style={{ transform: [{ rotate: expanded ? "90deg" : "0deg" }] }} />
            </Pressable>
            {expanded ? (
              <View style={{ gap: 8, paddingBottom: 10 }}>
                <T v="meta" color={c.ink2}>
                  {group.note}
                </T>
                <Button
                  quiet
                  title={
                    login ? "Open Passwords" : group.title === "Phone" ? "Open Phone settings" : "Open Connections"
                  }
                  onPress={() =>
                    router.replace(login ? "/passwords" : group.title === "Phone" ? "/phone" : "/connections")
                  }
                />
                {remote && (unavailable || (data?.executorError && !login)) ? (
                  <Button title="Try again" onPress={retry} />
                ) : null}
                {login && data?.logins.length ? (
                  <TextInput
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={[
                      TYPE.body,
                      {
                        minHeight: 48,
                        borderRadius: 14,
                        backgroundColor: c.bubble,
                        paddingHorizontal: 14,
                        color: c.ink,
                      },
                    ]}
                    placeholderTextColor={c.ink3}
                    placeholder="Search sites and accounts"
                    accessibilityLabel="Search logins"
                    value={query}
                    onChangeText={(text) => {
                      setQuery(text);
                      setSelected(null);
                    }}
                  />
                ) : null}
                {remote && !data ? <T v="meta">{loading ? "Loading…" : "Couldn't load connections."}</T> : null}
                {remote && data && !rows.length && (login || !data.executorError) ? (
                  <T v="meta">{login ? "No matching logins available." : "No accounts connected."}</T>
                ) : null}
                {rows.map((row) => {
                  const active = row.key === selected;
                  return (
                    <View key={row.key} style={{ borderTopWidth: 1, borderColor: c.line }}>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={[row.title, row.subtitle, row.grant, row.restriction]
                          .filter(Boolean)
                          .join(", ")}
                        accessibilityState={{ expanded: active }}
                        onPress={() => setSelected(active ? null : row.key)}
                        style={({ pressed }) => ({
                          minHeight: 54,
                          flexDirection: "row",
                          gap: 8,
                          alignItems: "center",
                          paddingVertical: 8,
                          backgroundColor: pressed ? c.hover : "transparent",
                        })}
                      >
                        <Brand
                          name={login ? (row.title.split(".").at(-2) ?? row.title) : row.key.split("/")[0]!}
                          size={28}
                        />
                        <View style={{ flex: 1 }}>
                          <T v="label" style={{ fontSize: 15 }}>
                            {row.title}
                          </T>
                          {row.subtitle && group.title !== "Plugins" ? (
                            <T v="meta" color={c.ink2}>
                              {row.subtitle}
                            </T>
                          ) : null}
                          {row.restriction ? (
                            <T v="meta" color={c.need}>
                              {row.restriction}
                            </T>
                          ) : null}
                        </View>
                        <T v="meta" color={c.ink2} style={{ maxWidth: "33%" }}>
                          {row.grant}
                        </T>
                        <ChevronRight
                          size={16}
                          color={c.ink3}
                          style={{ transform: [{ rotate: active ? "90deg" : "0deg" }] }}
                        />
                      </Pressable>
                      {active ? (
                        <View style={{ backgroundColor: c.bubble, borderRadius: 16, padding: 14, gap: 10 }}>
                          <T v="meta">{row.detail}</T>
                          {row.rules.length ? (
                            <View style={{ gap: 6 }}>
                              <T v="cap">Rules for all bots</T>
                              {row.rules.map((rule) => (
                                <View key={rule.label} style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                                  <T v="meta" color={c.ink2} style={{ flex: 1 }}>
                                    {rule.label}
                                  </T>
                                  <T v="cap">{ruleLabel[rule.action]}</T>
                                </View>
                              ))}
                            </View>
                          ) : null}
                          {controls(row)}
                        </View>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            ) : null}
          </View>
        );
      })}
      {error ? (
        <View accessibilityLiveRegion="polite">
          <T v="meta" color={c.need}>
            {error}
          </T>
        </View>
      ) : null}
      {busy ? <T v="meta">Saving…</T> : null}
    </View>
  );
}

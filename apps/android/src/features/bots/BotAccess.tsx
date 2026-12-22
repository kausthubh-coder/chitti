import {
  type AccessGroup,
  type AccessRow,
  accessCommand,
  botAccess,
  botGrants,
  ruleLabel,
} from "@chitti/core/botAccess.logic";
import { type Bot, type Command, type ConnectionsView, RuleAction, type ScreenAccess } from "@chitti/core/protocol";
import { screenAccessOf, screenControls } from "@chitti/core/screenAccess.logic";
import { router } from "expo-router";
import {
  ChevronRight,
  Download,
  Earth,
  FolderOpen,
  Globe,
  KeyRound,
  Layers,
  Monitor,
  Plug,
  ShieldCheck,
  Smartphone,
} from "lucide-react-native";
import { Fragment, useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import { feel } from "../../lib/haptics";
import { getClient, useApiResult, useChitti } from "../../lib/store";
import { TYPE, useTheme } from "../../lib/theme";
import { Brand } from "../../ui/Brand";
import { GlassSegments } from "../../ui/GlassSegments";
import { Button, Divider, NavRow, Panel, Section, SettingRow, T } from "../../ui/kit";
import { InboxAccess } from "./InboxAccess";

const icons = { Accounts: Layers, Plugins: Plug, Logins: KeyRound, Phone: Smartphone };
const screenIcons = { browser: Globe, mac: Monitor, downloads: Download, internet: Earth, folders: FolderOpen };

export function useSave() {
  const { status } = useChitti();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const online = status === "online";
  const save = async (command: Command | null) => {
    if (!command || busy || !online) return;
    setBusy(true);
    setError(null);
    try {
      const receipt = await getClient().send(command);
      if (receipt.ok) feel.commit();
      else setError(receipt.error);
    } catch {
      setError("Couldn't confirm the change. Check it again in a moment.");
    } finally {
      setBusy(false);
    }
  };
  return { online, busy, error, save };
}

export function ScreenAccessRows({ access, onPick }: { access: ScreenAccess; onPick: (next: ScreenAccess) => void }) {
  const { c } = useTheme();
  return screenControls(access).map((control, i) => {
    const Icon = screenIcons[control.key];
    return (
      <Fragment key={control.key}>
        {i ? <Divider /> : null}
        <SettingRow
          icon={<Icon size={18} color={c.ink2} strokeWidth={1.75} />}
          title={control.label}
          line={control.detail}
          stack={control.options.length > 2}
        >
          <GlassSegments
            value={control.value}
            onPick={(value) => {
              if (value !== control.value) onPick(control.pick(value));
            }}
            segments={control.options.map((option) => ({
              value: option.value,
              label: option.label,
              a11y: `${control.label}: ${option.label}`,
            }))}
          />
        </SettingRow>
      </Fragment>
    );
  });
}

export function BotPermissions({ bot }: { bot: Bot }) {
  const { state } = useChitti();
  const { c } = useTheme();
  const { data } = useApiResult<ConnectionsView>("/api/connections");
  const { online, busy, error, save } = useSave();
  const grants = botGrants(state, bot, data);
  return (
    <Section title="Always allowed">
      <Panel>
        {grants.length ? (
          grants.map((grant, i) => (
            <Fragment key={grant.key}>
              {i ? <Divider /> : null}
              <SettingRow
                icon={<ShieldCheck size={18} color={c.ink2} strokeWidth={1.75} />}
                title={grant.what}
                line={grant.where}
              >
                <Button
                  small
                  title="Remove"
                  accessibilityLabel={`Stop allowing: ${grant.what}, ${grant.where}`}
                  disabled={busy || !online}
                  onPress={() => save(grant.remove)}
                />
              </SettingRow>
            </Fragment>
          ))
        ) : (
          <View style={{ paddingHorizontal: 16, paddingVertical: 14 }}>
            <T v="meta" color={c.ink3}>
              Nothing yet. When you pick Always allow on a card, it shows here.
            </T>
          </View>
        )}
      </Panel>
      {error ? (
        <View accessibilityLiveRegion="polite" style={{ paddingHorizontal: 4 }}>
          <T v="meta" color={c.need}>
            {error}
          </T>
        </View>
      ) : null}
    </Section>
  );
}

export function BotAccess({ bot }: { bot: Bot }) {
  const { state } = useChitti();
  const { c } = useTheme();
  const { data, loading, failed, retry } = useApiResult<ConnectionsView>("/api/connections");
  const [open, setOpen] = useState<AccessGroup["title"] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const { online, busy, error, save } = useSave();
  const unavailable = failed || (!loading && !data);
  const groups = botAccess(state, bot, unavailable ? null : data, query);
  const controls = (row: AccessRow) => {
    const change = row.change;
    if (!change) return null;
    if (!online)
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
    <Section title="Access">
      <Panel>
        <ScreenAccessRows
          access={screenAccessOf(bot)}
          onPick={(screenAccess) => save({ type: "bot.update", botId: bot.id, patch: { screenAccess } })}
        />
        {groups.map((group) => {
          const expanded = open === group.title;
          const Icon = icons[group.title];
          const login = group.title === "Logins";
          const remote = login || group.title === "Accounts";
          const rows = group.rows;
          const summary = remote && unavailable ? "Unavailable" : group.summary;
          return (
            <View key={group.title}>
              <Divider />
              <NavRow
                icon={<Icon size={18} color={c.ink2} strokeWidth={1.75} />}
                title={group.title}
                value={summary}
                expanded={expanded}
                onPress={() => {
                  setOpen(expanded ? null : group.title);
                  setSelected(null);
                  setQuery("");
                }}
              />
              {expanded ? (
                <View style={{ gap: 8, paddingHorizontal: 16, paddingBottom: 12 }}>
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
                  {remote && (unavailable || (data?.accountsError && !login)) ? (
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
                          backgroundColor: c.field,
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
                  {remote && data && !rows.length && (login || !data.accountsError) ? (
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
                          <View style={{ backgroundColor: c.field, borderRadius: 16, padding: 14, gap: 10 }}>
                            <T v="meta">{row.detail}</T>
                            {row.rules.length ? (
                              <View style={{ gap: 6 }}>
                                <T v="cap">Rules for all bots</T>
                                {row.rules.map((rule) => (
                                  <View
                                    key={rule.label}
                                    style={{ flexDirection: "row", alignItems: "center", gap: 12 }}
                                  >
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
        <InboxAccess key={bot.id} bot={bot} />
      </Panel>
      <View style={{ gap: 4, paddingHorizontal: 4 }}>
        {!online ? (
          <T v="meta" color={c.ink2}>
            Reconnect to change what it can use.
          </T>
        ) : null}
        <T v="meta" color={c.ink3}>
          Changes here apply only to this bot. Accounts connect in Connections.
        </T>
        {error ? (
          <View accessibilityLiveRegion="polite">
            <T v="meta" color={c.need}>
              {error}
            </T>
          </View>
        ) : null}
        {busy ? <T v="meta">Saving…</T> : null}
      </View>
    </Section>
  );
}

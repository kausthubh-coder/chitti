import { botName } from "@chitti/core/bots.logic";
import { botsAllowedLogin, loginAccessLine, matchesLogin } from "@chitti/core/logins.logic";
import { loginRuleFor } from "@chitti/core/rules.logic";
import { router } from "expo-router";
import { KeyRound, Plus } from "lucide-react-native";
import { useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import { getClient, useApi, useChitti } from "../lib/store";
import { TYPE, useTheme } from "../lib/theme";
import { Avatar } from "../ui/Avatar";
import { Brand } from "../ui/Brand";
import { Divider, Panel, Section, T } from "../ui/kit";
import { Page } from "../ui/Page";
import { RulePicker } from "../ui/RulePicker";

type Logins = {
  logins: { id: string; title: string; account: string | null; host: string; method: "passkey" | "password" }[];
  vault: { name: string; items: number };
};

export default function Passwords() {
  const { c } = useTheme();
  const { state } = useChitti();
  const v = useApi<Logins>("/api/connections");
  const [open, setOpen] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const bots = Object.values(state.bots).map((s) => s.bot);
  const logins = (v?.logins ?? []).filter((l) => matchesLogin(l, query));
  return (
    <Page title="Passwords" lead="Bots sign in with logins from your 1Password agent vault. They never see a password.">
      <Section title="Logins" aside={`1Password · ${v?.vault.name ?? "agent"} · ${v?.vault.items ?? 0}`}>
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search logins"
          placeholderTextColor={c.ink3}
          accessibilityLabel="Search logins"
          autoCapitalize="none"
          autoCorrect={false}
          style={[
            TYPE.body,
            { minHeight: 48, borderRadius: 24, paddingHorizontal: 16, backgroundColor: c.bubble, color: c.ink },
          ]}
        />
        <Panel>
          {logins.map((l, i) => {
            const allowed = botsAllowedLogin(state, l.id);
            const expanded = open === l.id;
            return (
              <View key={l.id}>
                {i ? <Divider /> : null}
                <Pressable
                  onPress={() => setOpen(expanded ? null : l.id)}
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
                  <Brand name={l.host.split(".").at(-2) ?? l.host} />
                  <View style={{ flex: 1 }}>
                    <T v="label" style={{ fontSize: 15 }} lines={1}>
                      {l.host}
                    </T>
                    <T v="meta" color={c.ink3} lines={1}>
                      {l.account ? `${l.account} · ` : ""}
                      {loginAccessLine(allowed)}
                    </T>
                  </View>
                  <View style={{ flexDirection: "row" }}>
                    {allowed.slice(0, 3).map((b, j) => (
                      <View key={b.id} style={{ marginLeft: j ? -6 : 0 }}>
                        <Avatar bot={b} status="done" size={22} dot={false} />
                      </View>
                    ))}
                  </View>
                  {l.method === "passkey" ? <KeyRound size={15} color={c.ink2} /> : null}
                </Pressable>
                {expanded ? (
                  <View style={{ paddingHorizontal: 16, paddingBottom: 14, backgroundColor: c.hover, gap: 4 }}>
                    <T v="cap" color={c.ink3} style={{ paddingTop: 8 }}>
                      Bots that can sign in with it
                    </T>
                    {bots.map((b) => (
                      <RulePicker
                        key={b.id}
                        label={botName(b)}
                        icon={<Avatar bot={b} status="done" size={20} dot={false} />}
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
                  </View>
                ) : null}
              </View>
            );
          })}
          {v && !v.logins.length ? (
            <T v="meta" color={c.ink3} style={{ padding: 16 }}>
              No logins in the agent vault yet. Add one here, or a bot asks you to save one the first time it signs in
              somewhere.
            </T>
          ) : null}
          {v?.logins.length && !logins.length ? (
            <T v="meta" color={c.ink3} style={{ padding: 16 }}>
              No logins match "{query.trim()}".
            </T>
          ) : null}
          {v?.logins.length ? <Divider /> : null}
          <Pressable
            onPress={() => router.push("/add-login")}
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
                Saved to the agent vault in 1Password
              </T>
            </View>
          </Pressable>
        </Panel>
      </Section>
    </Page>
  );
}

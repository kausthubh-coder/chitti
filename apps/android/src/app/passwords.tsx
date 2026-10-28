import { KeyRound } from "lucide-react-native";
import { View } from "react-native";
import { useApi } from "../lib/store";
import { useTheme } from "../lib/theme";
import { Brand } from "../ui/Brand";
import { Divider, Panel, Section, T } from "../ui/kit";
import { Page } from "../ui/Page";

type Logins = {
  logins: { host: string; method: "passkey" | "password" }[];
  vault: { name: string; items: number };
};

export default function Passwords() {
  const { c } = useTheme();
  const v = useApi<Logins>("/api/connections");
  return (
    <Page title="Passwords" lead="Bots sign in with logins from your 1Password agent vault. They never see a password.">
      <Section title="Logins" aside={`1Password · ${v?.vault.name ?? "agent"} · ${v?.vault.items ?? 0}`}>
        <Panel>
          {(v?.logins ?? []).map((l, i) => (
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
          {v && !v.logins.length ? (
            <T v="meta" color={c.ink3} style={{ padding: 16 }}>
              No logins in the agent vault yet. A bot asks you to save one the first time it signs in somewhere.
            </T>
          ) : null}
        </Panel>
      </Section>
    </Page>
  );
}

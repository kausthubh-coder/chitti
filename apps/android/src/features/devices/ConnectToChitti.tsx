import Constants from "expo-constants";
import { useState } from "react";
import { ScrollView, TextInput } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import appConfig from "../../../app.json";
import { enrolPhone, switchServer } from "../../lib/store";
import { TYPE, useTheme } from "../../lib/theme";
import { Button, Section, T } from "../../ui/kit";

const { tailscaleServer } = appConfig.expo.extra;

export function ConnectToChitti() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function connect() {
    if (busy || !code.trim()) return;
    setBusy(true);
    setError("");
    try {
      const result = await enrolPhone(code, Constants.deviceName ?? "Android phone");
      if (result === "invalid") setError("That code didn’t work. Get a new code in Settings.");
      else if (result === "limited") setError("Too many tries. Wait a minute and try again.");
      else if (result === "unavailable") setError("Device sign-in is unavailable in this build.");
    } catch {
      setError("Couldn’t reach Chitti. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView
      style={{ backgroundColor: c.bg }}
      contentContainerStyle={{
        paddingTop: insets.top + 8,
        paddingBottom: insets.bottom + 16,
        paddingHorizontal: 16,
        gap: 28,
      }}
      keyboardShouldPersistTaps="handled"
    >
      <T v="head">Connect to Chitti</T>
      <Section title="Device code">
        <T>On a device connected through Tailscale, open Settings → Devices → Add a device.</T>
        <TextInput
          accessibilityLabel="Device code"
          autoCapitalize="characters"
          autoCorrect={false}
          autoComplete="off"
          secureTextEntry
          maxLength={64}
          editable={!busy}
          value={code}
          onChangeText={setCode}
          onSubmitEditing={connect}
          style={[
            TYPE.body,
            { minHeight: 48, borderRadius: 14, backgroundColor: c.bubble, paddingHorizontal: 16, color: c.ink },
          ]}
        />
        <Button title={busy ? "Connecting…" : "Connect"} onPress={connect} disabled={busy || !code.trim()} primary />
        {error ? <T v="meta">{error}</T> : null}
      </Section>
      <Button title="Use Tailscale" onPress={() => switchServer(tailscaleServer)} disabled={busy} />
    </ScrollView>
  );
}

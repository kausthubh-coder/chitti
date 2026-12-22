import { ELEVENLABS_KEY_SETUP } from "@chitti/core/callRunning.logic";
import { router } from "expo-router";
import { X } from "lucide-react-native";
import { useEffect, useState } from "react";
import { AppState, Linking, Pressable, TextInput, View } from "react-native";
import { Sheet } from "../features/sheet/Sheet";
import { postPrivate } from "../lib/store";
import { TYPE, useTheme } from "../lib/theme";
import { Button, T } from "../ui/kit";

export default function ElevenLabsKey() {
  const { c } = useTheme();
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (s) => {
      if (s !== "active") setKey("");
    });
    return () => subscription.remove();
  }, []);
  const save = async () => {
    const body = { key };
    setKey("");
    setBusy(true);
    setError(null);
    const failed = await postPrivate("/api/calls/key", body, "Couldn't save the key. Try again.");
    setBusy(false);
    if (failed) setError(failed);
    else router.back();
  };
  return (
    <Sheet
      footer={
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <T v="meta" color={c.ink3} style={{ flex: 1 }}>
            Kept in the Mac's keychain.
          </T>
          <Button primary title={busy ? "Checking…" : "Save"} disabled={busy || !key.trim()} onPress={save} />
        </View>
      }
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <T v="title" style={{ flex: 1 }}>
          ElevenLabs key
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
      <View style={{ gap: 8 }}>
        {ELEVENLABS_KEY_SETUP.steps.map((step, index) => (
          <View key={step} style={{ flexDirection: "row", gap: 10 }}>
            <T color={c.ink3}>{index + 1}.</T>
            <T style={{ flex: 1 }}>{step}</T>
          </View>
        ))}
      </View>
      <Button title="Open ElevenLabs" onPress={() => Linking.openURL(ELEVENLABS_KEY_SETUP.url)} />
      <View style={{ gap: 6 }}>
        <T v="cap" color={c.ink3}>
          API key
        </T>
        <TextInput
          style={[
            TYPE.body,
            { minHeight: 48, borderRadius: 14, backgroundColor: c.bubble, paddingHorizontal: 16, color: c.ink },
          ]}
          value={key}
          onChangeText={setKey}
          accessibilityLabel="API key"
          placeholder="sk_…"
          placeholderTextColor={c.ink3}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          maxLength={200}
        />
      </View>
      {error ? <T color={c.need}>{error}</T> : null}
    </Sheet>
  );
}

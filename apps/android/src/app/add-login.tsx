import { router } from "expo-router";
import { Eye, EyeOff, X } from "lucide-react-native";
import { useEffect, useState } from "react";
import { AppState, Pressable, TextInput, View } from "react-native";
import { Sheet } from "../features/sheet/Sheet";
import { getServer, refreshApi } from "../lib/store";
import { TYPE, useTheme } from "../lib/theme";
import { Button, T } from "../ui/kit";

async function saveLogin(body: { host: string; username: string; password: string; authenticator: string }) {
  try {
    const response = await fetch(`${getServer()}/api/logins`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-chitti": "1" },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    const result = (await response.json()) as { ok: boolean; error?: string };
    return result.ok ? null : (result.error ?? "Couldn't save the login. Try again.");
  } catch {
    return "Couldn't reach Chitti. Your form was cleared. Try again.";
  }
}

export default function AddLogin() {
  const { c } = useTheme();
  const [host, setHost] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [authenticator, setAuthenticator] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clearSecrets = () => {
    setUsername("");
    setPassword("");
    setAuthenticator("");
    setShow(false);
  };
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (s) => {
      if (s !== "active") {
        setUsername("");
        setPassword("");
        setAuthenticator("");
        setShow(false);
      }
    });
    return () => subscription.remove();
  }, []);
  const submit = async () => {
    const body = { host, username, password, authenticator };
    clearSecrets();
    setBusy(true);
    setError(null);
    const failed = await saveLogin(body);
    setBusy(false);
    if (failed) setError(failed);
    else {
      refreshApi();
      router.back();
    }
  };
  const field = [
    TYPE.body,
    { minHeight: 48, borderRadius: 14, backgroundColor: c.bubble, paddingHorizontal: 16, color: c.ink },
  ];
  return (
    <Sheet
      footer={
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <T v="meta" color={c.ink3} style={{ flex: 1 }}>
            Saved to the agent vault. Bots never see it, and each one asks you before using it.
          </T>
          <Button
            primary
            title={busy ? "Saving…" : "Save"}
            disabled={busy || !host.trim() || !username || !password}
            onPress={submit}
          />
        </View>
      }
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <T v="title" style={{ flex: 1 }}>
          Add a login
        </T>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close"
          hitSlop={8}
          onPress={() => {
            clearSecrets();
            router.back();
          }}
          style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}
        >
          <X size={22} color={c.ink3} />
        </Pressable>
      </View>
      <View style={{ gap: 6 }}>
        <T v="cap" color={c.ink3}>
          Website
        </T>
        <TextInput
          style={field}
          value={host}
          onChangeText={setHost}
          accessibilityLabel="Website"
          placeholder="github.com"
          placeholderTextColor={c.ink3}
          keyboardType="url"
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          autoFocus
          maxLength={2048}
        />
      </View>
      <View style={{ gap: 6 }}>
        <T v="cap" color={c.ink3}>
          Email or username
        </T>
        <TextInput
          style={field}
          value={username}
          onChangeText={setUsername}
          accessibilityLabel="Email or username"
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          maxLength={1024}
        />
      </View>
      <View style={{ gap: 6 }}>
        <T v="cap" color={c.ink3}>
          Password
        </T>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <TextInput
            style={[...field, { flex: 1 }]}
            value={password}
            onChangeText={setPassword}
            accessibilityLabel="Password"
            secureTextEntry={!show}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            maxLength={4096}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={show ? "Hide password" : "Show password"}
            onPress={() => setShow(!show)}
            style={({ pressed }) => ({
              width: 48,
              minHeight: 48,
              borderRadius: 14,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: pressed ? c.bubble : c.field,
            })}
          >
            {show ? <EyeOff size={20} color={c.ink2} /> : <Eye size={20} color={c.ink2} />}
          </Pressable>
        </View>
      </View>
      <View style={{ gap: 6 }}>
        <T v="cap" color={c.ink3}>
          Authenticator setup key (optional)
        </T>
        <TextInput
          style={field}
          value={authenticator}
          onChangeText={setAuthenticator}
          accessibilityLabel="Authenticator setup key (optional)"
          placeholder="From the site's 2FA page"
          placeholderTextColor={c.ink3}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          maxLength={2048}
        />
      </View>
      {error ? <T color={c.need}>{error}</T> : null}
    </Sheet>
  );
}

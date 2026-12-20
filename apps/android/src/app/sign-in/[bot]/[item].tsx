import { router, useLocalSearchParams } from "expo-router";
import { Eye, EyeOff, X } from "lucide-react-native";
import { useEffect, useState } from "react";
import { AppState, Pressable, TextInput, View } from "react-native";
import { sendSecret } from "../../../features/chat/SignInCard";
import { Sheet } from "../../../features/sheet/Sheet";
import { useChitti } from "../../../lib/store";
import { TYPE, useTheme } from "../../../lib/theme";
import { GlassSwitch } from "../../../ui/Glass";
import { Button, T } from "../../../ui/kit";

export default function SignIn() {
  const { bot, item } = useLocalSearchParams<{ bot: string; item: string }>();
  const { state, status } = useChitti();
  const { c } = useTheme();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [authenticator, setAuthenticator] = useState("");
  const [save, setSave] = useState(false);
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const entry = state.bots[bot]?.items.find((i) => i.id === item);
  const card = entry?.kind === "card" && !entry.answer && entry.card.type === "login" ? entry.card : null;
  const clear = () => {
    setUsername("");
    setPassword("");
    setAuthenticator("");
    setSave(false);
    setShow(false);
  };
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (s) => {
      if (s !== "active") {
        setUsername("");
        setPassword("");
        setAuthenticator("");
        setSave(false);
        setShow(false);
      }
    });
    return () => subscription.remove();
  }, []);
  useEffect(() => {
    if (status === "online" && !card) router.back();
  }, [status, card]);
  if (!card)
    return (
      <Sheet>
        <T>This sign-in card is no longer open.</T>
      </Sheet>
    );
  const submit = async () => {
    const body = { type: "login", botId: bot, itemId: item, username, password, authenticator, save };
    clear();
    setBusy(true);
    setError(null);
    setError(await sendSecret(body));
    setBusy(false);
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
            Never shown to the bot. Only typed on {card.host}.
          </T>
          <Button
            primary
            title={busy ? "Signing in…" : "Sign in"}
            disabled={busy || !username || !password}
            onPress={submit}
          />
        </View>
      }
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <T v="title" style={{ flex: 1 }}>
          Sign in to {card.site}
        </T>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close"
          hitSlop={8}
          onPress={() => {
            clear();
            router.back();
          }}
          style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}
        >
          <X size={22} color={c.ink3} />
        </Pressable>
      </View>
      {card.reason ? <T color={c.ink2}>{card.reason}</T> : null}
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
          autoFocus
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
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 44 }}>
        <GlassSwitch
          on={save}
          label="Save to 1Password (agent vault)"
          onChange={(on) => {
            setSave(on);
            if (!on) setAuthenticator("");
          }}
        />
        <T style={{ flex: 1 }}>Save to 1Password (agent vault)</T>
      </View>
      {save ? (
        <>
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
          <T v="meta" color={c.ink2}>
            I’ll ask before using this login for another sign-in.
          </T>
        </>
      ) : (
        <T v="meta" color={c.ink2}>
          Use these details for this sign-in only.
        </T>
      )}
      {error ? <T color={c.need}>{error}</T> : null}
    </Sheet>
  );
}

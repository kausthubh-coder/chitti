import { nameOf } from "@chitti/core/bots.logic";
import type { CardAnswer, ChatItemOf } from "@chitti/core/protocol";
import { router } from "expo-router";
import { KeyRound } from "lucide-react-native";
import { useState } from "react";
import { TextInput, View } from "react-native";
import { fetchChitti, useChitti } from "../../lib/store";
import { TYPE, useTheme } from "../../lib/theme";
import { Button, T, useCardFrame } from "../../ui/kit";
import { screens } from "../screen/screenStore";

type CardItem = ChatItemOf<"card">;

export async function sendSecret(body: Record<string, unknown>): Promise<string | null> {
  try {
    const response = await fetchChitti("/api/sign-in/secret", {
      method: "POST",
      headers: { "content-type": "application/json", "x-chitti": "1" },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    const result = (await response.json()) as { ok: boolean; error?: string };
    return result.ok ? null : (result.error ?? "Couldn't sign in. Try again.");
  } catch {
    return "Couldn't reach Chitti. Your form was cleared. Try again.";
  }
}

function CodeCard({ item }: { item: CardItem }) {
  const { c } = useTheme();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const card = item.card;
  if (card.type !== "login-code") return null;
  const submit = async () => {
    const entered = code;
    setCode("");
    setBusy(true);
    setError(null);
    setError(await sendSecret({ type: "code", botId: item.botId, itemId: item.id, code: entered }));
    setBusy(false);
  };
  return (
    <>
      <T v="sub">{card.sentTo ? `${card.site} sent you a code` : `Enter the code for ${card.site}`}</T>
      {card.reason ? <T color={c.ink2}>{card.reason}</T> : null}
      <View style={{ gap: 6 }}>
        <T v="cap" color={c.ink3}>
          {card.sentTo ? `Sent to ${card.sentTo}` : "Code from your phone or authenticator"}
        </T>
        <TextInput
          style={[
            TYPE.body,
            { minHeight: 48, borderRadius: 14, backgroundColor: c.field, paddingHorizontal: 16, color: c.ink },
          ]}
          value={code}
          onChangeText={setCode}
          accessibilityLabel={card.sentTo ? `Sent to ${card.sentTo}` : "Code from your phone or authenticator"}
          placeholder="6-digit code"
          placeholderTextColor={c.ink3}
          keyboardType="number-pad"
          autoComplete="sms-otp"
          textContentType="oneTimeCode"
          maxLength={20}
          onSubmitEditing={submit}
        />
      </View>
      {error ? <T color={c.need}>{error}</T> : null}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <T v="meta" color={c.ink3} style={{ flex: 1 }}>
          Typed on {card.host}. The bot never sees it.
        </T>
        <Button primary title={busy ? "Entering…" : "Enter"} disabled={busy || !code} onPress={submit} />
      </View>
    </>
  );
}

export function SignInCard({
  item,
  busy,
  error,
  answer,
  wide,
}: {
  item: CardItem;
  busy: string | null;
  error: string | null;
  answer: (key: string, value: CardAnswer) => Promise<void>;
  wide: boolean;
}) {
  const { c } = useTheme();
  const frame = useCardFrame();
  const { state } = useChitti();
  const card = item.card;
  const box = {
    alignSelf: "flex-start" as const,
    width: wide ? ("100%" as const) : ("92%" as const),
    gap: 12,
    ...frame,
  };
  const take = () => void screens.take(item.botId, item.id);
  const err = error ? (
    <T v="meta" color={c.need}>
      {error}
    </T>
  ) : null;
  if (card.type === "login")
    return (
      <View style={{ gap: 6 }}>
        <View
          style={{
            alignSelf: "flex-start",
            maxWidth: "88%",
            paddingHorizontal: 16,
            paddingVertical: 10,
            borderRadius: 22,
            backgroundColor: c.bubble,
          }}
        >
          <T>{card.reason ?? `I need to sign in to ${card.site}.`} Only you can enter your login.</T>
        </View>
        <View style={[box, { flexDirection: "row", alignItems: "center", padding: 12, paddingLeft: 14 }]}>
          <View
            style={{
              width: 38,
              height: 38,
              borderRadius: 11,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: c.field,
              borderWidth: 1,
              borderColor: c.line2,
            }}
          >
            <KeyRound size={18} color={c.ink2} strokeWidth={1.75} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <T v="sub">Sign in to {card.site}</T>
            <T v="meta" color={c.ink3}>
              {card.host} · opens a secure form
            </T>
          </View>
          <Button
            primary
            title="Open"
            onPress={() =>
              router.push({ pathname: "/sign-in/[bot]/[item]", params: { bot: item.botId, item: item.id } })
            }
          />
        </View>
      </View>
    );
  if (card.type === "login-code")
    return (
      <View style={box}>
        <CodeCard item={item} />
      </View>
    );
  if (card.type === "login-phone")
    return (
      <View style={box}>
        <T v="sub">Approve on your phone</T>
        <T color={c.ink2}>Approve the sign-in for {card.host} on your phone.</T>
        {card.reason ? <T color={c.ink2}>{card.reason}</T> : null}
        {card.number ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <T color={c.ink2}>If it asks for a number, type this one:</T>
            <View
              style={{
                minWidth: 34,
                height: 34,
                borderRadius: 9,
                paddingHorizontal: 8,
                justifyContent: "center",
                backgroundColor: c.field,
              }}
            >
              <T v="sub" style={{ textAlign: "center", fontVariant: ["tabular-nums"], letterSpacing: 1 }}>
                {card.number}
              </T>
            </View>
          </View>
        ) : null}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <T v="meta" color={c.ink3} style={{ flex: 1 }}>
            Clears by itself once you approve.
          </T>
          <Button title="Take over" onPress={take} />
        </View>
      </View>
    );
  if (card.type === "login-permission")
    return (
      <View style={box}>
        <T v="sub">
          Let "{nameOf(state, item.botId)}" use your {card.site} login?
        </T>
        <T color={c.ink2}>{card.owner ? `It was saved by "${card.owner}".` : `It's saved for ${card.host}.`}</T>
        {card.reason ? <T color={c.ink2}>"{card.reason}"</T> : null}
        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
          {(["no", "once", "always"] as const).map((decision) => (
            <Button
              key={decision}
              title={decision === "no" ? "No" : decision === "once" ? "Once" : "Always"}
              primary={decision === "always"}
              disabled={Boolean(busy)}
              onPress={() => answer(decision, { type: "login-permission", decision })}
            />
          ))}
        </View>
        {err}
      </View>
    );
  return null;
}

import { nameOf } from "@chitti/core/bots.logic";
import type { CardAnswer, ChatItemOf, LoginChoices } from "@chitti/core/protocol";
import { router } from "expo-router";
import { KeyRound } from "lucide-react-native";
import { useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import { fetchChitti, useApiResult, useChitti } from "../../lib/store";
import { TYPE, useTheme } from "../../lib/theme";
import { Button, T, useCardFrame } from "../../ui/kit";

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

function CodeCard({ item, busy: pending, answer }: Pick<Parameters<typeof SignInCard>[0], "item" | "busy" | "answer">) {
  const { c } = useTheme();
  const [code, setCode] = useState("");
  const [submitting, setBusy] = useState(false);
  const busy = submitting || !!pending;
  const [error, setError] = useState<string | null>(null);
  const card = item.card;
  if (card.type !== "login-code") return null;
  const submit = async () => {
    if (busy || !code) return;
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
          secureTextEntry
          autoCorrect={false}
          autoCapitalize="none"
          keyboardType="number-pad"
          autoComplete="sms-otp"
          textContentType="oneTimeCode"
          maxLength={20}
          onSubmitEditing={submit}
        />
      </View>
      {error ? <T color={c.need}>{error}</T> : null}
      <T v="meta" color={c.ink3}>
        Typed on {card.host}. The bot never sees it.
      </T>
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Button title="Not now" disabled={busy} onPress={() => answer("dismiss", { type: "dismissed" })} />
        <Button primary title={submitting ? "Entering…" : "Enter"} disabled={busy || !code} onPress={submit} />
      </View>
    </>
  );
}

export function SignInCard({
  take,
  item,
  busy,
  error,
  answer,
  wide,
}: {
  item: CardItem;
  take: () => void;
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
  const err = error ? (
    <T v="meta" color={c.need}>
      {error}
    </T>
  ) : null;
  const dismiss = <Button title="Not now" disabled={!!busy} onPress={() => answer("dismiss", { type: "dismissed" })} />;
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
        <View style={box}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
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
          </View>
          {err}
          <View style={{ flexDirection: "row", gap: 8 }}>
            {dismiss}
            <Button
              primary
              disabled={!!busy}
              title="Open"
              onPress={() =>
                router.push({ pathname: "/sign-in/[bot]/[item]", params: { bot: item.botId, item: item.id } })
              }
            />
          </View>
        </View>
      </View>
    );
  if (card.type === "login-code")
    return (
      <View style={box}>
        <CodeCard item={item} busy={busy} answer={answer} />
        {err}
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
        <T v="meta" color={c.ink3}>
          This card closes when the page moves on.
        </T>
        {err}
        <View style={{ flexDirection: "row", gap: 8 }}>
          {dismiss}
          <Button title="Take over" disabled={!!busy} onPress={take} />
        </View>
      </View>
    );
  if (card.type === "login-permission" && card.choices)
    return (
      <View style={box}>
        <LoginPicker key={item.id} item={item} busy={busy} answer={answer} />
        {err}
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
          {(item.fromThread ? (["no", "once"] as const) : (["no", "once", "always"] as const)).map((decision) => (
            <Button
              key={decision}
              title={
                decision === "no" ? "No" : decision === "once" ? (item.fromThread ? "Allow once" : "Once") : "Always"
              }
              primary={decision === (item.fromThread ? "once" : "always")}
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

function LoginPicker({ item, busy, answer }: Pick<Parameters<typeof SignInCard>[0], "item" | "busy" | "answer">) {
  const { c } = useTheme();
  const { state } = useChitti();
  const { data, failed, retry } = useApiResult<LoginChoices>(
    `/api/sign-in/choices?card=${encodeURIComponent(item.id)}`,
  );
  const [choice, select] = useState("");
  const card = item.card;
  if (card.type !== "login-permission") return null;
  const selected = data?.some((login) => login.ref === choice);
  return (
    <>
      <T v="sub">Choose a login for {card.host}</T>
      {card.reason && <T color={c.ink2}>{card.reason}</T>}
      {failed ? (
        <Button title="Retry loading logins" onPress={retry} />
      ) : !data ? (
        <T color={c.ink2}>Loading logins…</T>
      ) : !data.length ? (
        <T color={c.ink2}>No logins are available for this request.</T>
      ) : (
        <View style={{ backgroundColor: c.field, borderRadius: 14 }}>
          {data.map(({ ref, title, account }, index) => (
            <Pressable
              key={ref}
              accessibilityRole="radio"
              accessibilityState={{ checked: choice === ref }}
              disabled={!!busy}
              onPress={() => select(ref)}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 12,
                padding: 12,
                minHeight: 48,
                borderTopWidth: index ? 1 : 0,
                borderColor: c.line2,
              }}
            >
              <View
                style={{
                  width: 18,
                  height: 18,
                  borderRadius: 9,
                  borderColor: choice === ref ? c.ink : c.ink3,
                  borderWidth: choice === ref ? 6 : 1,
                }}
              />
              <View style={{ flex: 1 }}>
                <T>{title}</T>
                {account && account !== title && (
                  <T v="meta" color={c.ink2}>
                    {account}
                  </T>
                )}
              </View>
            </Pressable>
          ))}
        </View>
      )}
      <T v="meta" color={c.ink2}>
        Chitti will use this login once for {nameOf(state, item.botId)}. The password stays out of chat.
      </T>
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Button
          title="No"
          disabled={!!busy}
          onPress={() => answer("no", { type: "login-permission", decision: "no" })}
        />
        <Button
          primary
          title="Use once"
          disabled={!!busy || failed || !selected}
          onPress={() => answer("once", { type: "login-permission", decision: "once", choice })}
        />
      </View>
    </>
  );
}

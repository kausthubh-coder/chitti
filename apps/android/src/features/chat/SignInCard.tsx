import { nameOf } from "@chitti/core/bots.logic";
import type { CardAnswer, ChatItemOf, LoginChoices } from "@chitti/core/protocol";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { useApiResult, useChitti } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { Button, T, useCardFrame } from "../../ui/kit";

type CardItem = ChatItemOf<"card">;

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
  const err = error ? (
    <T v="meta" color={c.need}>
      {error}
    </T>
  ) : null;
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
  const thing = card.saved ?? "login";
  const onceOnly = Boolean(item.fromThread || card.saved);
  return (
    <>
      <T v="sub">
        Choose a {thing} for {card.host}
      </T>
      {card.reason && <T color={c.ink2}>{card.reason}</T>}
      {card.frames && <T color={c.ink2}>The card form on this page is from {card.frames.join(" and ")}.</T>}
      {failed ? (
        <Button title={`Retry loading ${thing}s`} onPress={retry} />
      ) : !data ? (
        <T color={c.ink2}>Loading {thing}s…</T>
      ) : !data.length ? (
        <T color={c.ink2}>No {thing}s are available for this request.</T>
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
                    {card.saved ? `Ends in ${account}` : account}
                  </T>
                )}
              </View>
            </Pressable>
          ))}
        </View>
      )}
      <T v="meta" color={c.ink2}>
        {card.saved
          ? "Chitti fills in the card you pick, this time only. The bot won't see the number. It asks you again before it pays."
          : item.fromThread
            ? "The login you pick is used for this sign-in only."
            : `Always lets ${nameOf(state, item.botId)} use the login you pick on ${card.host} from now on.`}
      </T>
      <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
        <Button
          title="No"
          disabled={!!busy}
          onPress={() => answer("no", { type: "login-permission", decision: "no" })}
        />
        {(onceOnly ? (["once"] as const) : (["once", "always"] as const)).map((decision) => (
          <Button
            key={decision}
            title={decision === "once" ? "Once" : "Always"}
            primary={decision === (onceOnly ? "once" : "always")}
            disabled={!!busy || failed || !selected}
            onPress={() => answer(decision, { type: "login-permission", decision, choice })}
          />
        ))}
      </View>
    </>
  );
}

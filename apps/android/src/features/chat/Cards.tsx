import { nameOf } from "@chitti/core/bots.logic";
import { needsFingerprint } from "@chitti/core/chat.logic";
import { phonePlugin } from "@chitti/core/phone.logic";
import type { CardAnswer, ChatItemOf } from "@chitti/core/protocol";
import * as LocalAuthentication from "expo-local-authentication";
import { router } from "expo-router";
import { Hand, Shield, Smartphone } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Image, Linking, Pressable, ScrollView, View } from "react-native";
import { feel } from "../../lib/haptics";
import { getClient, getServer, useChitti } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { Button, T } from "../../ui/kit";
import { Markdown } from "../../ui/Markdown";
import { BrowserPreview } from "../screen/BrowserPreview";

import { SignInCard } from "./SignInCard";

type CardItem = ChatItemOf<"card">;

export async function confirmWithFingerprint(reason: string) {
  const has = await LocalAuthentication.hasHardwareAsync().catch(() => false);
  const enrolled = has ? await LocalAuthentication.isEnrolledAsync().catch(() => false) : false;
  if (!enrolled) return true;
  const result = await LocalAuthentication.authenticateAsync({
    promptMessage: reason,
    cancelLabel: "Cancel",
    disableDeviceFallback: false,
  });
  return result.success;
}

function useAnswer(item: CardItem) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const answer = async (key: string, value: CardAnswer) => {
    feel.commit();
    setBusy(key);
    setError(null);
    const receipt = await getClient().send({ type: "card.answer", botId: item.botId, itemId: item.id, answer: value });
    setBusy(null);
    if (!receipt.ok) setError(receipt.error);
    else feel.success();
  };
  return { busy, error, answer };
}

export function LiveScreen({
  label,
  onPress,
  botId,
  screen = "tab",
}: {
  label: string;
  onPress: () => void;
  botId?: string;
  screen?: "tab" | "desktop";
}) {
  const { c } = useTheme();
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 2000);
    return () => clearInterval(t);
  }, []);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Live screen: ${label.toLowerCase()}`}
      style={{ borderRadius: 14, overflow: "hidden", backgroundColor: c.sunken }}
    >
      {screen === "tab" && botId ? (
        <BrowserPreview botId={botId} />
      ) : (
        <Image
          source={{ uri: `${getServer()}/api/screen.jpg?t=${tick}` }}
          style={{ width: "100%", aspectRatio: 16 / 10 }}
          resizeMode="cover"
          fadeDuration={0}
        />
      )}
      <View
        style={{
          position: "absolute",
          left: 10,
          top: 10,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          height: 24,
          paddingHorizontal: 9,
          borderRadius: 12,
          backgroundColor: "rgba(20,18,16,0.78)",
        }}
      >
        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: "#e5484d" }} />
        <T v="cap" color="#f7f6f3">
          Live
        </T>
      </View>
      <View
        style={{
          position: "absolute",
          right: 10,
          bottom: 10,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          height: 32,
          paddingHorizontal: 12,
          borderRadius: 16,
          backgroundColor: "rgba(20,18,16,0.82)",
        }}
      >
        <Hand size={15} color="#f7f6f3" strokeWidth={1.75} />
        <T v="cap" color="#f7f6f3">
          {label}
        </T>
      </View>
    </Pressable>
  );
}

export function Card({ item, working, wide = false }: { item: CardItem; working: boolean; wide?: boolean }) {
  const { c } = useTheme();
  const { busy, error, answer } = useAnswer(item);
  const { state } = useChitti();
  const card = item.card;
  const box = {
    alignSelf: "flex-start" as const,
    width: wide ? ("100%" as const) : ("92%" as const),
    padding: 14,
    gap: 12,
    borderRadius: 22,
    backgroundColor: c.bubble,
  };
  const err = error ? (
    <T v="meta" color={c.need}>
      {error}
    </T>
  ) : null;
  if (card.type === "watch") {
    if (!working) return null;
    return (
      <View style={box}>
        <LiveScreen
          botId={item.botId}
          screen={card.screen}
          label="Watch"
          onPress={() =>
            router.push({ pathname: "/screen/[id]", params: { id: item.botId, mode: "watch", screen: card.screen } })
          }
        />
        <T color={c.ink2}>{card.note}</T>
      </View>
    );
  }
  if (item.answer) return null;
  if (
    card.type === "login" ||
    card.type === "login-code" ||
    card.type === "login-phone" ||
    card.type === "login-permission"
  )
    return <SignInCard item={item} busy={busy} error={error} answer={answer} wide={wide} />;
  if (card.type === "question")
    return (
      <View style={box}>
        <T v="sub">{card.prompt}</T>
        <View
          style={{
            borderRadius: 14,
            backgroundColor: c.bubble2,
            borderWidth: 1,
            borderColor: c.line,
            overflow: "hidden",
          }}
        >
          {card.options.map((o, i) => (
            <Pressable
              key={o.key}
              disabled={Boolean(busy)}
              onPress={() => answer(o.key, { type: "option", key: o.key })}
              android_ripple={{ color: c.select }}
              accessibilityRole="button"
              accessibilityLabel={`${o.key}. ${o.label}`}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 12,
                minHeight: 50,
                paddingHorizontal: 14,
                borderTopWidth: i ? 1 : 0,
                borderTopColor: c.line,
              }}
            >
              <View
                style={{
                  width: 26,
                  height: 26,
                  borderRadius: 8,
                  backgroundColor: c.bubble,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <T v="cap" color={c.ink3}>
                  {o.key}
                </T>
              </View>
              <T style={{ flex: 1 }}>{o.label}</T>
            </Pressable>
          ))}
        </View>
        {err}
      </View>
    );
  if (card.type === "approval")
    return (
      <View style={box}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Shield size={15} color={c.need} strokeWidth={1.75} />
          <T v="cap" color={c.need}>
            {card.action === "pay"
              ? "Approve to pay"
              : card.action === "submit"
                ? "Approve to submit"
                : card.action === "send"
                  ? "Approve to send"
                  : "Approve"}
          </T>
        </View>
        <T v="sub">{card.title}</T>
        {card.rows.length ? (
          <View
            style={{
              borderRadius: 14,
              backgroundColor: c.bubble2,
              borderWidth: 1,
              borderColor: c.line,
              padding: 14,
              gap: 6,
            }}
          >
            {card.rows.map(([k, v]) => (
              <View key={k} style={{ flexDirection: "row", gap: 10 }}>
                <T color={c.ink3} style={{ width: 76, fontSize: 15 }}>
                  {k}
                </T>
                <T style={{ flex: 1, fontSize: 15 }}>{v}</T>
              </View>
            ))}
          </View>
        ) : null}
        {card.preview ? (
          <ScrollView
            nestedScrollEnabled
            style={{
              maxHeight: 320,
              borderRadius: 14,
              backgroundColor: c.bubble2,
              borderWidth: 1,
              borderColor: c.line,
            }}
            contentContainerStyle={{ padding: 14, gap: 6 }}
          >
            <T color={c.ink3} style={{ fontSize: 13 }}>
              {card.action === "send" ? "What will be sent" : "What will be submitted"}
            </T>
            {card.action === "send" ? <T>{card.preview}</T> : <Markdown text={card.preview} color={c.ink} />}
          </ScrollView>
        ) : null}
        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
          <Button
            primary
            title={busy === "yes" ? "Approving…" : card.confirm}
            disabled={Boolean(busy)}
            onPress={async () => {
              if (!needsFingerprint(card) || (await confirmWithFingerprint(card.title)))
                answer("yes", { type: "approve" });
            }}
          />
          <Button title={card.decline} disabled={Boolean(busy)} onPress={() => answer("no", { type: "decline" })} />
        </View>
        {err}
      </View>
    );
  if (card.type === "phone-access")
    return (
      <View style={box}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Smartphone size={15} color={c.need} strokeWidth={1.75} />
          <T v="cap" color={c.need}>
            On this phone
          </T>
        </View>
        <T v="sub">
          Let "{nameOf(state, item.botId)}" use {phonePlugin(card.plugin)?.name ?? card.plugin}?
        </T>
        <T color={c.ink2}>It wants to {card.action}.</T>
        {card.reason ? <T color={c.ink2}>"{card.reason}"</T> : null}
        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
          {(["no", "once", "always"] as const).map((decision) => (
            <Button
              key={decision}
              title={decision === "no" ? "No" : decision === "once" ? "10 min" : "Always"}
              primary={decision === "always"}
              disabled={Boolean(busy)}
              onPress={() => answer(decision, { type: "access", decision })}
            />
          ))}
        </View>
        {err}
      </View>
    );
  const take = () =>
    router.push({
      pathname: "/screen/[id]",
      params: { id: item.botId, mode: "take", item: item.id, screen: card.screen },
    });
  return (
    <View style={box}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Hand size={15} color={c.need} strokeWidth={1.75} />
        <T v="cap" color={c.need}>
          Needs you
        </T>
      </View>
      <LiveScreen botId={item.botId} screen={card.screen} label="Take over" onPress={take} />
      <T color={c.ink2}>{card.reason}</T>
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Button primary title="Take over" onPress={take} />
        {card.link ? <Button title={card.link.label} onPress={() => Linking.openURL(card.link!.url)} /> : null}
        <Button
          title="I approved it"
          disabled={Boolean(busy)}
          onPress={() => answer("ok", { type: "handled", how: "approved-elsewhere", heldMs: 0 })}
        />
      </View>
      {err}
    </View>
  );
}

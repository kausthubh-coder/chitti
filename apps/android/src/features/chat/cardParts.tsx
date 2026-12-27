import type { CardAnswer, CardState, CustomTone } from "@chitti/core/protocol";
import type { Tokens } from "@chitti/core/tokens.gen";
import * as LocalAuthentication from "expo-local-authentication";
import { Check } from "lucide-react-native";
import { type ReactNode, useRef, useState } from "react";
import { ActivityIndicator, Pressable, type StyleProp, type TextStyle, View, type ViewStyle } from "react-native";
import { feel } from "../../lib/haptics";
import { getClient } from "../../lib/store";
import { FONTS, useTheme } from "../../lib/theme";
import { T } from "../../ui/kit";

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

export function useAnswer({ id, botId }: Pick<CardState, "id" | "botId">) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef(false);
  const answer = async (value: CardAnswer, then?: string) => {
    if (pending.current) return;
    pending.current = true;
    feel.commit();
    setBusy(true);
    setError(null);
    let receipt = await getClient().send({ type: "card.answer", botId, itemId: id, answer: value });
    if (receipt.ok && then) receipt = await getClient().send({ type: "chat.send", botId, text: then });
    pending.current = false;
    setBusy(false);
    if (!receipt.ok) setError(receipt.error);
    else feel.success();
  };
  return { busy, error, answer };
}

export function Quiet({ children, small = false, lines }: { children: ReactNode; small?: boolean; lines?: number }) {
  const { c } = useTheme();
  return (
    <T
      v={small ? "meta" : "body"}
      color={small ? c.ink3 : c.ink2}
      lines={lines}
      style={small ? undefined : { fontSize: 15, lineHeight: 21 }}
    >
      {children}
    </T>
  );
}

export function Detail({ children, color, style }: { children: ReactNode; color?: string; style?: TextStyle }) {
  const { c } = useTheme();
  return (
    <T color={color ?? c.ink2} style={[{ fontSize: 14, lineHeight: 20 }, style]}>
      {children}
    </T>
  );
}

export const toneColor = (tone: CustomTone, c: Tokens) =>
  ({ plain: c.ink, quiet: c.ink2, good: c.good, warn: c.need, bad: c.bad })[tone];

export function Badge({ word, tone }: { word: string; tone: CustomTone }) {
  const { c } = useTheme();
  const color = toneColor(tone, c);
  return (
    <View style={{ paddingHorizontal: 8, paddingVertical: 1, borderRadius: 10, backgroundColor: `${color}17` }}>
      <T v="cap" color={color} lines={1}>
        {word}
      </T>
    </View>
  );
}

export function Meter({
  label,
  text,
  share,
  tone = "plain",
  large = false,
}: {
  label: string;
  text?: string;
  share: number;
  tone?: CustomTone;
  large?: boolean;
}) {
  const { c } = useTheme();
  const size = large ? { fontSize: 15, lineHeight: 21 } : undefined;
  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 12 }}>
        <Detail color={large ? c.ink : undefined} style={{ flexShrink: 1, ...size }}>
          {label}
        </Detail>
        {text ? (
          <Detail color={c.ink} style={{ fontFamily: FONTS.medium, fontVariant: ["tabular-nums"], ...size }}>
            {text}
          </Detail>
        ) : null}
      </View>
      <View style={{ height: 6, borderRadius: 3, overflow: "hidden", backgroundColor: c.line }}>
        {share > 0 ? (
          <View
            style={{
              width: `${share * 100}%`,
              minWidth: 3,
              height: 6,
              borderRadius: 3,
              backgroundColor: toneColor(tone, c),
            }}
          />
        ) : null}
      </View>
    </View>
  );
}

export function Problem({ error }: { error: string | null }) {
  const { c } = useTheme();
  return error ? (
    <View accessibilityLiveRegion="assertive">
      <T color={c.need} style={{ fontFamily: FONTS.medium, fontSize: 15, lineHeight: 21 }}>
        {error}
      </T>
    </View>
  ) : null;
}

export function CardButton({
  title,
  yes = false,
  quiet = false,
  danger = false,
  busy = false,
  off = false,
  role = "button",
  style,
  onPress,
}: {
  title: string;
  yes?: boolean;
  quiet?: boolean;
  danger?: boolean;
  busy?: boolean;
  off?: boolean;
  role?: "button" | "link";
  style?: StyleProp<ViewStyle>;
  onPress?: () => void;
}) {
  const { c } = useTheme();
  const color = danger ? "#fff" : yes ? c.onMe : quiet ? c.ink2 : c.ink;
  return (
    <Pressable
      disabled={busy || off}
      onPress={() => {
        feel.toggle();
        onPress?.();
      }}
      accessibilityRole={role}
      accessibilityLabel={title}
      accessibilityState={{ disabled: off, busy }}
      hitSlop={{ top: 5, bottom: 5, left: 4, right: 4 }}
      style={({ pressed }) => [
        {
          minHeight: 34,
          paddingHorizontal: 15,
          paddingVertical: 7,
          borderRadius: 17,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 8,
          backgroundColor: danger ? c.decline : yes ? c.me : c.bubble2,
          opacity: off ? 0.4 : 1,
          transform: [{ scale: pressed ? 0.97 : 1 }],
        },
        quiet && { marginRight: "auto", paddingHorizontal: 0, backgroundColor: "transparent" },
        style,
      ]}
    >
      {busy ? <ActivityIndicator size={16} color={color} /> : null}
      <T color={color} style={{ fontFamily: FONTS.semibold, fontSize: 14, lineHeight: 20, textAlign: "center" }}>
        {title}
      </T>
    </Pressable>
  );
}

export const ButtonRow = ({ children }: { children: ReactNode }) => (
  <View
    style={{
      flexDirection: "row",
      flexWrap: "wrap",
      justifyContent: "flex-end",
      columnGap: 8,
      rowGap: 10,
      marginTop: 4,
    }}
  >
    {children}
  </View>
);

export function Buttons({
  no,
  yes,
  busy = false,
  off = false,
  danger = false,
  edit,
  onNo,
  onYes,
}: {
  no?: string;
  yes: string;
  edit?: (() => void) | null;
  busy?: boolean;
  off?: boolean;
  danger?: boolean;
  onNo?: () => void;
  onYes: () => void;
}) {
  return (
    <ButtonRow>
      {no && !busy ? <CardButton title={no} quiet={Boolean(edit)} onPress={onNo} /> : null}
      {edit && !busy ? <CardButton title="Edit" onPress={edit} /> : null}
      <CardButton yes title={yes} busy={busy} off={off} danger={danger} onPress={onYes} />
    </ButtonRow>
  );
}

export function More({
  children,
  left = false,
  off = false,
  expanded,
  onPress,
}: {
  children: string;
  left?: boolean;
  expanded?: boolean;
  off?: boolean;
  onPress: () => void;
}) {
  const { c } = useTheme();
  return (
    <Pressable
      disabled={off}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ disabled: off, expanded }}
      hitSlop={{ top: 6, bottom: 10 }}
      style={({ pressed }) => ({ paddingVertical: 4, opacity: pressed ? 0.6 : 1 })}
    >
      <T v="cap" color={c.ink2} style={{ fontSize: 14, lineHeight: 20, textAlign: left ? "left" : "center" }}>
        {children}
      </T>
    </Pressable>
  );
}

export function Frame({ label, wide = false, children }: { label: string; wide?: boolean; children: ReactNode }) {
  const { c } = useTheme();
  return (
    <View
      accessibilityLabel={label}
      style={{
        alignSelf: "flex-start",
        width: wide ? "100%" : "92%",
        maxWidth: 420,
        marginTop: 6,
        padding: 14,
        gap: 10,
        borderRadius: 18,
        backgroundColor: c.card,
        borderWidth: 1,
        borderColor: c.line,
      }}
    >
      {children}
    </View>
  );
}

export function Choice({
  mark,
  title,
  facts = [],
  note,
  on = false,
  first = false,
  role = "radio",
  off = false,
  quiet = false,
  onPress,
}: {
  mark: string;
  title: string;
  facts?: readonly string[];
  note?: string | null;
  on?: boolean;
  first?: boolean;
  role?: "radio" | "checkbox" | "button";
  off?: boolean;
  quiet?: boolean;
  onPress: () => void;
}) {
  const { c } = useTheme();
  return (
    <Pressable
      disabled={off}
      onPress={() => {
        feel.toggle();
        onPress();
      }}
      android_ripple={{ color: c.select }}
      accessibilityRole={role}
      accessibilityLabel={[title, ...facts, note].filter(Boolean).join(". ")}
      accessibilityState={role === "button" ? { disabled: off } : { checked: on, disabled: off }}
      style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48, paddingHorizontal: 14 }}
    >
      <View
        style={{
          width: 26,
          height: 26,
          borderRadius: 9,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: on ? c.me : c.bubble2,
        }}
      >
        {on ? (
          <Check size={15} color={c.onMe} strokeWidth={2.2} />
        ) : (
          <T v="cap" color={c.ink3} style={{ fontFamily: FONTS.semibold }}>
            {mark}
          </T>
        )}
      </View>
      <View
        style={{
          flex: 1,
          alignSelf: "stretch",
          justifyContent: "center",
          paddingVertical: 10,
          borderTopWidth: first ? 0 : 1,
          borderTopColor: c.line,
        }}
      >
        <T color={quiet ? c.ink3 : c.ink} style={{ fontSize: 15, lineHeight: 21 }}>
          {title}
        </T>
        {facts.length ? (
          <Detail color={c.ink} style={{ fontVariant: ["tabular-nums"] }}>
            {facts.join(" · ")}
          </Detail>
        ) : null}
        {note ? <Detail>{note}</Detail> : null}
      </View>
    </Pressable>
  );
}

export const Choices = ({ label, last, children }: { label: string; last?: boolean; children: ReactNode }) => (
  <View
    accessibilityLabel={label}
    style={{
      marginHorizontal: -14,
      ...(last
        ? { marginBottom: -14, borderBottomLeftRadius: 17, borderBottomRightRadius: 17, overflow: "hidden" }
        : {}),
    }}
  >
    {children}
  </View>
);

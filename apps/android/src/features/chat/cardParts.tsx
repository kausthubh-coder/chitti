import { meetLink, shortLink } from "@chitti/core/approval.logic";
import type { CardAnswer, CardState } from "@chitti/core/protocol";
import * as LocalAuthentication from "expo-local-authentication";
import { Check } from "lucide-react-native";
import { type ReactNode, useRef, useState } from "react";
import { ActivityIndicator, Linking, Pressable, type StyleProp, View, type ViewStyle } from "react-native";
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
  danger = false,
  busy = false,
  off = false,
  style,
  onPress,
}: {
  title: string;
  yes?: boolean;
  danger?: boolean;
  busy?: boolean;
  off?: boolean;
  style?: StyleProp<ViewStyle>;
  onPress?: () => void;
}) {
  const { c } = useTheme();
  const color = danger ? "#fff" : yes ? c.onMe : c.ink;
  return (
    <Pressable
      disabled={busy || off}
      onPress={() => {
        feel.toggle();
        onPress?.();
      }}
      accessibilityRole="button"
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
  onNo,
  onYes,
}: {
  no?: string;
  yes: string;
  busy?: boolean;
  off?: boolean;
  danger?: boolean;
  onNo?: () => void;
  onYes: () => void;
}) {
  return (
    <ButtonRow>
      {no && !busy ? <CardButton title={no} onPress={onNo} /> : null}
      <CardButton yes title={yes} busy={busy} off={off} danger={danger} onPress={onYes} />
    </ButtonRow>
  );
}

export function More({
  children,
  left = false,
  off = false,
  onPress,
}: {
  children: string;
  left?: boolean;
  off?: boolean;
  onPress: () => void;
}) {
  const { c } = useTheme();
  return (
    <Pressable
      disabled={off}
      onPress={onPress}
      accessibilityRole="button"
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
  note,
  on = false,
  first = false,
  role = "radio",
  off = false,
  onPress,
}: {
  mark: string;
  title: string;
  note?: string | null;
  on?: boolean;
  first?: boolean;
  role?: "radio" | "checkbox" | "button";
  off?: boolean;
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
      accessibilityLabel={note ? `${title}. ${note}` : title}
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
        <T style={{ fontSize: 15, lineHeight: 21 }}>{title}</T>
        {note ? <Quiet small>{note}</Quiet> : null}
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

function RowValue({ value }: { value: string }) {
  const meet = meetLink(value);
  const link = meet ? { href: meet.href, text: `Google Meet, ${meet.code}` } : shortLink(value);
  return (
    <T
      style={{
        flex: 1,
        fontSize: 15,
        lineHeight: 21,
        textAlign: "right",
        textDecorationLine: link ? "underline" : "none",
      }}
    >
      {link ? (
        <T onPress={() => Linking.openURL(link.href)} style={{ fontSize: 15, lineHeight: 21 }}>
          {link.text}
        </T>
      ) : (
        value
      )}
    </T>
  );
}

export function Rows({ rows }: { rows: readonly (readonly [string, string])[] }) {
  const { c } = useTheme();
  return rows.length ? (
    <View style={{ gap: 4 }}>
      {rows.map(([label, value], i) => (
        <View key={`${label}-${i}`} style={{ flexDirection: "row", gap: 16 }}>
          <T color={c.ink3} style={{ maxWidth: "50%", fontSize: 15, lineHeight: 21 }}>
            {label}
          </T>
          <RowValue value={value} />
        </View>
      ))}
    </View>
  ) : null;
}

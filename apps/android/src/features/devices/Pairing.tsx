import type { AndroidDevicePairing, DeviceRoute } from "@chitti/core/protocol";
import { Check, CircleAlert, Globe, Network, Smartphone } from "lucide-react-native";
import { type ReactNode, useEffect } from "react";
import { ActivityIndicator, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path, Rect } from "react-native-svg";
import { FONTS, useTheme } from "../../lib/theme";
import { BlobFace } from "../../ui/Avatar";
import { Button, T } from "../../ui/kit";
import { matchLabel, routeName } from "./connect.logic";

export function MacMini({ size, color, strokeWidth = 1.6 }: { size: number; color: string; strokeWidth?: number }) {
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <Rect x={2.5} y={8} width={19} height={8} rx={2.6} />
      <Path d="M6.5 13h.01" />
      <Path d="M8 19h8" />
    </Svg>
  );
}

function Screen({ children, bottom }: { children: ReactNode; bottom: ReactNode }) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView
        contentContainerStyle={{ paddingTop: insets.top + 56, paddingHorizontal: 20, paddingBottom: 24 }}
        showsVerticalScrollIndicator={false}
      >
        {children}
      </ScrollView>
      <View style={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: Math.max(insets.bottom, 16) + 8 }}>
        {bottom}
      </View>
    </View>
  );
}

const TITLE = { fontFamily: FONTS.bold, fontSize: 26, lineHeight: 32, letterSpacing: -0.26 } as const;

function HostCard({ host, route, dim = false }: { host: string; route: DeviceRoute; dim?: boolean }) {
  const { c } = useTheme();
  const RouteIcon = route === "tailscale" ? Network : Globe;
  return (
    <View
      accessible
      accessibilityLabel={`${host}, through ${routeName(route)}`}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 14,
        padding: 16,
        borderRadius: 22,
        backgroundColor: c.sunken,
        marginTop: 22,
        opacity: dim ? 0.6 : 1,
      }}
    >
      <View
        style={{
          width: 52,
          height: 52,
          borderRadius: 16,
          backgroundColor: c.bg,
          borderWidth: 1,
          borderColor: c.line,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <MacMini size={28} color={c.ink} />
      </View>
      <View style={{ flex: 1 }}>
        <T v="sub" lines={2}>
          {host}
        </T>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2 }}>
          <RouteIcon size={16} color={c.ink2} strokeWidth={1.8} />
          <T color={c.ink2} style={{ fontSize: 14, lineHeight: 20 }}>
            Through {routeName(route)}
          </T>
        </View>
      </View>
    </View>
  );
}

function Step({ n, children }: { n: number; children: string }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", gap: 12 }}>
      <View
        style={{
          width: 22,
          height: 22,
          borderRadius: 11,
          backgroundColor: c.bubble,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <T v="cap" color={c.ink2} style={{ fontFamily: FONTS.semibold, lineHeight: 22 }}>
          {String(n)}
        </T>
      </View>
      <T color={c.ink2} style={{ flex: 1, fontSize: 15, lineHeight: 21 }}>
        {children}
      </T>
    </View>
  );
}

export function WaitingForApproval({
  pairing,
  phone,
  remaining,
  reachable,
  cancelling,
  onCancel,
}: {
  pairing: AndroidDevicePairing;
  phone: string;
  remaining: string | null;
  reachable: boolean;
  cancelling: boolean;
  onCancel: () => void;
}) {
  const { c } = useTheme();
  const number = matchLabel(pairing.match);
  const wait = !remaining
    ? "Checking the request…"
    : reachable
      ? `Waiting for you on the Mac · ${remaining}`
      : `Can't reach the Mac right now · ${remaining}`;
  return (
    <Screen
      bottom={
        <Button
          tall
          title={cancelling ? "Cancelling…" : "Cancel"}
          disabled={cancelling}
          onPress={onCancel}
          style={{ backgroundColor: c.bg }}
        />
      }
    >
      <T style={TITLE}>Approve this phone on your Mac</T>
      <T color={c.ink2} style={{ fontSize: 15, lineHeight: 21, marginTop: 4 }}>
        Check that the number matches, then approve it there.
      </T>
      <HostCard host={pairing.host} route={pairing.route} />
      <T
        color={c.ink3}
        style={{ fontFamily: FONTS.semibold, fontSize: 13, lineHeight: 18, letterSpacing: 0.4, marginTop: 30 }}
      >
        NUMBER
      </T>
      <View accessible accessibilityLabel={`Number ${pairing.match.split("").join(" ")}`}>
        <T
          style={{
            fontFamily: FONTS.bold,
            fontSize: 52,
            lineHeight: 60,
            letterSpacing: 2,
            fontVariant: ["tabular-nums"],
            marginTop: 6,
          }}
        >
          {number}
        </T>
      </View>
      <View
        accessibilityLiveRegion="polite"
        style={{ flexDirection: "row", alignItems: "center", gap: 10, marginTop: 18 }}
      >
        {reachable ? (
          <ActivityIndicator size={18} color={c.ink} />
        ) : (
          <CircleAlert size={18} color={c.need} strokeWidth={2} />
        )}
        <T color={reachable ? c.ink2 : c.ink} style={{ fontSize: 15, lineHeight: 21, flex: 1 }}>
          {wait}
        </T>
      </View>
      <View style={{ gap: 12, marginTop: 14 }}>
        <Step n={1}>On the laptop or Mac, open Settings → Devices.</Step>
        <Step n={2}>{`Find "${phone} wants to join".`}</Step>
        <Step n={3}>{`Approve if the number is ${number}.`}</Step>
      </View>
    </Screen>
  );
}

export type PairingEnd = { reason: "denied" | "expired"; host: string; route: DeviceRoute };

const ENDED = {
  denied: {
    title: "Not approved",
    body: "This phone was denied in Settings → Devices on the Mac. If that was a mistake, make a new code there.",
  },
  expired: {
    title: "The request ran out of time",
    body: "It wasn't approved within 2 minutes. Make a new code in Settings → Devices, then try again.",
  },
} as const;

export function PairingEnded({ end, onRetry }: { end: PairingEnd; onRetry: () => void }) {
  const { c } = useTheme();
  const copy = ENDED[end.reason];
  return (
    <Screen bottom={<Button tall primary title="Enter a new code" onPress={onRetry} />}>
      <T style={TITLE}>{copy.title}</T>
      <T color={c.ink2} style={{ fontSize: 15, lineHeight: 21, marginTop: 4 }}>
        {copy.body}
      </T>
      <HostCard host={end.host} route={end.route} dim />
    </Screen>
  );
}

const TEAM = [
  { color: "blue", blob: 0 },
  { color: "teal", blob: 1 },
  { color: "orange", blob: 2 },
  { color: "purple", blob: 1 },
  { color: "green", blob: 0 },
  { color: "pink", blob: 2 },
] as const;

export const JOINED_BEAT_MS = 4_000;

export function Joined({ host, route, onOpen }: { host: string; route: DeviceRoute; onOpen: () => void }) {
  const { c } = useTheme();
  useEffect(() => {
    const timer = setTimeout(onOpen, JOINED_BEAT_MS);
    return () => clearTimeout(timer);
  }, [onOpen]);
  const tile = {
    width: 72,
    height: 72,
    borderRadius: 22,
    backgroundColor: c.sunken,
    alignItems: "center",
    justifyContent: "center",
  } as const;
  return (
    <Screen bottom={<Button tall primary title="Open Chitti" onPress={onOpen} />}>
      <View style={{ alignItems: "center", paddingTop: 54 }}>
        <View
          style={{ flexDirection: "row", alignItems: "center", gap: 14 }}
          importantForAccessibility="no-hide-descendants"
        >
          <View style={tile}>
            <Smartphone size={34} color={c.ink} strokeWidth={1.5} />
          </View>
          <View
            style={{ width: 54, height: 2, backgroundColor: c.ink, alignItems: "center", justifyContent: "center" }}
          >
            <View
              style={{
                width: 30,
                height: 30,
                borderRadius: 15,
                backgroundColor: c.bg,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <View
                style={{
                  width: 22,
                  height: 22,
                  borderRadius: 11,
                  backgroundColor: c.answer,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Check size={14} color="#ffffff" strokeWidth={3} />
              </View>
            </View>
          </View>
          <View style={tile}>
            <MacMini size={34} color={c.ink} strokeWidth={1.5} />
          </View>
        </View>
        <T style={[TITLE, { textAlign: "center", marginTop: 30 }]}>{`Connected to\n${host}`}</T>
        <T color={c.ink2} style={{ fontSize: 15, lineHeight: 21, marginTop: 4, textAlign: "center", maxWidth: 300 }}>
          {route === "cloudflare"
            ? "Through Cloudflare for now. When this phone is on Tailscale, it switches over on its own."
            : "Through Tailscale. When this phone can't reach it, Cloudflare takes over on its own."}
        </T>
        <View style={{ flexDirection: "row", gap: 8, marginTop: 28 }} importantForAccessibility="no-hide-descendants">
          {TEAM.map((face, index) => (
            <BlobFace
              key={face.color}
              blob={face.blob}
              color={face.color}
              status="done"
              size={36}
              delay={index * 200}
            />
          ))}
        </View>
      </View>
    </Screen>
  );
}

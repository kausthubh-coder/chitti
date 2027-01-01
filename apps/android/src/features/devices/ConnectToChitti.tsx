import { countdownLabel, formatEnrollmentCode } from "@chitti/core/enrollment.logic";
import Constants from "expo-constants";
import { CircleAlert } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, TextInput, View } from "react-native";
import { KeyboardAvoidingView, useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { feel } from "../../lib/haptics";
import { tailscaleServer } from "../../lib/server";
import {
  cancelDevicePairing,
  enrolPhone,
  finishJoining,
  getDevicePairing,
  phoneWasRemoved,
  pollDevicePairing,
  switchServer,
  useMacRoute,
} from "../../lib/store";
import { FONTS, useTheme } from "../../lib/theme";
import { BlobFace } from "../../ui/Avatar";
import { Button, T } from "../../ui/kit";
import { ChittiMark } from "../../ui/Logo";
import { type ConnectOutcome, type ConnectProblem, codeProblem, connectProblem } from "./connect.logic";
import { Joined, type PairingEnd, PairingEnded, WaitingForApproval } from "./Pairing";

const TEAM = [
  { color: "blue", blob: 0 },
  { color: "teal", blob: 1 },
  { color: "orange", blob: 2 },
  { color: "purple", blob: 1 },
  { color: "green", blob: 0 },
  { color: "pink", blob: 2 },
] as const;

const FACE = 64;

function useSecondsUntil(at: number | undefined) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!at) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [at]);
  return at && now < at ? countdownLabel(at, now) : null;
}

function Team({ awake }: { awake: boolean }) {
  const { progress } = useReanimatedKeyboardAnimation();
  const fade = useAnimatedStyle(() => ({
    opacity: 1 - progress.value,
    transform: [{ scale: 1 - progress.value * 0.2 }],
  }));
  return (
    <Animated.View
      style={[{ flex: 1, minHeight: 0, alignItems: "center", justifyContent: "center" }, fade]}
      importantForAccessibility="no-hide-descendants"
    >
      <View style={{ width: FACE * 3 + 28 * 2, flexDirection: "row", flexWrap: "wrap", columnGap: 28, rowGap: 22 }}>
        {TEAM.map((face) => (
          <BlobFace
            key={face.color}
            blob={face.blob}
            color={face.color}
            face={awake ? "thinking" : "resting"}
            size={FACE}
          />
        ))}
      </View>
    </Animated.View>
  );
}

export function ConnectToChitti() {
  const tailscaleAddress = tailscaleServer;
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const field = useRef<TextInput>(null);
  const [removed] = useState(phoneWasRemoved);
  const [code, setCode] = useState("");
  const [focused, setFocused] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ConnectProblem | null>(null);
  const [pairing, setPairing] = useState(getDevicePairing);
  const [reachable, setReachable] = useState(true);
  const [cancelling, setCancelling] = useState(false);
  const [ended, setEnded] = useState<PairingEnd | null>(null);
  const { joined } = useMacRoute();
  const wait = useSecondsUntil(problem?.retryAt);
  const remaining = useSecondsUntil(pairing?.expiresAt);

  useEffect(() => {
    if (!pairing) return;
    let closed = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      const result = await pollDevicePairing().catch(() => "offline" as const);
      if (closed || result === "connected") return;
      setReachable(result !== "offline");
      if (result === "denied" || result === "expired") {
        if (pairing) setEnded({ reason: result, host: pairing.host, route: pairing.route });
        setPairing(null);
        setBusy(false);
        return;
      }
      if (result === "unavailable") {
        setPairing(null);
        setBusy(false);
        setProblem(connectProblem(result, Date.now(), Boolean(tailscaleAddress)));
        return;
      }
      timer = setTimeout(poll, 3_500);
    }
    timer = setTimeout(poll, 3_500);
    return () => {
      closed = true;
      clearTimeout(timer);
    };
  }, [pairing]);

  async function connect() {
    if (busy || wait) return;
    const incomplete = codeProblem(code);
    if (incomplete) {
      setProblem(incomplete);
      field.current?.focus();
      return;
    }
    setBusy(true);
    setProblem(null);
    let outcome: ConnectOutcome;
    try {
      outcome = await enrolPhone(code, Constants.deviceName ?? "Android phone");
    } catch {
      outcome = "offline";
    }
    if (outcome === "connected") {
      feel.success();
      return;
    }
    if (outcome === "pending") {
      setCode("");
      setPairing(getDevicePairing());
      setBusy(false);
      return;
    }
    setBusy(false);
    const next = connectProblem(outcome, Date.now(), Boolean(tailscaleAddress));
    setProblem(next);
    if (next?.on === "code") field.current?.focus();
  }

  const codeError = problem?.on === "code" ? problem.text : null;
  const formError = problem?.on === "form" ? problem.text : null;
  const border = codeError ? c.need : focused ? c.ink : c.line2;

  async function cancel() {
    setCancelling(true);
    await cancelDevicePairing().catch(() => {});
    setCancelling(false);
    setPairing(null);
    setReachable(true);
  }

  if (joined) return <Joined host={joined.host} route={joined.route} onOpen={finishJoining} />;

  if (pairing)
    return (
      <WaitingForApproval
        pairing={pairing}
        phone={Constants.deviceName ?? "Android phone"}
        remaining={remaining}
        reachable={reachable}
        cancelling={cancelling}
        onCancel={() => void cancel()}
      />
    );

  if (ended) return <PairingEnded end={ended} onRetry={() => setEnded(null)} />;

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <View
          style={{
            paddingTop: insets.top + 14,
            paddingHorizontal: 20,
            flexDirection: "row",
            alignItems: "center",
            gap: 10,
          }}
        >
          <ChittiMark size={28} />
          <T v="sub">Chitti</T>
        </View>
        <Team awake={busy} />
        <View style={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: Math.max(insets.bottom, 16) + 8 }}>
          <View style={{ gap: 6 }}>
            <T v="head" style={{ fontSize: 26, lineHeight: 32 }}>
              {removed ? "This phone was removed" : "Sign in to Chitti"}
            </T>
            <T color={c.ink2}>
              {removed
                ? "It was removed in Settings, Mac and devices, so it's signed out. To use Chitti here again, enter a new code."
                : "Enter the code shown on a device that's already signed in."}
            </T>
          </View>
          <View style={{ gap: 6, marginTop: 20 }}>
            <T v="cap" color={c.ink2}>
              Code
            </T>
            <TextInput
              ref={field}
              accessibilityLabel="Code"
              accessibilityHint="Find it in Settings, Devices, Add an Android phone, on a signed-in device"
              value={code}
              onChangeText={(typed) => {
                setCode(formatEnrollmentCode(typed));
                if (problem?.on === "code") setProblem(null);
              }}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              onSubmitEditing={connect}
              placeholder="XXXX-XXXX-XXXX-XXXX"
              placeholderTextColor={c.ink3}
              autoCapitalize="characters"
              autoCorrect={false}
              autoComplete="off"
              importantForAutofill="no"
              keyboardType="visible-password"
              returnKeyType="go"
              submitBehavior="submit"
              editable={!busy}
              cursorColor={c.ink}
              selectionHandleColor={c.ink}
              selectionColor={c.select}
              style={{
                height: 56,
                borderRadius: 14,
                borderWidth: codeError || focused ? 1.5 : 1,
                borderColor: border,
                backgroundColor: c.field,
                paddingHorizontal: 16,
                color: c.ink,
                fontFamily: FONTS.semibold,
                fontSize: 20,
                letterSpacing: 1.6,
                fontVariant: ["tabular-nums"],
                opacity: busy ? 0.6 : 1,
              }}
            />
            <T v="meta" color={codeError ? c.need : c.ink3}>
              {codeError ?? "Find it in Settings, Mac and devices → Add an Android phone."}
            </T>
          </View>
          {formError ? (
            <View
              accessibilityLiveRegion="polite"
              style={{ flexDirection: "row", gap: 8, marginTop: 16, alignItems: "flex-start" }}
            >
              <CircleAlert size={16} color={c.need} strokeWidth={2} style={{ marginTop: 1 }} />
              <T v="meta" color={c.ink} style={{ flex: 1 }}>
                {formError}
              </T>
            </View>
          ) : null}
          <Button
            tall
            primary
            haptic={false}
            title={busy ? "Connecting…" : wait ? `Try again in ${wait}` : "Connect"}
            icon={busy ? <ActivityIndicator size="small" color={c.onInk} /> : undefined}
            onPress={connect}
            disabled={Boolean(wait)}
            style={{ marginTop: 20 }}
          />
          {tailscaleAddress ? (
            <Pressable
              onPress={() => switchServer(tailscaleAddress)}
              disabled={busy}
              accessibilityRole="button"
              android_ripple={{ color: c.select, borderless: false, foreground: true }}
              style={{
                minHeight: 48,
                marginTop: 4,
                borderRadius: 24,
                alignItems: "center",
                justifyContent: "center",
                opacity: busy ? 0.4 : 1,
              }}
            >
              <T v="label" color={c.ink2} style={{ fontSize: 15 }}>
                Use Tailscale instead
              </T>
            </Pressable>
          ) : null}
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

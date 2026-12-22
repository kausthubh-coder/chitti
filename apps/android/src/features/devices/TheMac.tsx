import { phoneDevice } from "@chitti/core/phone.logic";
import Constants from "expo-constants";
import { ArrowRightLeft, ChevronDown, Globe, Network, Smartphone, SquarePen } from "lucide-react-native";
import { type ReactNode, useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import appConfig from "../../../app.json";
import { feel } from "../../lib/haptics";
import { getServer, needsCodeFor, setAutomaticRoute, switchServer, useChitti, useMacRoute } from "../../lib/store";
import { TYPE, useTheme } from "../../lib/theme";
import { GlassSwitch } from "../../ui/Glass";
import { Button, Divider, Panel, Section, T } from "../../ui/kit";
import { notificationDeviceId } from "../notifications/notifications";
import { hostOf, macRoute, routeName, switchLine } from "./connect.logic";
import { MacMini } from "./Pairing";

const { publicServer, tailscaleServer } = appConfig.expo.extra;

type RouteState = "now" | "connecting" | "offline" | "ready" | "off" | "needs-code";

const ASIDE: Record<RouteState, string> = {
  now: "Now",
  connecting: "Connecting…",
  offline: "Offline",
  ready: "Ready",
  off: "Off",
  "needs-code": "Needs a code",
};

function Tile({ children }: { children: ReactNode }) {
  const { c } = useTheme();
  return (
    <View
      style={{
        width: 36,
        height: 36,
        borderRadius: 12,
        backgroundColor: c.bubble,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {children}
    </View>
  );
}

function Row({ icon, title, line, aside }: { icon: ReactNode; title: string; line: string; aside?: ReactNode }) {
  const { c } = useTheme();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 14,
        minHeight: 64,
        paddingHorizontal: 16,
        paddingVertical: 10,
      }}
    >
      {icon ? <Tile>{icon}</Tile> : null}
      <View style={{ flex: 1 }}>
        <T v="label">{title}</T>
        <T v="meta" color={c.ink3} lines={2}>
          {line}
        </T>
      </View>
      {aside}
    </View>
  );
}

function Live({ text, on }: { text: string; on: boolean }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <View
        style={{
          width: 8,
          height: 8,
          borderRadius: 4,
          backgroundColor: on ? c.ok : "transparent",
          borderWidth: on ? 0 : 1.5,
          borderColor: c.ink3,
        }}
      />
      <T v="cap" color={on ? c.ink2 : c.ink3}>
        {text}
      </T>
    </View>
  );
}

function SwitchPill() {
  const { c } = useTheme();
  return (
    <View
      style={{
        height: 32,
        paddingHorizontal: 14,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: c.line2,
        justifyContent: "center",
      }}
    >
      <T v="cap" color={c.ink}>
        Switch
      </T>
    </View>
  );
}

function RouteRow({
  state,
  pickable,
  icon,
  title,
  line,
  onPick,
}: {
  state: RouteState;
  pickable: boolean;
  icon: ReactNode;
  title: string;
  line: string;
  onPick: () => void;
}) {
  const { c } = useTheme();
  const current = state === "now" || state === "connecting" || state === "offline";
  const aside =
    pickable && !current ? (
      <SwitchPill />
    ) : current ? (
      <Live text={ASIDE[state]} on={state === "now"} />
    ) : (
      <T v="cap" color={c.ink3}>
        {ASIDE[state]}
      </T>
    );
  const row = <Row icon={icon} title={title} line={line} aside={aside} />;
  if (!pickable || current)
    return (
      <View accessible accessibilityLabel={`${title}, ${line}, ${ASIDE[state]}`}>
        {row}
      </View>
    );
  return (
    <Pressable
      onPress={onPick}
      accessibilityRole="button"
      accessibilityLabel={`Switch to ${title}, ${line}`}
      android_ripple={{ color: c.line2 }}
    >
      {row}
    </Pressable>
  );
}

function CustomAddress() {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(() => {
    const server = getServer();
    return server === publicServer || server === tailscaleServer ? "" : server;
  });
  const [bad, setBad] = useState(false);
  const save = () => {
    if (!switchServer(value)) {
      setBad(true);
      return;
    }
    setBad(false);
    setOpen(false);
  };
  return (
    <View style={{ gap: 10 }}>
      <Pressable
        onPress={() => {
          feel.toggle();
          setOpen(!open);
        }}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        hitSlop={8}
        style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44, alignSelf: "flex-start" }}
      >
        <T v="cap" color={c.ink3}>
          Use a custom address
        </T>
        <ChevronDown
          size={16}
          color={c.ink3}
          strokeWidth={1.75}
          style={{ transform: [{ rotate: open ? "180deg" : "0deg" }] }}
        />
      </Pressable>
      {open ? (
        <View style={{ gap: 10 }}>
          <T v="meta" color={c.ink3}>
            For a Mac on your own network. Most of the time, pick one of the two above.
          </T>
          <TextInput
            value={value}
            onChangeText={(next) => {
              setValue(next);
              setBad(false);
            }}
            onSubmitEditing={save}
            placeholder="http://192.168.1.20:4870"
            placeholderTextColor={c.ink3}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            returnKeyType="go"
            cursorColor={c.ink}
            selectionColor={c.select}
            accessibilityLabel="Custom address"
            style={[
              TYPE.body,
              {
                minHeight: 48,
                borderRadius: 14,
                borderWidth: bad ? 1.5 : 1,
                borderColor: bad ? c.need : c.line2,
                backgroundColor: c.field,
                paddingHorizontal: 16,
                color: c.ink,
              },
            ]}
          />
          {bad ? (
            <T v="meta" color={c.need}>
              That isn't an address the app can use. Start it with http:// or https://.
            </T>
          ) : null}
          <Button
            title="Use this address"
            onPress={save}
            disabled={!value.trim()}
            style={{ alignSelf: "flex-start" }}
          />
        </View>
      ) : null}
    </View>
  );
}

export function TheMac() {
  const { c } = useTheme();
  const { status, state } = useChitti();
  const { server: base, automatic, route, lastSwitch, detectedHost, reach } = useMacRoute();
  const server = base ?? "";
  const current = macRoute(server, publicServer, tailscaleServer);
  const host = state.hostName ?? detectedHost ?? hostOf(server);
  const via = route ? routeName(route) : hostOf(server);
  const connection =
    status === "online"
      ? `Connected through ${via}`
      : status === "connecting"
        ? `Connecting through ${via}…`
        : `Can't reach the Mac through ${via}`;
  const live: RouteState = status === "online" ? "now" : status === "connecting" ? "connecting" : "offline";
  const tailscaleState: RouteState = route === "tailscale" ? live : reach.tailscale === "down" ? "off" : "ready";
  const cloudflareState: RouteState =
    route === "cloudflare"
      ? live
      : needsCodeFor(publicServer)
        ? "needs-code"
        : reach.cloudflare === "down"
          ? "off"
          : "ready";
  const tailscaleLine =
    tailscaleState === "now"
      ? "Using now · fastest when it's on"
      : tailscaleState === "off"
        ? "Can't reach the Mac from this network"
        : "Fastest when it's on";
  const cloudflareLine =
    cloudflareState === "now"
      ? "Using now · works anywhere"
      : cloudflareState === "needs-code"
        ? "Needs a code from Settings, Mac and devices first"
        : cloudflareState === "off"
          ? "Can't reach the Mac right now"
          : "Works anywhere · used when Tailscale can't reach";
  const pickable = !automatic || !route;
  return (
    <Section title="The Mac">
      <Panel>
        <View
          accessible
          accessibilityLabel={`${host}, ${connection}`}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 14,
            paddingHorizontal: 16,
            paddingTop: 16,
            paddingBottom: 14,
          }}
        >
          <View
            style={{
              width: 44,
              height: 44,
              borderRadius: 14,
              backgroundColor: c.bubble,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <MacMini size={24} color={c.ink} />
          </View>
          <View style={{ flex: 1, gap: 4 }}>
            <T v="sub" lines={2}>
              {host}
            </T>
            <Live text={connection} on={status === "online"} />
          </View>
        </View>
        <Divider />
        <RouteRow
          state={tailscaleState}
          pickable={pickable}
          icon={<Network size={19} color={c.ink} strokeWidth={1.75} />}
          title="Tailscale"
          line={tailscaleLine}
          onPick={() => switchServer(tailscaleServer)}
        />
        <Divider />
        <RouteRow
          state={cloudflareState}
          pickable={pickable}
          icon={<Globe size={19} color={c.ink} strokeWidth={1.75} />}
          title="Cloudflare"
          line={cloudflareLine}
          onPick={() => switchServer(publicServer)}
        />
        {current === "custom" ? (
          <>
            <Divider />
            <RouteRow
              state={live}
              pickable={false}
              icon={<SquarePen size={19} color={c.ink} strokeWidth={1.75} />}
              title="Custom address"
              line={hostOf(server)}
              onPick={() => {}}
            />
          </>
        ) : null}
        {route ? (
          <>
            <Divider />
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 12,
                paddingHorizontal: 16,
                paddingVertical: 12,
              }}
            >
              <View style={{ flex: 1 }}>
                <T v="label">Pick the route on its own</T>
                <T v="meta" color={c.ink3}>
                  Off means it stays on the one you pick
                </T>
              </View>
              <GlassSwitch on={automatic} label="Pick the route on its own" onChange={setAutomaticRoute} />
            </View>
          </>
        ) : null}
        {route && lastSwitch ? (
          <>
            <Divider />
            <View
              accessibilityLiveRegion="polite"
              style={{
                flexDirection: "row",
                gap: 10,
                alignItems: "flex-start",
                paddingHorizontal: 16,
                paddingVertical: 12,
              }}
            >
              <ArrowRightLeft size={16} color={c.ink3} strokeWidth={1.8} style={{ marginTop: 3 }} />
              <T color={c.ink2} style={{ flex: 1, fontSize: 14, lineHeight: 20 }}>
                {switchLine(
                  lastSwitch,
                  new Date(lastSwitch.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }),
                )}
              </T>
            </View>
          </>
        ) : null}
      </Panel>
      <CustomAddress />
    </Section>
  );
}

export function ThisPhone() {
  const { state } = useChitti();
  const server = getServer();
  const phone = phoneDevice(state);
  const getsRequests = Boolean(server) && phone?.id === notificationDeviceId(server);
  return (
    <Section title="This phone">
      <Panel>
        <Row
          icon={<Smartphone size={19} color={useTheme().c.ink} strokeWidth={1.75} />}
          title={Constants.deviceName ?? "Android phone"}
          line={getsRequests ? "Android app · gets phone requests" : "Android app · this phone"}
        />
      </Panel>
    </Section>
  );
}

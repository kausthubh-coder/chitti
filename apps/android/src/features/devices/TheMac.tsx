import type { ConnectionStatus } from "@chitti/core/client";
import Constants from "expo-constants";
import { ChevronDown, Globe, type LucideIcon, Network, Smartphone, SquarePen } from "lucide-react-native";
import { type ReactNode, useState } from "react";
import { Pressable, Switch, TextInput, View } from "react-native";
import appConfig from "../../../app.json";
import { feel } from "../../lib/haptics";
import { getServer, needsCodeFor, setAutomaticRoute, switchServer, useChitti, useMacRoute } from "../../lib/store";
import { TYPE, useTheme } from "../../lib/theme";
import { Button, Divider, Panel, Section, T } from "../../ui/kit";
import { hostOf, type MacRoute, macRoute } from "./connect.logic";

const { publicServer, tailscaleServer } = appConfig.expo.extra;

const STATUS: Record<ConnectionStatus, string> = {
  online: "Connected",
  connecting: "Connecting…",
  offline: "Offline",
};

function StatusDot({ status }: { status: ConnectionStatus }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <View
        style={{
          width: 8,
          height: 8,
          borderRadius: 4,
          backgroundColor: status === "online" ? c.ok : "transparent",
          borderWidth: status === "online" ? 0 : 1.5,
          borderColor: c.ink3,
        }}
      />
      <T v="meta" color={status === "online" ? c.ink2 : c.ink3}>
        {STATUS[status]}
      </T>
    </View>
  );
}

function Tile({ Icon }: { Icon: LucideIcon }) {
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
      <Icon size={19} color={c.ink} strokeWidth={1.75} />
    </View>
  );
}

function Row({ Icon, title, line, aside }: { Icon: LucideIcon; title: string; line: string; aside?: ReactNode }) {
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
      <Tile Icon={Icon} />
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

function RouteRow({
  route,
  current,
  status,
  Icon,
  title,
  line,
  onPick,
}: {
  route: MacRoute;
  current: MacRoute;
  status: ConnectionStatus;
  Icon: LucideIcon;
  title: string;
  line: string;
  onPick: () => void;
}) {
  const { c } = useTheme();
  const on = route === current;
  return (
    <Pressable
      onPress={on ? undefined : onPick}
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      accessibilityLabel={`${title}, ${line}${on ? `, ${STATUS[status]}` : ""}`}
      android_ripple={on ? undefined : { color: c.line2 }}
    >
      <Row Icon={Icon} title={title} line={line} aside={on ? <StatusDot status={status} /> : <SwitchPill />} />
    </Pressable>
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
  const { status, state } = useChitti();
  const { server: base, automatic, route, lastSwitch, detectedHost } = useMacRoute();
  const server = base ?? "";
  const current = macRoute(server, publicServer, tailscaleServer);
  return (
    <Section title="The Mac">
      {state.hostName || detectedHost ? <T>{state.hostName ?? detectedHost}</T> : null}
      {status === "online" && route ? (
        <T>Connected through {route === "tailscale" ? "Tailscale" : "Cloudflare"}</T>
      ) : null}
      {route ? (
        <Switch accessibilityLabel="Pick the route on its own" value={automatic} onValueChange={setAutomaticRoute} />
      ) : null}
      {route && lastSwitch ? (
        <T>
          Switched from {lastSwitch.from === "tailscale" ? "Tailscale" : "Cloudflare"} at{" "}
          {new Date(lastSwitch.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.
        </T>
      ) : null}
      <Panel>
        <RouteRow
          route="public"
          current={current}
          status={status}
          Icon={Globe}
          title="Public link"
          line={needsCodeFor(publicServer) ? "Needs a code first" : "Works anywhere"}
          onPick={() => switchServer(publicServer)}
        />
        <Divider />
        <RouteRow
          route="tailscale"
          current={current}
          status={status}
          Icon={Network}
          title="Tailscale"
          line="On your tailnet"
          onPick={() => switchServer(tailscaleServer)}
        />
        {current === "custom" ? (
          <>
            <Divider />
            <RouteRow
              route="custom"
              current={current}
              status={status}
              Icon={SquarePen}
              title="Custom address"
              line={hostOf(server)}
              onPick={() => {}}
            />
          </>
        ) : null}
      </Panel>
      <CustomAddress />
    </Section>
  );
}

export function ThisPhone() {
  useChitti();
  const server = getServer();
  const current = macRoute(server, publicServer, tailscaleServer);
  const via = current === "public" ? "Cloudflare" : current === "tailscale" ? "Tailscale" : hostOf(server);
  return (
    <Section title="This phone">
      <Panel>
        <Row
          Icon={Smartphone}
          title={Constants.deviceName ?? "Android phone"}
          line={`Android app · ${via} · this phone`}
        />
      </Panel>
    </Section>
  );
}

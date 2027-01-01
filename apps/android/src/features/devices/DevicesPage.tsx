import { type DeviceRow, deviceLine, deviceRows } from "@chitti/core/deviceList.logic";
import { phoneDevice } from "@chitti/core/phone.logic";
import { WebDevices } from "@chitti/core/protocol";
import { Laptop, Monitor, Network, Smartphone } from "lucide-react-native";
import { useState } from "react";
import { publicServer, tailscaleServer } from "../../lib/server";
import {
  fetchChitti,
  getClient,
  needsCodeFor,
  setAutomaticRoute,
  switchServer,
  useApiResult,
  useChitti,
  useMacRoute,
  useNow,
} from "../../lib/store";
import { Alert } from "../../ui/Alert";
import { Page } from "../../ui/Page";
import { ActRow, Field, Group, Help, Note, PickRow, Problem, Row, Small } from "../../ui/rows";
import { ModalSheet } from "../../ui/Sheet";
import { notificationDeviceId } from "../notifications/notifications";
import { hostOf, macRoute, routeName, switchLine } from "./connect.logic";

async function loadDevices(request: (path: string) => Promise<Response>, path: string) {
  const response = await request(path);
  if (response.status === 404) return { devices: [] };
  if (!response.ok) throw new Error();
  return WebDevices.parse(await response.json());
}

export const useDevices = () => {
  const { state } = useChitti();
  const { data, failed, retry } = useApiResult("/api/devices", 0, loadDevices);
  const rows = deviceRows(data?.devices ?? [], Object.values(state.devices), phoneDevice(state)?.id ?? null);
  return { data, failed, retry, rows };
};

export function DevicesPage() {
  const { state } = useChitti();
  const { server } = useMacRoute();
  const now = useNow(60_000);
  const { data, failed, retry, rows } = useDevices();
  const [leaving, setLeaving] = useState<DeviceRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const mine = server ? notificationDeviceId(server) : undefined;
  const remove = async (row: DeviceRow) => {
    setBusy(true);
    setProblem(null);
    const gone =
      !row.enrolled ||
      (await fetchChitti(`/api/devices/${row.id}`, { method: "DELETE", headers: { "x-chitti": "1" } }).then(
        ({ ok }) => ok,
        () => false,
      ));
    setBusy(false);
    if (!gone) return setProblem(`Couldn't remove ${row.name}. Try again.`);
    if (state.devices[row.id]) void getClient().send({ type: "device.remove", deviceId: row.id });
    setLeaving(null);
  };
  return (
    <Page title="Mac and devices">
      <Connection />
      {server ? (
        <Group label="Signed in" help="To add a device, open Settings, Mac and devices on your computer.">
          {rows.map((row) =>
            row.id === mine ? (
              <Row
                key={row.id}
                icon={Smartphone}
                title={row.name}
                sub={row.getsPhoneRequests ? "This phone · gets phone requests" : "This phone"}
              />
            ) : (
              <Row
                key={row.id}
                icon={row.kind === "android" ? Smartphone : Laptop}
                title={row.name}
                sub={deviceLine(row, now)}
                end={<Small title="Remove" label={`Remove ${row.name}`} onPress={() => setLeaving(row)} />}
              />
            ),
          )}
          {failed ? (
            <ActRow title="Couldn't load your devices. Try again" onAct={retry} />
          ) : !data ? (
            <Note>Loading…</Note>
          ) : !rows.length ? (
            <Note>No devices yet.</Note>
          ) : null}
        </Group>
      ) : null}
      {leaving ? (
        <Alert
          title={`Remove ${leaving.name}?`}
          act="Remove"
          busy={busy}
          problem={problem}
          onAct={() => remove(leaving)}
          onClose={() => setLeaving(null)}
        >
          It's signed out right away. To use it again, add it with a new code.
        </Alert>
      ) : null}
    </Page>
  );
}

const ROUTES = [
  ...(tailscaleServer
    ? [
        { value: "automatic", label: "Automatic" },
        { value: "tailscale", label: "Tailscale" },
      ]
    : []),
  { value: "public", label: "Cloudflare" },
];

function Connection() {
  const { status, state } = useChitti();
  const { server, automatic, route, lastSwitch, reach } = useMacRoute();
  const [typing, setTyping] = useState(false);
  const online = status === "online";
  const current = server ? macRoute(server, publicServer, tailscaleServer) : "none";
  const host = state.hostName ?? "Your Mac";
  const through = route ? routeName(route) : server ? hostOf(server) : "";
  const other = current === "custom" ? [{ value: "custom", label: hostOf(server!) }] : [];
  const pick = (value: string) => {
    if (value === "custom") return;
    if (value === "public") return void switchServer(publicServer);
    if (!tailscaleServer) return;
    if (value === "tailscale") return void switchServer(tailscaleServer);
    if (!route) switchServer(tailscaleServer);
    setAutomaticRoute(true);
  };
  const help = !tailscaleServer
    ? needsCodeFor(publicServer)
      ? "This phone needs a code to connect through Cloudflare."
      : undefined
    : needsCodeFor(publicServer)
      ? "Cloudflare works anywhere, but this phone needs a code first. Tailscale is the fastest."
      : lastSwitch
        ? switchLine(
            lastSwitch,
            new Date(lastSwitch.at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }),
          )
        : "Automatic uses Tailscale when it's on, and Cloudflare everywhere else.";
  return (
    <>
      <Group label="Connection" help={help}>
        <Row
          icon={Monitor}
          title={host}
          sub={online ? `Connected through ${through}` : status === "connecting" && server ? "Connecting…" : undefined}
          bad={
            online || (status === "connecting" && server)
              ? undefined
              : server
                ? `Can't reach it through ${through}`
                : "Pick how to reach it"
          }
        />
        <PickRow
          icon={Network}
          title="Route"
          sub={reach.tailscale === "down" && route === "cloudflare" ? "Tailscale can't reach it from here" : undefined}
          name="Route to your Mac"
          options={[...ROUTES, ...other]}
          picked={tailscaleServer && automatic && route ? "automatic" : current}
          onPick={pick}
        />
        {online ? null : <ActRow title="Use another address" onAct={() => setTyping(true)} />}
      </Group>
      {typing ? <OtherAddress server={current === "custom" ? server! : ""} onClose={() => setTyping(false)} /> : null}
    </>
  );
}

function OtherAddress({ server, onClose }: { server: string; onClose: () => void }) {
  const [address, setAddress] = useState(server);
  const [problem, setProblem] = useState<string | null>(null);
  const use = () => {
    if (switchServer(address)) return onClose();
    setProblem("That isn't an address the app can use. Start it with http:// or https://.");
  };
  return (
    <ModalSheet
      title="Another address"
      action={{ label: "Use this address", ready: address.trim().length > 0, run: use }}
      onClose={onClose}
    >
      <Group>
        <Field
          label="Address"
          value={address}
          onChangeText={(text) => {
            setAddress(text);
            setProblem(null);
          }}
          onSubmitEditing={use}
          placeholder="http://192.168.1.20:4870"
          keyboardType="url"
          returnKeyType="go"
          autoFocus
        />
      </Group>
      {problem ? <Problem>{problem}</Problem> : <Help>For a Mac on your own network.</Help>}
    </ModalSheet>
  );
}

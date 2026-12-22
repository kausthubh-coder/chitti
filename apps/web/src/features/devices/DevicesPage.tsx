import { type DeviceRow, deviceLine, deviceRows, endedRequests, type PairingEnd } from "@chitti/core/deviceList.logic";
import { countdownLabel } from "@chitti/core/enrollment.logic";
import { phoneDevice } from "@chitti/core/phone.logic";
import { DeviceEnrollmentCode, type DevicePairingRequest, WebDevices } from "@chitti/core/protocol";
import { Laptop, Monitor, Plus, Smartphone } from "lucide-react";
import { useEffect, useState } from "react";
import type { z } from "zod";
import { client, useChitti, useNow } from "../../lib/store";
import { useRestView } from "../../lib/useRestView";
import { useSave } from "../../lib/useSave";
import { ActRow, Alert, Group, Problem, Row } from "../../ui/kit";
import { Frame } from "../settings/Frame";
import { deviceRequest } from "./request";

type Request = z.infer<typeof DevicePairingRequest>;
type Code = z.infer<typeof DeviceEnrollmentCode> & { qr: string; android: boolean };

async function loadDevices(request: (path: string) => Promise<Response>, path: string) {
  const response = await request(path);
  if (response.status === 404) return { canEnroll: false, devices: [], publicLink: false };
  if (!response.ok) throw new Error();
  return { ...WebDevices.parse(await response.json()), publicLink: true };
}

export const useDevices = () => {
  const { state } = useChitti();
  const { data, failed, retry } = useRestView("devices", "/api/devices", loadDevices);
  const rows = deviceRows(data?.devices ?? [], Object.values(state.devices), phoneDevice(state)?.id ?? null);
  return { data, failed, retry, rows };
};

const ENDED: Record<PairingEnd["reason"], string> = {
  denied: "You said no. Make a new code to try again.",
  expired: "Nobody said yes within 2 minutes. Make a new code when the phone is in your hand.",
};

export function DevicesPage() {
  const { state, status } = useChitti();
  const now = useNow(1000);
  const { data, failed, retry, rows } = useDevices();
  const [leaving, setLeaving] = useState<DeviceRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [seen, setSeen] = useState<Record<string, Request>>({});
  const [denied, setDenied] = useState<string[]>([]);
  const [dismissed, setDismissed] = useState<string[]>([]);
  const requests = data?.deviceRequests?.filter(({ expiresAt }) => expiresAt > now) ?? [];
  const ended = endedRequests(
    Object.values(seen),
    requests.map(({ requestId }) => requestId),
    rows.map(({ id }) => id),
    denied,
    now,
  ).filter(({ request }) => !dismissed.includes(request.requestId));
  useEffect(() => {
    const asked = data?.deviceRequests ?? [];
    if (asked.some(({ requestId }) => !seen[requestId]))
      setSeen({ ...seen, ...Object.fromEntries(asked.map((request) => [request.requestId, request])) });
  }, [data, seen]);
  const remove = async (row: DeviceRow) => {
    setBusy(true);
    setProblem(null);
    try {
      if (row.enrolled) await deviceRequest(`/api/devices/${row.id}`, "DELETE");
      if (state.devices[row.id]) client.send({ type: "device.remove", deviceId: row.id });
      setLeaving(null);
    } catch {
      setProblem(`Couldn't remove ${row.name}. Try again.`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Frame title="Mac and devices">
      {requests.map((request) => (
        <JoinCard
          key={request.requestId}
          request={request}
          now={now}
          onDenied={() => setDenied((ids) => [...ids, request.requestId])}
        />
      ))}
      <Group label="Connection">
        <Row
          icon={Monitor}
          title={data?.host ?? "Your Mac"}
          sub={status === "online" ? "Connected" : undefined}
          bad={status === "online" ? undefined : "Can't reach it. Trying again…"}
        />
      </Group>
      <Group label="Signed in">
        {ended.map(({ reason, request }) => (
          <Row
            key={request.requestId}
            icon={Smartphone}
            title={request.name}
            bad={ENDED[reason]}
            end={
              <button
                type="button"
                className="ksmall"
                onClick={() => setDismissed((ids) => [...ids, request.requestId])}
              >
                OK
              </button>
            }
          />
        ))}
        {rows.map((row) => (
          <Row
            key={row.id}
            icon={row.kind === "android" ? Smartphone : Laptop}
            title={row.name}
            sub={deviceLine(row, now)}
            end={
              <button
                type="button"
                className="ksmall"
                aria-label={`Remove ${row.name}`}
                onClick={() => setLeaving(row)}
              >
                Remove
              </button>
            }
          />
        ))}
        {failed ? (
          <ActRow title="Couldn't load your devices. Try again" onAct={retry} />
        ) : !data ? (
          <p className="none">Loading…</p>
        ) : !rows.length && !data.canEnroll ? (
          <p className="none">{data.publicLink ? "No devices yet." : "Open Chitti on your Android phone to add it."}</p>
        ) : null}
      </Group>
      {data?.canEnroll && !requests.length ? <AddDevice now={now} /> : null}
      {data?.publicLink && !data.canEnroll ? (
        <p className="ghelp">To add a device, open Settings on one signed in through Tailscale.</p>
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
    </Frame>
  );
}

function JoinCard({ request, now, onDenied }: { request: Request; now: number; onDenied: () => void }) {
  const { off, problem, save } = useSave();
  const { requestId, name, route, match, expiresAt } = request;
  return (
    <section className="gcard join" aria-label={`${name} wants to join`}>
      <b>{name} wants to join</b>
      <strong>
        {match.slice(0, 3)} {match.slice(3)}
      </strong>
      <p>Is this the number on the phone?</p>
      <div className="duo">
        <button
          type="button"
          className="kbig quiet"
          disabled={off}
          onClick={async () => {
            if (await save({ type: "device.deny", requestId })) onDenied();
          }}
        >
          No
        </button>
        <button
          type="button"
          className="kbig"
          disabled={off}
          onClick={() => save({ type: "device.approve", requestId })}
        >
          Yes, add it
        </button>
      </div>
      <Problem>{problem}</Problem>
      <small>
        Through {route === "tailscale" ? "Tailscale" : "Cloudflare"}. Ends in {countdownLabel(expiresAt, now)}
      </small>
    </section>
  );
}

function AddDevice({ now }: { now: number }) {
  const [code, setCode] = useState<Code | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const live = code && code.expiresAt > now ? code : null;
  const make = async (android: boolean) => {
    setBusy(true);
    setProblem(null);
    try {
      const made = DeviceEnrollmentCode.parse(
        await deviceRequest("/api/devices", "POST", { purpose: android ? "android" : "web" }),
      );
      const qr = android
        ? ""
        : await import("qrcode")
            .then(({ toDataURL }) =>
              toDataURL(made.url, { margin: 2, width: 352, color: { dark: "#17140f", light: "#ffffff" } }),
            )
            .catch(() => "");
      setCode({ ...made, qr, android });
    } catch {
      setProblem("Couldn't make a code. Try again.");
    } finally {
      setBusy(false);
    }
  };
  if (live)
    return (
      <section className="gcard join" aria-label="Your code">
        <b>{live.android ? "Add an Android phone" : "Add a phone or browser"}</b>
        {live.qr ? <img src={live.qr} width="176" height="176" alt="Scan to add a device" /> : null}
        <strong>
          <code>{live.code}</code>
        </strong>
        <p>
          {live.android ? (
            "Type this code in the Chitti app. The phone then shows a number to check here."
          ) : (
            <>
              Scan this, or open <a href={live.url}>{new URL(live.url).host}</a> and type the code.
            </>
          )}
        </p>
        <button type="button" className="kbig quiet" onClick={() => setCode(null)}>
          Done
        </button>
        <small>Works once. Ends in {countdownLabel(live.expiresAt, now)}</small>
      </section>
    );
  return (
    <>
      <Group help={code ? "That code ran out. Make a new one when the device is in your hand." : undefined}>
        <ActRow
          icon={Plus}
          title="Add a browser"
          sub="On a computer or phone"
          disabled={busy}
          onAct={() => make(false)}
        />
        <ActRow
          icon={Plus}
          title="Add an Android phone"
          sub="With the Chitti app"
          disabled={busy}
          onAct={() => make(true)}
        />
      </Group>
      <Problem>{problem}</Problem>
    </>
  );
}

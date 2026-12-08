import { phoneDevice } from "@chitti/core/phone.logic";
import {
  DeviceEnrollmentCode,
  type DevicePairingRequest,
  WebDevices as WebDevicesResponse,
} from "@chitti/core/protocol";
import { CircleAlert, Monitor, Plus, Smartphone } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { z } from "zod";
import { client, useChitti, useNow } from "../../lib/store";
import { useRestView } from "../../lib/useRestView";
import "./devices.css";
import { countdownLabel } from "@chitti/core/enrollment.logic";
import { type DeviceRow, deviceLine, deviceRows, endedRequests, type PairingEnd } from "./devices.logic";
import { deviceRequest } from "./request";

const thisYear = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const otherYear = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });
const addedLabel = (at: number) =>
  (new Date(at).getFullYear() === new Date().getFullYear() ? thisYear : otherYear).format(at);
type Enrollment = z.infer<typeof DeviceEnrollmentCode> & { qr: string; purpose?: "android" };
type Loaded = z.infer<typeof WebDevicesResponse> & { publicLink: boolean };
type Request = z.infer<typeof DevicePairingRequest>;
const clock = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });

async function loadDevices(request: (path: string) => Promise<Response>, path: string): Promise<Loaded> {
  const response = await request(path);
  if (response.status === 404) return { canEnroll: false, devices: [], publicLink: false };
  if (!response.ok) throw new Error();
  return { ...WebDevicesResponse.parse(await response.json()), publicLink: true };
}

export function Devices() {
  const { state, status } = useChitti();
  const now = useNow(1000);
  const { data: loaded, failed, retry } = useRestView("devices", "/api/devices", loadDevices);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [seen, setSeen] = useState<Record<string, Request>>({});
  const [denied, setDenied] = useState<string[]>([]);
  const [dismissed, setDismissed] = useState<string[]>([]);
  const phoneId = phoneDevice(state)?.id ?? null;
  const rows = deviceRows(loaded?.devices ?? [], Object.values(state.devices), phoneId);
  const requests = loaded?.deviceRequests?.filter(({ expiresAt }) => expiresAt > now) ?? [];
  const ended = endedRequests(
    Object.values(seen),
    requests.map(({ requestId }) => requestId),
    rows.map(({ id }) => id),
    denied,
    now,
  ).filter(({ request }) => !dismissed.includes(request.requestId));

  useEffect(() => {
    if (!loaded?.deviceRequests?.some(({ requestId }) => !seen[requestId])) return;
    setSeen((known) => ({
      ...known,
      ...Object.fromEntries(loaded.deviceRequests!.map((request) => [request.requestId, request])),
    }));
  }, [loaded, seen]);

  function dismiss(requestId: string) {
    setDismissed((ids) => [...ids, requestId]);
  }

  async function remove(row: DeviceRow) {
    setRemoving(row.id);
    setError("");
    try {
      if (row.enrolled) {
        await deviceRequest(`/api/devices/${row.id}`, "DELETE");
      }
      if (state.devices[row.id]) client.send({ type: "device.remove", deviceId: row.id });
      setConfirming(null);
    } catch {
      setError(`Couldn't remove ${row.name}. Try again.`);
    } finally {
      setRemoving(null);
    }
  }

  return (
    <section className="sec devices" aria-labelledby="devices-title">
      <h3 id="devices-title">Devices{loaded?.host ? <span className="dv-on">on {loaded.host}</span> : null}</h3>
      <div className="panel" aria-busy={!loaded && !failed}>
        {requests.map((request) => (
          <JoinRequest
            key={request.requestId}
            request={request}
            now={now}
            online={status === "online"}
            onDenied={() => setDenied((ids) => [...ids, request.requestId])}
          />
        ))}
        {ended.map((end) => (
          <EndedRequest key={end.request.requestId} end={end} onDone={() => dismiss(end.request.requestId)} />
        ))}
        {rows.map((row) =>
          confirming === row.id ? (
            <fieldset key={row.id} className="pr place dv-confirm" aria-label={`Remove ${row.name}?`}>
              <span className="grow">
                <b>Remove {row.name}?</b>
                <span>It's signed out right away. To use it again, add it with a new code.</span>
              </span>
              <span className="dv-acts">
                <button
                  type="button"
                  className="btn"
                  disabled={removing === row.id}
                  onClick={() => setConfirming(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn danger"
                  disabled={removing === row.id}
                  onClick={() => void remove(row)}
                >
                  {removing === row.id ? "Removing…" : "Remove"}
                </button>
              </span>
            </fieldset>
          ) : (
            <div key={row.id} className="pr place">
              <span className="ic">
                {row.kind === "android" ? <Smartphone className="i" /> : <Monitor className="i" />}
              </span>
              <span className="grow">
                <b>{row.name}</b>
                <span>{deviceLine(row, now)}</span>
                {row.addedAt ? <span>Added {addedLabel(row.addedAt)}</span> : null}
              </span>
              <button
                type="button"
                className="btn sm"
                aria-label={`Remove ${row.name}`}
                onClick={() => {
                  setError("");
                  setConfirming(row.id);
                }}
              >
                Remove
              </button>
            </div>
          ),
        )}
        {loaded?.canEnroll && requests.length === 0 ? <AddDevice empty={rows.length === 0} /> : null}
        {!loaded && !failed ? (
          <div className="pr place dv-wait">
            <span className="ic" />
            <span className="grow">
              <b>Loading devices…</b>
            </span>
          </div>
        ) : null}
        {failed ? (
          <div className="pr place">
            <span className="grow">
              <b>Couldn't load devices</b>
              <span>Chitti didn't answer. Check the connection and try again.</span>
            </span>
            <button type="button" className="btn sm" onClick={retry}>
              Try again
            </button>
          </div>
        ) : null}
        {loaded && !loaded.canEnroll && rows.length === 0 ? (
          <div className="pr place">
            <span className="grow">
              <b>No devices yet</b>
              <span>
                {loaded.publicLink
                  ? "Open Settings on a device signed in through Tailscale to add one."
                  : "Open Chitti on your Android phone to add it."}
              </span>
            </span>
          </div>
        ) : null}
      </div>
      {error ? (
        <p className="dv-error" role="alert">
          {error}
        </p>
      ) : null}
      {loaded?.publicLink && !loaded.canEnroll && rows.length > 0 ? (
        <p className="meta">To add a device, open Settings on one signed in through Tailscale.</p>
      ) : null}
    </section>
  );
}

function JoinRequest({
  request,
  now,
  online,
  onDenied,
}: {
  request: Request;
  now: number;
  online: boolean;
  onDenied: () => void;
}) {
  const [deciding, setDeciding] = useState<"device.approve" | "device.deny" | null>(null);
  const [error, setError] = useState("");
  const { requestId, name, route, match, expiresAt, codeMadeAt } = request;
  const titleId = `dv-ask-${requestId}`;

  async function decide(type: "device.approve" | "device.deny") {
    setDeciding(type);
    setError("");
    const result = await client.send({ type, requestId });
    setDeciding(null);
    if (!result.ok) setError(result.error ?? "Couldn't decide that request. Try again.");
    else if (type === "device.deny") onDenied();
  }

  return (
    <section className="dv-ask" aria-labelledby={titleId}>
      <div className="dv-who">
        <b id={titleId}>{name} wants to join</b>
        <span>
          Android app · came in through {route === "tailscale" ? "Tailscale" : "Cloudflare"} · used the code you made at{" "}
          {clock.format(codeMadeAt)}
        </span>
      </div>
      <div className="dv-num">
        <span className="tnum">
          {match.slice(0, 3)} {match.slice(3)}
        </span>
        <small>matches the phone?</small>
      </div>
      <div className="dv-ask-acts">
        <button
          type="button"
          className="btn pri"
          disabled={!online || deciding !== null}
          aria-busy={deciding === "device.approve"}
          onClick={() => void decide("device.approve")}
        >
          {deciding === "device.approve" ? "Approving…" : "Approve"}
        </button>
        <button
          type="button"
          className="btn"
          disabled={!online || deciding !== null}
          aria-busy={deciding === "device.deny"}
          onClick={() => void decide("device.deny")}
        >
          {deciding === "device.deny" ? "Denying…" : "Deny"}
        </button>
        <span className="meta" aria-live="off">
          Expires in <span className="tnum">{countdownLabel(expiresAt, now)}</span>
        </span>
      </div>
      {!online || error ? (
        <p className="dv-ask-note" role={error ? "alert" : undefined}>
          <CircleAlert className="i" aria-hidden="true" />
          {error || "Chitti isn't connected right now. Approve or deny once it's back."}
        </p>
      ) : null}
    </section>
  );
}

const ENDED: Record<PairingEnd["reason"], (name: string) => { title: string; line: string }> = {
  denied: (name) => ({
    title: `${name} was denied`,
    line: "It can't join with that code. Make a new one to try again.",
  }),
  expired: (name) => ({
    title: `${name}'s request expired`,
    line: "Nobody approved it within 2 minutes. Make a new code when the phone is in your hand.",
  }),
};

function EndedRequest({ end, onDone }: { end: PairingEnd; onDone: () => void }) {
  const copy = ENDED[end.reason](end.request.name);
  return (
    <div className="pr place dv-ended" role="status">
      <span className="ic">
        <Smartphone className="i" />
      </span>
      <span className="grow">
        <b>{copy.title}</b>
        <span>{copy.line}</span>
      </span>
      <button type="button" className="btn sm" onClick={onDone}>
        Done
      </button>
    </div>
  );
}

function AddDevice({ empty }: { empty: boolean }) {
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [expired, setExpired] = useState<"android" | "web" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const now = useNow(1000);
  const card = useRef<HTMLElement>(null);
  const live = enrollment && enrollment.expiresAt > now ? enrollment : null;

  useEffect(() => {
    if (enrollment && enrollment.expiresAt <= now) {
      setEnrollment(null);
      setExpired(enrollment.purpose ?? "web");
    }
  }, [enrollment, now]);

  async function issue(purpose?: "android") {
    setBusy(true);
    setError("");
    setExpired(null);
    try {
      const issued = DeviceEnrollmentCode.parse(
        await deviceRequest("/api/devices", "POST", { purpose: purpose ?? "web" }),
      );
      const qr = purpose
        ? ""
        : await import("qrcode")
            .then(({ toDataURL }) =>
              toDataURL(issued.url, { margin: 2, width: 352, color: { dark: "#17140f", light: "#ffffff" } }),
            )
            .catch(() => "");
      setEnrollment({ ...issued, qr, purpose });
      requestAnimationFrame(() => card.current?.focus());
    } catch {
      setError("Couldn't make a code. Try again.");
    } finally {
      setBusy(false);
    }
  }

  function close() {
    setEnrollment(null);
    setExpired(null);
  }

  if (live) {
    const host = new URL(live.url).host;
    return (
      <section
        className={live.purpose ? "dv-code android" : "dv-code"}
        ref={card}
        tabIndex={-1}
        aria-labelledby="dv-code-title"
      >
        {live.qr ? (
          <div className="dv-qr">
            <a href={live.url} target="_blank" rel="noreferrer" aria-label="Open enrollment link">
              <img src={live.qr} width="176" height="176" alt="Scan to add a device" />
            </a>
          </div>
        ) : live.purpose ? (
          <span className="ic">
            <Smartphone className="i" />
          </span>
        ) : null}
        <div className="dv-steps">
          <b id="dv-code-title">{live.purpose ? "Add an Android phone" : "Add a device"}</b>
          {live.purpose ? (
            <p>Enter this code in the Chitti app. The phone then shows a number to approve here.</p>
          ) : (
            <p>
              Scan the QR code in a browser, or open <span className="dv-host">{host}</span> and enter this code.
            </p>
          )}
          <code className="dv-value">{live.code}</code>
          <p className="dv-timer" aria-live="off">
            Works once · expires in <span className="tnum">{countdownLabel(live.expiresAt, now)}</span>
          </p>
          <span className="dv-acts">
            <button type="button" className="btn sm" onClick={close}>
              Done
            </button>
          </span>
        </div>
      </section>
    );
  }

  if (expired) {
    return (
      <div className="pr place dv-expired">
        <span className="ic">
          <Plus className="i" />
        </span>
        <span className="grow">
          <b>That code expired</b>
          <span>Codes work for 10 minutes. Make a new one when the device is in your hand.</span>
        </span>
        <span className="dv-acts">
          <button type="button" className="btn ghost sm" onClick={close}>
            Cancel
          </button>
          <button
            type="button"
            className="btn sm"
            disabled={busy}
            onClick={() => void issue(expired === "android" ? "android" : undefined)}
          >
            New code
          </button>
        </span>
      </div>
    );
  }

  return (
    <>
      <button
        type="button"
        className="pr place dv-add"
        disabled={busy}
        aria-label="Add a device"
        aria-describedby="dv-add-line"
        onClick={() => void issue()}
      >
        <span className="ic add">
          <Plus className="i" />
        </span>
        <span className="grow">
          <b>{busy ? "Making a code…" : "Add a device"}</b>
          <span id="dv-add-line">
            {error || (empty ? "Open Chitti in a browser without Tailscale." : "Show a code to sign in a browser.")}
          </span>
        </span>
      </button>
      <button
        type="button"
        className="pr place dv-add"
        disabled={busy}
        aria-label="Add an Android phone"
        aria-describedby="dv-add-android-line"
        onClick={() => void issue("android")}
      >
        <span className="ic add">
          <Smartphone className="i" />
        </span>
        <span className="grow">
          <b>Add an Android phone</b>
          <span id="dv-add-android-line">Show a code to type in the Chitti app.</span>
        </span>
      </button>
    </>
  );
}

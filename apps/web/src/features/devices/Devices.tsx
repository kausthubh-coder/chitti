import { phoneDevice } from "@chitti/core/phone.logic";
import { DeviceEnrollmentCode, WebDevices as WebDevicesResponse } from "@chitti/core/protocol";
import { Monitor, Plus, Smartphone } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { z } from "zod";
import { client, useChitti, useNow } from "../../lib/store";
import { useRestView } from "../../lib/useRestView";
import "./devices.css";
import { countdownLabel } from "@chitti/core/enrollment.logic";
import { type DeviceRow, deviceRows, usedLabel } from "./devices.logic";
import { deviceRequest } from "./request";

const thisYear = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const otherYear = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });
const addedLabel = (at: number) =>
  (new Date(at).getFullYear() === new Date().getFullYear() ? thisYear : otherYear).format(at);
type Enrollment = z.infer<typeof DeviceEnrollmentCode> & { qr: string; purpose?: "android" };
type Loaded = z.infer<typeof WebDevicesResponse> & { publicLink: boolean };

async function loadDevices(request: (path: string) => Promise<Response>, path: string): Promise<Loaded> {
  const response = await request(path);
  if (response.status === 404) return { canEnroll: false, devices: [], publicLink: false };
  if (!response.ok) throw new Error();
  return { ...WebDevicesResponse.parse(await response.json()), publicLink: true };
}

export function Devices() {
  const { state } = useChitti();
  const now = useNow(1000);
  const { data: loaded, failed, retry } = useRestView("devices", "/api/devices", loadDevices);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [error, setError] = useState("");
  const phoneId = phoneDevice(state)?.id ?? null;
  const rows = deviceRows(loaded?.devices ?? [], Object.values(state.devices), phoneId);
  const requests = loaded?.deviceRequests?.filter(({ expiresAt }) => expiresAt > now) ?? [];

  async function decide(requestId: string, type: "device.approve" | "device.deny") {
    setError("");
    const result = await client.send({ type, requestId });
    if (!result.ok) setError(result.error ?? "Couldn't decide that request. Try again.");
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
      <h3 id="devices-title">Devices</h3>
      {loaded?.host ? <p>{loaded.host}</p> : null}
      <div className="panel" aria-busy={!loaded && !failed}>
        {requests.map(({ requestId, name, match, expiresAt }) => (
          <div key={requestId} className="pr place">
            <span className="grow">
              <b>{name} wants to join</b>
              <span>
                Compare {match} with your phone. Expires in {countdownLabel(expiresAt, now)}.
              </span>
            </span>
            <button type="button" onClick={() => void decide(requestId, "device.approve")}>
              Approve
            </button>
            <button type="button" onClick={() => void decide(requestId, "device.deny")}>
              Deny
            </button>
          </div>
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
                <span>
                  {[
                    row.kind === "android" ? "Android app" : "Web",
                    row.via,
                    usedLabel(row.lastUsedAt, now),
                    row.getsPhoneRequests ? "gets phone requests" : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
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
      <section className="dv-code" ref={card} tabIndex={-1} aria-labelledby="dv-code-title">
        <div className="dv-qr">
          {live.qr ? (
            <a href={live.url} target="_blank" rel="noreferrer" aria-label="Open enrollment link">
              <img src={live.qr} width="176" height="176" alt="Scan to add a device" />
            </a>
          ) : null}
        </div>
        <div className="dv-steps">
          <b id="dv-code-title">Add a device</b>
          {live.purpose ? (
            <p>Enter this code in the Chitti Android app.</p>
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
      <button type="button" disabled={busy} onClick={() => void issue("android")}>
        Add an Android phone
      </button>
    </>
  );
}

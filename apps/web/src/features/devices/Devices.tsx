import { stampLabel } from "@chitti/core/chat.logic";
import { phoneDevice } from "@chitti/core/phone.logic";
import { DeviceEnrollmentCode, WebDevices as WebDevicesResponse } from "@chitti/core/protocol";
import { Monitor, MonitorSmartphone, Smartphone } from "lucide-react";
import { useEffect, useState } from "react";
import type { z } from "zod";
import { client, useChitti, useNow } from "../../lib/store";
import { deviceRequest } from "./request";

const platforms = { android: "Android", web: "Web" } as const;
const routes = { android: "Android app", access: "Cloudflare Access", public: "Public link" };
const dates = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
type Enrollment = z.infer<typeof DeviceEnrollmentCode>;

export function Devices() {
  const { state } = useChitti();
  const now = useNow();
  const phone = phoneDevice(state);
  const [result, setResult] = useState<z.infer<typeof WebDevicesResponse> | null>(null);
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [qr, setQr] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const request = new AbortController();
    fetch("/api/devices", { signal: request.signal, cache: "no-store" })
      .then(async (response) => {
        if (response.status === 404) return;
        if (!response.ok) throw new Error();
        setResult(WebDevicesResponse.parse(await response.json()));
      })
      .catch(() => {
        if (!request.signal.aborted) setError("Couldn't load devices. Reload to try again.");
      });
    return () => request.abort();
  }, []);

  useEffect(() => {
    if (!enrollment) return;
    const timer = setTimeout(
      () => {
        setEnrollment(null);
        setQr("");
        setError("That code expired. Add a device to get a new one.");
      },
      Math.max(0, enrollment.expiresAt - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [enrollment]);

  async function add() {
    setBusy(true);
    setError("");
    try {
      const issued = DeviceEnrollmentCode.parse(await deviceRequest("/api/devices", "POST"));
      const image = await import("qrcode")
        .then(({ toDataURL }) => toDataURL(issued.url, { margin: 3, width: 176 }))
        .catch(() => "");
      setQr(image);
      setEnrollment(issued);
    } catch {
      setError("Couldn't create a code. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    if (!result) return;
    setBusy(true);
    setError("");
    try {
      await deviceRequest(`/api/devices/${id}`, "DELETE");
      setResult({ ...result, devices: result.devices.filter((device) => device.id !== id) });
    } catch {
      setError("Couldn't remove that device. Reload to check the list.");
    } finally {
      setBusy(false);
    }
  }

  const notificationDevices = Object.values(state.devices)
    .filter((device) => !result?.devices.some(({ id }) => id === device.id))
    .sort((a, b) => b.at - a.at);
  return (
    <div className="sec">
      <h3>Devices</h3>
      {result || error ? (
        <div className="panel">
          <div className="prrow">
            <div className="pr place">
              <span className="ic">
                <MonitorSmartphone className="i" />
              </span>
              <span className="grow">
                <b>Public link</b>
                <span>Devices that use the public link</span>
              </span>
            </div>
            {result?.canEnroll ? (
              <button
                type="button"
                className="btn connect"
                disabled={busy}
                onClick={() => {
                  if (enrollment) {
                    setEnrollment(null);
                    setQr("");
                  } else void add();
                }}
              >
                {enrollment ? "Done" : "Add a device"}
              </button>
            ) : null}
          </div>
          {error ? (
            <p className="meta pad" role="alert">
              {error}
            </p>
          ) : null}
          {enrollment ? (
            <div className="pad">
              <div>
                <p>
                  Scan the QR code or{" "}
                  <a href={new URL(enrollment.url).origin} target="_blank" rel="noreferrer">
                    open the public link
                  </a>{" "}
                  and enter this code.
                </p>
                <p>
                  <code>{enrollment.code}</code>
                </p>
                <p className="meta">Use the code once within 10 minutes.</p>
              </div>
              {qr ? (
                <a href={enrollment.url} target="_blank" rel="noreferrer" aria-label="Open enrollment link">
                  <img src={qr} width="176" height="176" alt="Scan to add a device" />
                </a>
              ) : null}
            </div>
          ) : null}
          {result?.devices.map((device) => (
            <div key={device.id} className="prrow">
              <div className="pr place">
                <span className="grow">
                  <b>{device.name}</b>
                  <span>
                    {routes[device.route]}
                    {phone?.id === device.id ? " · gets phone requests" : ""}
                  </span>
                  <span>Added {dates.format(device.addedAt)}</span>
                  <span>Last used {dates.format(device.lastUsedAt)}</span>
                </span>
              </div>
              <button
                type="button"
                className="btn connect"
                disabled={busy}
                aria-label={`Remove ${device.name}`}
                onClick={() => void remove(device.id)}
              >
                Remove
              </button>
            </div>
          ))}
          {result?.devices.length === 0 && !enrollment ? <p className="meta pad">No devices added yet.</p> : null}
        </div>
      ) : null}
      {notificationDevices.length || !result?.devices.some(({ route }) => route === "android") ? (
        <div className="panel">
          {notificationDevices.map((d) => {
            const seen = stampLabel(d.at, now);
            const Icon = d.platform === "android" ? Smartphone : Monitor;
            return (
              <div key={d.id} className="prrow">
                <div className="pr place">
                  <span className="ic">
                    <Icon className="i" />
                  </span>
                  <span className="grow">
                    <b>{d.name}</b>
                    <span>
                      {[
                        platforms[d.platform],
                        d.id === phone?.id ? "gets phone requests" : "",
                        `last seen ${seen.day.toLowerCase()}, ${seen.time.replace(/^at /, "")}`,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                </div>
                <button
                  type="button"
                  className="btn connect"
                  aria-label={`Remove ${d.name}`}
                  onClick={() => client.send({ type: "device.remove", deviceId: d.id })}
                >
                  Remove
                </button>
              </div>
            );
          })}
          {notificationDevices.length ? null : (
            <p className="meta pad">None yet. Open Chitti on your Android phone to add it.</p>
          )}
        </div>
      ) : null}
    </div>
  );
}

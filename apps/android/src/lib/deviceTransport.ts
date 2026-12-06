import { ChittiNotifications } from "../../modules/chitti-notifications";
import { withDeviceSession } from "./deviceSession.logic";
import { openSocketWithDeviceSession } from "./deviceSocket.logic";
import { enrollmentServer } from "./server";

const NativeWebSocket = WebSocket as unknown as new (
  url: string,
  protocols: undefined,
  options: { headers: Record<string, string> },
) => WebSocket;

function sessionFor(server: string) {
  const enrollment = enrollmentServer(server);
  if (!enrollment) return null;
  return (rejected: string | null) =>
    ChittiNotifications?.deviceSession(enrollment, rejected, server) ?? Promise.resolve(null);
}

export function fetchFrom(server: string, path: string, init?: RequestInit) {
  if (!server || !path.startsWith("/") || path.startsWith("//") || path.includes("\\"))
    throw new Error("Invalid Chitti address.");
  return withDeviceSession(
    sessionFor(server),
    (device) => {
      const headers = new Headers(init?.headers);
      for (const [name, value] of Object.entries(device)) headers.set(name, value);
      return fetch(`${server}${path}`, { ...init, headers, redirect: "error" });
    },
    (response) => response.status === 401,
  );
}

export function openDeviceSocket(server: string, url: string, signal: AbortSignal) {
  return openSocketWithDeviceSession(
    sessionFor(server),
    (headers) => new NativeWebSocket(url, undefined, { headers }),
    signal,
  );
}

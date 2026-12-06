import { ChittiNotifications } from "../../modules/chitti-notifications";
import { DEVICE_HEADER, withDeviceSession } from "./deviceSession.logic";
import { usesDeviceLogin } from "./server";

const NativeWebSocket = WebSocket as unknown as new (
  url: string,
  protocols: undefined,
  options: { headers: Record<string, string> },
) => WebSocket;

function sessionFor(server: string) {
  if (!usesDeviceLogin(server)) return null;
  return (rejected: string | null) => ChittiNotifications?.deviceSession(server, rejected) ?? Promise.resolve(null);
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

export async function openDeviceSocket(server: string, url: string, signal: AbortSignal) {
  const result = await withDeviceSession(
    sessionFor(server),
    (headers) =>
      new Promise<{ socket?: WebSocket; unauthorized?: boolean }>((resolve, reject) => {
        if (signal.aborted) return reject(new Error("Connection closed."));
        const ws = new NativeWebSocket(url, undefined, { headers });
        const cleanup = () => {
          signal.removeEventListener("abort", abort);
          ws.removeEventListener("open", opened);
          ws.removeEventListener("close", closed);
        };
        const abort = () => {
          cleanup();
          ws.close();
          reject(new Error("Connection closed."));
        };
        const opened = () => {
          cleanup();
          ws.addEventListener("close", (event) => {
            const token = headers[DEVICE_HEADER];
            if (token && [4401, 4403].includes(event.code ?? 0)) sessionFor(server)?.(token).catch(() => {});
          });
          resolve({ socket: ws });
        };
        const closed = (event: WebSocketCloseEvent) => {
          cleanup();
          resolve({ unauthorized: /HTTP 101 response but was ['"]?401\b/.test(event.reason ?? "") });
        };
        signal.addEventListener("abort", abort);
        ws.addEventListener("open", opened);
        ws.addEventListener("close", closed);
      }),
    ({ unauthorized }) => unauthorized === true,
  );
  if (!result.socket) throw new Error("Couldn't connect to Chitti.");
  return result.socket;
}

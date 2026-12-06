import { DEVICE_REMOVED_CODE } from "@chitti/core/protocol";
import { DEVICE_HEADER, type DeviceSessionProvider, withDeviceSession } from "./deviceSession.logic";

export async function openSocketWithDeviceSession(
  session: DeviceSessionProvider | null,
  connect: (headers: Record<string, string>) => WebSocket,
  signal: AbortSignal,
) {
  const result = await withDeviceSession(
    session,
    (headers) =>
      new Promise<{ socket?: WebSocket; unauthorized?: boolean }>((resolve, reject) => {
        if (signal.aborted) return reject(new Error("Connection closed."));
        const ws = connect(headers);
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
            if (token && event.code === DEVICE_REMOVED_CODE) session?.(token).catch(() => {});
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

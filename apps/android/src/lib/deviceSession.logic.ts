export const DEVICE_HEADER = "x-chitti-device";

export function serverOrigin(value: string): string | null {
  const address = value.trim();
  if (!/^https?:\/\/[^\s/?#@\\]+\/?$/.test(address)) return null;
  try {
    const url = new URL(address);
    if (!url.hostname || url.username || url.password) return null;
    if (url.pathname !== "/" || url.search || url.hash) return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function deviceOrigin(server: string, production: string, development: string | null = null) {
  return server.startsWith("https://") && (server === production || server === development);
}

export type DeviceSessionProvider = (rejected: string | null) => Promise<string | null>;

export async function withDeviceSession<T>(
  session: DeviceSessionProvider | null,
  send: (headers: Record<string, string>) => Promise<T>,
  unauthorized: (response: T) => boolean,
): Promise<T> {
  if (!session) return send({});
  const token = await session(null);
  if (!token) throw new Error("Connect to Chitti again.");
  const result = await send({ [DEVICE_HEADER]: token });
  if (!unauthorized(result)) return result;
  const fresh = await session(token);
  if (!fresh) throw new Error("Connect to Chitti again.");
  return send({ [DEVICE_HEADER]: fresh });
}

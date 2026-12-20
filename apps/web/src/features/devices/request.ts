export class DeviceRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export async function deviceRequest(
  path: string,
  method: "POST" | "DELETE",
  body?: unknown,
  signal?: AbortSignal,
): Promise<unknown> {
  const response = await fetch(path, {
    method,
    signal,
    cache: "no-store",
    headers: { "content-type": "application/json", "x-chitti": "1" },
    body: JSON.stringify(body ?? {}),
  });
  if (response.status === 204) return null;
  const result = await response.json().catch(() => null);
  if (!response.ok) {
    throw new DeviceRequestError(
      typeof result?.error === "string" ? result.error : "Chitti couldn't finish that request.",
      response.status,
    );
  }
  return result;
}

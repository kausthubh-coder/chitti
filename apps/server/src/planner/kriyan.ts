export const KRIYAN_API = "https://kriyan.app";

export type Kriyan = { call<T>(op: string, input?: Record<string, unknown>): Promise<T> };

export class KriyanError extends Error {}

export function kriyanClient(
  token: () => Promise<string | null>,
  base = KRIYAN_API,
  fetcher: typeof fetch = fetch,
): Kriyan {
  return {
    async call<T>(op: string, input: Record<string, unknown> = {}) {
      const secret = await token();
      if (!secret)
        throw new KriyanError(
          "Chitti has no kriyan token yet: Kausthubh needs to save one in 1Password (vault agent, item kriyan).",
        );
      const res = await fetcher(`${base.replace(/\/+$/, "")}/api/v1/${op}`, {
        method: "POST",
        headers: { authorization: `Bearer ${secret}`, "content-type": "application/json", "user-agent": "chitti" },
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(30_000),
      });
      const body = (await res.json().catch(() => null)) as { result?: T; error?: string } | null;
      if (!res.ok || !body || body.error !== undefined)
        throw new KriyanError(body?.error ?? `kriyan answered ${res.status}`);
      return body.result as T;
    },
  };
}

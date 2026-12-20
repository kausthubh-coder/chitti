import type { RestView } from "@chitti/core/protocol";
import { useEffect, useState } from "react";
import { useChitti } from "./store";

async function readJson<T>(request: (path: string) => Promise<Response>, path: string): Promise<T> {
  const response = await request(path);
  if (!response.ok) throw new Error(`Chitti answered ${response.status}`);
  return response.json() as Promise<T>;
}

export function useRestView<T>(
  view: RestView | null,
  path: string,
  load: (request: (path: string) => Promise<Response>, path: string) => Promise<T> = readJson,
) {
  const { views, hasState } = useChitti();
  const version = view ? views[view] : 0;
  const [data, setData] = useState<T | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    void version;
    void attempt;
    void hasState;
    const request = new AbortController();
    setLoading(true);
    setFailed(false);
    load((url) => fetch(url, { signal: request.signal, cache: "no-store" }), path)
      .then((value) => {
        if (!request.signal.aborted) setData(value);
      })
      .catch(() => {
        if (!request.signal.aborted) setFailed(true);
      })
      .finally(() => {
        if (!request.signal.aborted) setLoading(false);
      });
    return () => request.abort();
  }, [path, version, hasState, load, attempt]);
  return { data, failed, loading, retry: () => setAttempt((n) => n + 1) };
}

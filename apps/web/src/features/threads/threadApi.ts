import type { T3Thread, ThreadDetail } from "@chitti/core/protocol";
import { detailEvery, detailKey, type ThreadAct, type ThreadBodies } from "@chitti/core/threadView.logic";
import { useCallback, useEffect, useRef, useState } from "react";

const UNREACHABLE = "Couldn't reach Chitti. Try again.";

export const threadPath = (threadId: string) => `/api/t3/threads/${encodeURIComponent(threadId)}`;

async function post(threadId: string, action: string, body: object): Promise<string | null> {
  try {
    const response = await fetch(`${threadPath(threadId)}/${action}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    const result = (await response.json()) as { ok: boolean; error?: string };
    return result.ok ? null : (result.error ?? "T3 Code didn't take it.");
  } catch {
    return UNREACHABLE;
  }
}

export function useThreadAct(threadId: string, onDone?: () => void) {
  const [busy, setBusy] = useState<keyof ThreadBodies | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef(false);
  const act: ThreadAct = async (action, body) => {
    if (pending.current) return false;
    pending.current = true;
    setBusy(action);
    setError(null);
    const failed = await post(threadId, action, body);
    pending.current = false;
    setBusy(null);
    setError(failed);
    if (!failed) onDone?.();
    return !failed;
  };
  return { busy, error, act };
}

export function useThreadDetail(thread: T3Thread) {
  const [detail, setDetail] = useState<ThreadDetail | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const reload = useCallback(() => setRound((n) => n + 1), []);
  const { id } = thread;
  const key = detailKey(thread);
  const every = detailEvery(thread);
  useEffect(() => {
    void key;
    void round;
    const request = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      if (!document.hidden) {
        try {
          const response = await fetch(threadPath(id), { signal: request.signal, cache: "no-store" });
          const body = (await response.json()) as ThreadDetail & { error?: string };
          if (request.signal.aborted) return;
          if (response.ok) setDetail(body);
          setProblem(response.ok ? null : (body.error ?? "T3 Code didn't answer."));
        } catch {
          if (request.signal.aborted) return;
          setProblem(UNREACHABLE);
        }
      }
      timer = setTimeout(load, every);
    };
    void load();
    return () => {
      request.abort();
      clearTimeout(timer);
    };
  }, [id, key, every, round]);
  return { detail, problem, reload };
}

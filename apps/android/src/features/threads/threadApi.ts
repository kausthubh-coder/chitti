import type { T3Thread, ThreadDetail } from "@chitti/core/protocol";
import { detailEvery, detailKey, type ThreadAct, type ThreadBodies } from "@chitti/core/threadView.logic";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { feel } from "../../lib/haptics";
import { fetchChitti, postPrivate } from "../../lib/store";

export const threadPath = (threadId: string) => `/api/t3/threads/${encodeURIComponent(threadId)}`;

export function useThreadAct(threadId: string, onDone?: () => void) {
  const [busy, setBusy] = useState<keyof ThreadBodies | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef(false);
  const act: ThreadAct = async (action, body) => {
    if (pending.current) return false;
    pending.current = true;
    feel.commit();
    setBusy(action);
    setError(null);
    const failed = await postPrivate(`${threadPath(threadId)}/${action}`, body, "T3 Code didn't take it.");
    pending.current = false;
    setBusy(null);
    setError(failed);
    if (!failed) {
      feel.success();
      onDone?.();
    }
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
    const load = async () => {
      try {
        const response = await fetchChitti(threadPath(id), { signal: request.signal, cache: "no-store" });
        const body = (await response.json()) as ThreadDetail & { error?: string };
        if (request.signal.aborted) return;
        if (response.ok) setDetail(body);
        setProblem(response.ok ? null : (body.error ?? "T3 Code didn't answer."));
      } catch {
        if (!request.signal.aborted) setProblem("Couldn't reach Chitti. Try again.");
      }
    };
    void load();
    const timer = setInterval(() => {
      if (AppState.currentState === "active") void load();
    }, every);
    const back = AppState.addEventListener("change", (next) => {
      if (next === "active") void load();
    });
    return () => {
      request.abort();
      clearInterval(timer);
      back.remove();
    };
  }, [id, key, every, round]);
  return { detail, problem, reload };
}

import { expect, test } from "bun:test";
import type { NativeCallState } from "../../../modules/chitti-notifications";
import { createCallStore, onCall } from "./callStore.logic";

const live: NativeCallState = {
  phase: "live",
  botId: "school",
  callId: "one",
  generation: 1,
  assistant: false,
  ongoing: true,
  muted: false,
  speaker: false,
  error: null,
  voice: "listening",
  activity: null,
  heard: null,
  saying: null,
  running: null,
  notice: null,
};

test("remount and foreground recover missed native changes without starting audio", () => {
  let state: NativeCallState | undefined;
  const store = createCallStore(() => state);
  expect(store.snapshot().phase).toBe("idle");
  state = live;
  const stop = store.subscribe(() => {});
  expect(store.snapshot()).toMatchObject({ ...live, full: true });
  store.publish({ ...store.snapshot(), full: false });
  state = { ...live, muted: true, speaker: true, resumeRequired: true };
  store.refresh();
  expect(store.snapshot()).toMatchObject({ ...state, full: false });
  stop();
  state = { ...live, generation: 3, callId: "two" };
  store.subscribe(() => {});
  expect(store.snapshot()).toMatchObject({ ...state, full: true });
  state = { ...live, phase: "idle", generation: 4, callId: null, botId: null, ongoing: false };
  store.refresh();
  expect(onCall(store.snapshot())).toBe(false);
});

test("only a continued assistant conversation gets regular call controls", () => {
  const brief = { ...live, assistant: true, ongoing: false };
  expect(onCall(brief)).toBe(false);
  expect(onCall({ ...brief, ongoing: true })).toBe(true);
  expect(onCall({ ...brief, ongoing: true, phase: "connecting" })).toBe(true);
  expect(onCall({ ...brief, ongoing: true, phase: "error" })).toBe(false);
});

test("a continued assistant keeps its controls through connection loss and recovery", () => {
  let state: NativeCallState = { ...live, assistant: true, ongoing: false };
  const store = createCallStore(() => ({ ...state }));
  state = { ...state, ongoing: true };
  store.refresh();
  expect(onCall(store.snapshot())).toBe(true);
  store.publish({ ...store.snapshot(), full: false });
  state = { ...state, phase: "connecting", reconnecting: true };
  store.refresh();
  expect(store.snapshot()).toMatchObject({ full: false, callId: "one", reconnecting: true });
  expect(onCall(store.snapshot())).toBe(true);
  state = { ...state, phase: "live", reconnecting: false };
  store.refresh();
  expect(store.snapshot()).toMatchObject({ full: false, callId: "one", reconnecting: false });
  const recovered = store.snapshot();
  store.refresh();
  expect(store.snapshot()).toBe(recovered);
});

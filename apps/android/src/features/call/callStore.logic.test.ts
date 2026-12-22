import { expect, test } from "bun:test";
import type { NativeCallState } from "../../../modules/chitti-notifications";
import { createCallStore, onCall, speakerSwap } from "./callStore.logic";

const live: NativeCallState = {
  phase: "live",
  botId: "school",
  callId: "one",
  generation: 1,
  assistant: false,
  ongoing: true,
  muted: false,
  error: null,
  noVoice: false,
  reconnecting: false,
  held: false,
  sound: null,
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
  expect(store.snapshot()).toMatchObject({ ...live, panel: "transcript" });
  store.publish({ ...store.snapshot(), panel: "settings" });
  state = { ...live, muted: true, held: true };
  store.refresh();
  expect(store.snapshot()).toMatchObject({ ...state, panel: "settings" });
  stop();
  state = { ...live, generation: 3, callId: "two" };
  store.subscribe(() => {});
  expect(store.snapshot()).toMatchObject({ ...state, panel: "transcript" });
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
  store.publish({ ...store.snapshot(), panel: "settings" });
  state = { ...state, phase: "connecting", reconnecting: true };
  store.refresh();
  expect(store.snapshot()).toMatchObject({ panel: "settings", callId: "one", reconnecting: true });
  expect(onCall(store.snapshot())).toBe(true);
  state = { ...state, phase: "live", reconnecting: false };
  store.refresh();
  expect(store.snapshot()).toMatchObject({ panel: "settings", callId: "one", reconnecting: false });
  const recovered = store.snapshot();
  store.refresh();
  expect(store.snapshot()).toBe(recovered);
});

test("the speaker button goes to the speaker, and back to headphones before the earpiece", () => {
  const sound = (now: string, ...kinds: string[]) =>
    JSON.stringify({ now, choices: kinds.map((kind) => ({ id: kind, name: kind, kind })) });
  expect(speakerSwap(sound("earpiece", "speaker", "earpiece"))?.kind).toBe("speaker");
  expect(speakerSwap(sound("speaker", "speaker", "earpiece"))?.kind).toBe("earpiece");
  expect(speakerSwap(sound("speaker", "earpiece", "speaker", "bluetooth"))?.kind).toBe("bluetooth");
  expect(speakerSwap(sound("speaker", "speaker"))).toBeNull();
  expect(speakerSwap(null)).toBeNull();
});

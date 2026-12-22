import { expect, test } from "bun:test";
import type { Voice, VoiceEvent, VoiceStart } from "./voice.ts";
import { voiceOf } from "./voiceOf.ts";

function loginVoice(name: string) {
  const heard: string[] = [];
  let sessions = 0;
  const voice: Voice = {
    async prepare() {
      return `${name}-prepared`;
    },
    async start(start: VoiceStart, on: (event: VoiceEvent) => void) {
      const session = start.thread.session ?? `${name}-${++sessions}`;
      heard.push(`start ${start.thread.session}`);
      on({ type: "session", session });
      return { sdp: "answer", session };
    },
    async speak(session, text) {
      heard.push(`${session} says ${text}`);
    },
    async note(session, text) {
      heard.push(`${session} notes ${text}`);
    },
    async stop(session) {
      heard.push(`stop ${session}`);
    },
  };
  return { voice, heard };
}

const call = (session: string | null): VoiceStart => ({
  thread: { session, cwd: "/", instructions: "" },
  sdp: "offer",
  prompt: "",
  coordinate: async () => true,
  context: [],
  voice: "cove",
  callId: "call",
});

test("a call stays with the login that started it, and the next call uses the login with room", async () => {
  const first = loginVoice("first");
  const second = loginVoice("second");
  let current: Voice | null = first.voice;
  const voice = voiceOf(() => current);
  const { session } = await voice.start(call(await voice.prepare(call(null).thread)), () => {});
  expect(session).toBe("first-prepared");
  current = second.voice;
  await voice.speak(session, "hello");
  const next = await voice.start(call(session), () => {});
  expect(next.session).toBe("second-1");
  await voice.note(next.session, "news");
  await voice.stop(session);
  expect(first.heard).toEqual(["start first-prepared", "first-prepared says hello", "stop first-prepared"]);
  expect(second.heard).toEqual(["start null", "second-1 notes news"]);
  current = null;
  await expect(voice.start(call(null), () => {})).rejects.toThrow("No login can take a call right now.");
});

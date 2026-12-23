import { afterEach, expect, spyOn, test } from "bun:test";
import wrtc from "@roamhq/wrtc";
import type { CodexLiveEvent } from "../harness/codex/codexHarness.ts";
import type { Limits } from "../harness/harness.ts";
import { codexVoice, resetIn } from "./codexVoice.ts";
import { tone } from "./fakeVoice.ts";
import type { VoiceEvent } from "./voice.ts";

const { RTCPeerConnection, nonstandard } = wrtc;
const closing: (() => void)[] = [];
afterEach(() => {
  for (const close of closing.splice(0)) close();
});

async function until(check: () => unknown, what: string) {
  const deadline = Date.now() + 8_000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await Bun.sleep(10);
  }
}

function login(problem?: string) {
  const said: string[] = [];
  const far = { heard: 0, closed: false, tell: (_: CodexLiveEvent) => {} };
  const source = new nonstandard.RTCAudioSource();
  let signedIn = true;
  let limits: Limits | null = null;
  return {
    said,
    far,
    signOut: () => {
      signedIn = false;
    },
    limitedUntil: (resetsAt: number) => {
      limits = { windows: [{ usedPercent: 100, resetsAt }] } as never;
    },
    play() {
      const timer = setInterval(() => {
        const samples = Int16Array.from({ length: 480 }, (_, i) => Math.round(9_000 * Math.sin(i * 0.0785)));
        source.onData({ samples, sampleRate: 48_000, bitsPerSample: 16, channelCount: 1, numberOfFrames: 480 });
      }, 10);
      closing.push(() => clearInterval(timer));
    },
    account: async () => ({ signedIn }) as never,
    limits: async () => limits,
    async live({ sdp }: { sdp: string }, on: (event: CodexLiveEvent) => void) {
      if (problem) throw new Error(problem);
      const peer = new RTCPeerConnection();
      closing.push(() => peer.close());
      peer.addTrack(source.createTrack());
      peer.ontrack = ({ track }) => {
        const sink = new nonstandard.RTCAudioSink(track);
        sink.ondata = ({ samples }: { samples: Int16Array }) => {
          if (samples.some((v) => Math.abs(v) > 1_000)) far.heard += samples.length;
        };
        closing.push(() => sink.stop());
      };
      await peer.setRemoteDescription({ type: "offer", sdp });
      await peer.setLocalDescription(await peer.createAnswer());
      if (peer.iceGatheringState !== "complete")
        await new Promise<void>((done) => {
          peer.onicegatheringstatechange = () => peer.iceGatheringState === "complete" && done();
        });
      far.tell = on;
      return {
        sdp: peer.localDescription!.sdp,
        say: (text: string) => said.push(text),
        note: (text: string) => said.push(`note: ${text}`),
        close: () => {
          far.closed = true;
        },
      } as never;
    },
  };
}

const brief = {
  callId: "c1",
  botId: "school",
  voice: "school",
  speed: "faster",
  language: "es",
  prompt: "You are school.",
  opener: "Hey, it's school.",
} as const;

test("a Codex call carries his voice there and the bot's back, with its words and handoffs", async () => {
  const codex = login();
  const events: VoiceEvent[] = [];
  const line = await codexVoice("Codex", codex).open(brief, (event) => events.push(event));
  closing.push(() => line.close());
  codex.play();
  await until(() => events.filter((e) => e.type === "audio").length > 20, "the bot's sound");
  for (let i = 0; i < 20; i++) line.hear(tone(20));
  await until(() => codex.far.heard > 0, "his sound");
  events.length = 0;
  codex.far.tell({ type: "caption", role: "you", text: "Move my " });
  codex.far.tell({ type: "caption", role: "you", text: "lab." });
  codex.far.tell({ type: "said", role: "you", text: "Move my lab." });
  codex.far.tell({ type: "handoff", request: "Move his lab." });
  codex.far.tell({ type: "caption", role: "you", text: "Thanks" });
  expect(events.filter((e) => e.type !== "audio")).toEqual([
    { type: "caption", role: "you", text: "Move my " },
    { type: "caption", role: "you", text: "Move my lab." },
    { type: "said", role: "you", text: "Move my lab." },
    { type: "handoff", request: "Move his lab." },
    { type: "caption", role: "you", text: "Thanks" },
  ]);
  line.say("Moved.", false);
  line.note("Still working.");
  expect(codex.said).toEqual(["Moved.", "note: Still working."]);
  line.close();
  expect(codex.far.closed).toBe(true);
});

test("when its audio process is killed mid-call, the line closes once so the call can move on", async () => {
  const codex = login();
  const spawn = spyOn(Bun, "spawn");
  const events: VoiceEvent[] = [];
  await codexVoice("Codex", codex).open(brief, (event) => events.push(event));
  const child = spawn.mock.results[0]!.value as Bun.Subprocess;
  spawn.mockRestore();
  child.kill("SIGKILL");
  await until(() => events.some((e) => e.type === "closed"), "the line to close");
  await Bun.sleep(50);
  expect(events.filter((e) => e.type === "closed")).toEqual([
    { type: "closed", blocked: { why: "stopped answering" } },
  ]);
  expect(codex.far.closed).toBe(true);
});

test("a login that is signed out or at its limit says so, with the time it comes back", async () => {
  const codex = login();
  const voice = codexVoice("Codex", codex);
  expect(await voice.blocked()).toBeNull();
  codex.signOut();
  expect(await voice.blocked()).toEqual({ why: "isn't signed in" });
  const message = "You've hit your usage limit. Try again at Dec 26th, 2099 10:46 AM.";
  const until = new Date(2099, 11, 26, 10, 46).getTime();
  expect(resetIn(message)).toBe(until);
  expect(
    await codexVoice("Codex", login(message))
      .open(brief, () => {})
      .catch((error) => error.blocked),
  ).toEqual({ why: "is at its limit", until });
});

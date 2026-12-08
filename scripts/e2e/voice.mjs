import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith("--")));
const [web = "http://127.0.0.1:5465", bot = "school"] = args.filter((a) => !a.startsWith("--"));
const runs = Number(process.env.RUNS ?? 1);
const dir = new URL("../../.verify/voice/", import.meta.url).pathname;
const pinFile = new URL("../../apps/server/src/harness/codex/codexRealtime.pin.json", import.meta.url).pathname;
mkdirSync(dir, { recursive: true });
const wav = `${dir}question.wav`;
if (!existsSync(wav)) {
  execFileSync("say", ["-o", `${dir}question.aiff`, "What is seven times eight?"]);
  execFileSync("ffmpeg", [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-i",
    `${dir}question.aiff`,
    "-ar",
    "48000",
    "-ac",
    "1",
    wav,
  ]);
}

const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--autoplay-policy=no-user-gesture-required"],
});
const context = await browser.newContext({ permissions: ["microphone"] });
await context.route("**/__ask.wav", (route) => route.fulfill({ body: readFileSync(wav), contentType: "audio/wav" }));
const page = await context.newPage();
await page.goto(`${web}/__voice`);

async function once() {
  const legs = await page.evaluate(
    async ({ bot }) => {
      const t0 = performance.now();
      const at = {};
      const mark = (k) => (at[k] ??= Math.round(performance.now() - t0));
      const json = (path, body) =>
        fetch(path, {
          method: "POST",
          headers: { "content-type": "application/json", "x-chitti": "1" },
          body: JSON.stringify(body),
        }).then((r) => r.json());
      const assist = json("/api/commands", {
        commandId: crypto.randomUUID(),
        command: { type: "assist.context", context: null, lastBotId: bot },
      });
      const ctx = new AudioContext({ sampleRate: 48000 });
      await ctx.resume();
      const mic = ctx.createMediaStreamDestination();
      const pc = new RTCPeerConnection();
      pc.addTrack(mic.stream.getAudioTracks()[0], mic.stream);
      pc.createDataChannel("oai-events");
      let heardAt = null;
      let speechEnd = Infinity;
      pc.ontrack = (e) => {
        const stream = new MediaStream([e.track]);
        const sink = new Audio();
        sink.srcObject = stream;
        sink.muted = true;
        sink.play().catch(() => {});
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        ctx.createMediaStreamSource(stream).connect(analyser);
        const buf = new Float32Array(analyser.fftSize);
        const poll = () => {
          analyser.getFloatTimeDomainData(buf);
          let sum = 0;
          for (const v of buf) sum += v * v;
          const now = performance.now();
          if (Math.sqrt(sum / buf.length) > 0.01 && now > speechEnd && heardAt === null) heardAt = now;
          if (heardAt === null) setTimeout(poll, 10);
        };
        poll();
      };
      await pc.setLocalDescription(await pc.createOffer());
      mark("offer");
      const reply = await json("/api/calls", {
        botId: bot,
        sdp: pc.localDescription.sdp,
        assistant: { context: null },
      });
      mark("answer");
      if (!reply.ok) return { at, error: reply.error };
      await pc.setRemoteDescription({ type: "answer", sdp: reply.sdp });
      await new Promise((resolve, reject) => {
        if (pc.connectionState === "connected") resolve();
        pc.onconnectionstatechange = () => {
          if (pc.connectionState === "connected") resolve();
          if (pc.connectionState === "failed") reject(new Error("WebRTC failed"));
        };
      });
      mark("ready");
      await json(`/api/calls/${reply.callId}/connected`, {});
      await assist;
      await new Promise((r) => setTimeout(r, 400));
      const speech = await ctx.decodeAudioData(await (await fetch("/__ask.wav")).arrayBuffer());
      const source = ctx.createBufferSource();
      source.buffer = speech;
      source.connect(mic);
      mark("speechStart");
      source.start();
      speechEnd = performance.now() + speech.duration * 1000;
      const deadline = performance.now() + 30_000;
      while (heardAt === null && performance.now() < deadline) await new Promise((r) => setTimeout(r, 20));
      at.speechEnd = Math.round(speechEnd - t0);
      if (heardAt !== null) at.firstAudio = Math.round(heardAt - t0);
      return { at, callId: reply.callId };
    },
    { bot },
  );
  if (legs.error) throw new Error(`the session didn't start: ${legs.error}`);
  const state = async () => (await (await fetch(`${web}/api/state`)).json()).bots[bot];
  const call = async () => (await state()).items.find((i) => i.id === legs.callId);
  let item = await call();
  for (let i = 0; i < 60 && !item?.lines.some((l) => l.role === "bot" && /56|fifty[- ]six/i.test(l.text)); i++) {
    await new Promise((r) => setTimeout(r, 500));
    item = await call();
  }
  await fetch(`${web}/api/commands`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-chitti": "1" },
    body: JSON.stringify({
      commandId: crypto.randomUUID(),
      command: { type: "call.end", botId: bot, callId: legs.callId },
    }),
  });
  const lines = (item?.lines ?? []).map((l) => `${l.role}: ${l.text}`);
  const heard = item?.lines.some((l) => l.role === "you" && /seven times eight/i.test(l.text));
  const answered = item?.lines.some((l) => l.role === "bot" && /56|fifty[- ]six/i.test(l.text));
  const chatter = item?.lines.filter((l) => l.role === "bot" && !/56|fifty[- ]six/i.test(l.text)).map((l) => l.text);
  const { at } = legs;
  const report = {
    sessionReady: at.ready,
    offer: at.offer,
    macAnswer: at.answer - at.offer,
    connect: at.ready - at.answer,
    firstAudioAfterSpeech: at.firstAudio === undefined ? null : at.firstAudio - at.speechEnd,
    heard: Boolean(heard),
    answered: Boolean(answered),
    chatter,
    status: item?.status ?? "gone",
    error: item?.error,
    lines,
  };
  console.log(JSON.stringify(report));
  if (!heard || !answered || at.firstAudio === undefined)
    throw new Error("the bot didn't hear the question or answer it");
  if (chatter?.length) throw new Error(`the bot said more than the answer: ${chatter.join(" | ")}`);
  return report;
}

const reports = [];
for (let i = 0; i < runs; i++) reports.push(await once());
await browser.close();
if (runs > 1) {
  const median = (key) => reports.map((r) => r[key]).sort((a, b) => a - b)[Math.floor(runs / 2)];
  console.log(
    `median of ${runs}: session ready ${median("sessionReady")} ms, first audio ${median("firstAudioAfterSpeech")} ms after he stops`,
  );
}
if (flags.has("--pin")) {
  const codex = execFileSync("codex", ["--version"], { encoding: "utf8" }).trim().split(/\s+/).at(-1);
  writeFileSync(pinFile, `${JSON.stringify({ codex }, null, 2)}\n`);
  console.log(`pinned realtime voice to codex ${codex}`);
}
console.log("ok");

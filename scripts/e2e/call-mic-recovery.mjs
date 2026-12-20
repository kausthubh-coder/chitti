import assert from "node:assert/strict";
import { chromium, firefox } from "playwright-core";

const build = await Bun.build({ entrypoints: ["apps/web/src/features/call/callSession.ts"], target: "browser" });
if (!build.success) throw new AggregateError(build.logs);
const bundle = await build.outputs[0].text();

async function loadSession(browser) {
  const page = await browser.newPage(
    browser.browserType().name() === "chromium" ? { permissions: ["microphone"] } : {},
  );
  await page.route("**/*", (route) =>
    route.request().url().endsWith("/session.js")
      ? route.fulfill({ contentType: "application/javascript", body: bundle })
      : route.fulfill({ contentType: "text/html", body: "<!doctype html>" }),
  );
  await page.routeWebSocket("**/ws", () => {});
  await page.goto("http://127.0.0.1/");
  return page;
}

async function scenarios(browser) {
  const page = await loadSession(browser);
  await page.clock.install({ time: new Date(2026, 0, 1) });
  await page.clock.pauseAt(new Date(2026, 0, 1, 0, 0, 1));
  await page.evaluate(async () => {
    const { calls } = await import("/session.js");
    const ctx = new AudioContext();
    window.calls = calls;
    window.start = (mode) => {
      calls.ended();
      const tracks = [];
      const opens = [];
      const requests = [];
      const peers = [];
      const gate = Promise.withResolvers();
      const test = { tracks, opens, requests, peers, resume: gate.resolve, energy: 0 };
      window.test = test;
      window.fetch = async (path) => {
        requests.push(path);
        return Response.json({ ok: true, callId: "one", sdp: "fake answer" });
      };
      navigator.mediaDevices.getUserMedia = async (constraints) => {
        opens.push(constraints);
        if (opens.length === 2) {
          if (mode === "hold-open") await gate.promise;
          if (mode === "denied") throw new DOMException("Denied", "NotAllowedError");
          if (mode === "empty") return new MediaStream();
          if (mode === "same") return new MediaStream([tracks[0]]);
        }
        const { stream } = ctx.createMediaStreamDestination();
        if (mode === "extra") stream.addTrack(ctx.createMediaStreamDestination().stream.getAudioTracks()[0]);
        tracks.push(...stream.getAudioTracks());
        if (opens.length === 2 && mode === "ended") tracks[1].stop();
        return stream;
      };
      window.RTCPeerConnection = class {
        connectionState = "new";
        iceGatheringState = "complete";
        constructor() {
          peers.push(this);
        }
        addTrack(track) {
          this.sender = {
            track,
            async getStats() {
              if (mode === "hold-read") await gate.promise;
              if (mode === "no-stats") throw new Error("Stats unavailable");
              const source = {
                type: "media-source",
                kind: "audio",
                trackIdentifier: track.id,
                totalAudioEnergy: test.energy,
                totalSamplesDuration: mode === "no-samples" ? 0 : 5,
              };
              return new Map([["mic", source]]);
            },
            async replaceTrack(next) {
              if (mode === "hold-swap") await gate.promise;
              if (mode === "swap-fails") throw new Error("Cannot swap");
              this.track = next;
            },
          };
          return this.sender;
        }
        createDataChannel() {}
        async createOffer() {
          return { type: "offer", sdp: "fake offer" };
        }
        async setLocalDescription(description) {
          this.localDescription = description;
        }
        async setRemoteDescription() {
          test.firstEnded = tracks[0].onended;
          if (mode !== "connecting") this.connect();
        }
        connect() {
          this.connectionState = "connected";
          this.onconnectionstatechange();
        }
        close() {
          this.connectionState = "closed";
        }
      };
      calls.start("school");
    };
    window.snapshot = () => {
      const { tracks, peers, opens } = window.test;
      return {
        phase: calls.get().phase,
        opens: opens.length,
        sender: tracks.indexOf(peers[0].sender.track),
        tracks: tracks.map((t) => (t.readyState === "ended" ? "ended" : t.enabled ? "on" : "muted")),
      };
    };
  });
  const start = (mode) => page.evaluate((name) => window.start(name), mode);
  const tick = (ms = 6000) => page.clock.runFor(ms);
  const state = () => page.evaluate(() => window.snapshot());
  const mute = () => page.evaluate(() => window.calls.toggleMute());
  const original = { phase: "live", opens: 1, sender: 0, tracks: ["on"] };
  const swapped = { phase: "live", opens: 2, sender: 1, tracks: ["ended", "on"] };
  for (const mode of ["silent", "no-samples"]) {
    await start(mode);
    await tick(1500);
    assert.deepEqual(await state(), original);
    await tick();
    assert.deepEqual(await state(), swapped);
    await page.evaluate(() => {
      window.test.firstEnded();
      window.test.peers[0].connect();
    });
    await tick(15_000);
    assert.deepEqual(await state(), swapped);
    const { opens, requests } = await page.evaluate(() => ({
      opens: window.test.opens,
      requests: window.test.requests,
    }));
    assert.deepEqual(opens[0], { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    assert.deepEqual(opens[1], opens[0]);
    assert.deepEqual(requests, ["/api/calls", "/api/calls/one/connected"]);
    await mute();
    assert.deepEqual((await state()).tracks, ["ended", "muted"]);
    await page.evaluate(() => window.test.tracks[1].onended());
    assert.deepEqual(await state(), { ...swapped, phase: "idle", tracks: ["ended", "ended"] });
    console.log("PASS. One in-place swap, matching constraints, no second offer, correct ended callbacks:", mode);
  }

  await start("extra");
  assert.deepEqual(await state(), { ...original, tracks: ["on", "ended"] });
  await tick();
  assert.deepEqual(await state(), { ...swapped, sender: 2, tracks: ["ended", "ended", "on", "ended"] });
  console.log("PASS. Unused tracks are released on both microphone grants.");

  await start("connecting");
  await tick();
  assert.deepEqual(await state(), { ...original, phase: "connecting" });
  await mute();
  await page.evaluate(() => window.test.peers[0].connect());
  await tick();
  assert.deepEqual(await state(), { ...original, tracks: ["muted"] });
  await mute();
  await tick(1500);
  await mute();
  await tick();
  await mute();
  await tick(3000);
  assert.deepEqual(await state(), original);
  await tick();
  assert.deepEqual(await state(), swapped);
  console.log("PASS. Connecting and muted time do not count as initial silence.");

  await start("speech");
  await page.evaluate(() => {
    window.test.energy = 0.000001;
  });
  await tick();
  await mute();
  await mute();
  await tick();
  assert.deepEqual(await state(), original);
  console.log("PASS. Even brief prior sound prevents a restart during a later pause.");

  for (const mode of ["no-stats", "denied", "empty", "same", "ended", "swap-fails"]) {
    await start(mode);
    await tick(15_000);
    const extra = mode === "ended" || mode === "swap-fails";
    assert.deepEqual(
      await state(),
      { ...original, opens: mode === "no-stats" ? 1 : 2, tracks: extra ? ["on", "ended"] : ["on"] },
      mode,
    );
  }
  console.log("PASS. Missing stats, refused, empty, reused, ended and rejected inputs leave the original call intact.");

  await start("hold-open");
  await tick();
  await mute();
  await page.evaluate(() => window.test.resume());
  assert.deepEqual(await state(), { ...original, opens: 2, tracks: ["muted", "ended"] });
  await start("hold-swap");
  await tick();
  await mute();
  assert.deepEqual((await state()).tracks, ["muted", "muted"]);
  await page.evaluate(() => window.test.resume());
  assert.deepEqual(await state(), { ...swapped, tracks: ["ended", "muted"] });
  await mute();
  assert.deepEqual(await state(), swapped);
  console.log("PASS. Muting covers both a pending microphone request and a pending track swap.");

  for (const reason of ["sound", "mute", "disconnect"]) {
    await start("hold-open");
    await tick();
    await page.evaluate((reason) => {
      const peer = window.test.peers[0];
      if (reason === "sound") window.test.energy = 0.02;
      if (reason === "mute") {
        window.calls.toggleMute();
        window.calls.toggleMute();
      }
      if (reason === "disconnect") {
        peer.connectionState = "disconnected";
        peer.onconnectionstatechange();
        peer.connect();
      }
      window.test.resume();
    }, reason);
    await tick();
    assert.deepEqual(await state(), { ...original, opens: 2, tracks: ["on", "ended"] }, reason);
  }
  console.log("PASS. Sound, muting and disconnecting invalidate a pending reopen.");

  await start("hold-swap");
  await tick();
  await page.evaluate(() => {
    window.test.tracks[1].stop();
    window.test.resume();
  });
  assert.deepEqual(await state(), { ...original, opens: 2, tracks: ["on", "ended"] });
  console.log("PASS. A replacement that ends while being installed leaves the old track in place.");

  for (const mode of ["silent", "hold-read", "hold-open", "hold-swap"]) {
    await start(mode);
    await tick(mode === "silent" ? 1000 : 6000);
    await page.evaluate(() => {
      window.previous = window.test;
      window.calls.end();
    });
    const before = await page.evaluate(() => window.previous.tracks.map((t) => t.readyState));
    assert.ok(before.length && before.every((v) => v === "ended"), mode);
    await start("new-call");
    await page.evaluate(() => {
      window.previous.firstEnded();
      window.previous.resume();
      window.test.energy = 0.25;
    });
    await tick();
    assert.deepEqual(await state(), original);
    const old = await page.evaluate(() => window.previous.tracks.map((t) => t.readyState));
    assert.deepEqual(old, mode === "hold-open" || mode === "hold-swap" ? ["ended", "ended"] : ["ended"], mode);
  }
  console.log("PASS. Hangup releases tracks immediately. Late callbacks cannot alter the next call.");
  assert.deepEqual(await page.pageErrors(), []);
  await page.close();
}

async function loopback(browser, mode) {
  const page = await loadSession(browser);
  try {
    await page.evaluate(async (mode) => {
      const { calls } = await import("/session.js");
      const remote = new RTCPeerConnection({ iceServers: [] });
      const context = new AudioContext();
      await context.resume();
      const input = new AudioContext();
      if (mode === "stalled") await input.suspend();
      else await input.resume();
      const tracks = [];
      const requests = [];
      const analyser = context.createAnalyser();
      const data = new Float32Array(analyser.fftSize);
      const sink = new Audio();
      sink.muted = true;
      remote.ontrack = (event) => {
        sink.srcObject = event.streams[0];
        sink.play();
        context.createMediaStreamSource(event.streams[0]).connect(analyser);
      };
      navigator.mediaDevices.getUserMedia = async () => {
        const ctx = tracks.length ? context : input;
        const output = ctx.createMediaStreamDestination();
        const gain = ctx.createGain();
        const tone = ctx.createOscillator();
        gain.gain.value = tracks.length || mode === "speech" ? 0.5 : 0;
        tone.connect(gain).connect(output);
        tone.start();
        tracks.push(output.stream.getAudioTracks()[0]);
        if (mode === "speech")
          window.pauseTone = () => {
            gain.gain.value = 0;
          };
        return output.stream;
      };
      window.fetch = async (path, init) => {
        requests.push(path);
        if (path === "/api/calls/one/connected") return Response.json({ ok: true });
        if (path !== "/api/calls") throw new Error("Unexpected request");
        await remote.setRemoteDescription({ type: "offer", sdp: JSON.parse(init.body).sdp });
        await remote.setLocalDescription(await remote.createAnswer());
        if (remote.iceGatheringState !== "complete") {
          await new Promise((resolve) => {
            remote.onicegatheringstatechange = () => {
              if (remote.iceGatheringState === "complete") resolve();
            };
          });
        }
        return Response.json({ ok: true, callId: "one", sdp: remote.localDescription.sdp });
      };
      window.heard = () => {
        analyser.getFloatTimeDomainData(data);
        return data.some((n) => Math.abs(n) > 0.05);
      };
      window.check = () => ({ phase: calls.get().phase, tracks: tracks.map((t) => t.readyState), requests });
      window.peerState = () => ({
        ...window.check(),
        error: calls.get().error,
        mode,
        remote: remote.connectionState,
        ice: remote.iceConnectionState,
        gathering: remote.iceGatheringState,
        localCandidates: remote.localDescription?.sdp.match(/a=candidate:/g)?.length ?? 0,
        remoteCandidates: remote.remoteDescription?.sdp.match(/a=candidate:/g)?.length ?? 0,
      });
      window.finish = async () => {
        calls.end();
        sink.srcObject = null;
        remote.close();
        await Promise.all([context.close(), input.close()]);
        return tracks.map((t) => t.readyState);
      };
      calls.start("school");
    }, mode);
    await page
      .waitForFunction(() => ["live", "error"].includes(window.check().phase), null, { timeout: 8000 })
      .catch(async (error) => {
        console.error(browser.browserType().name(), await page.evaluate(() => window.peerState()));
        throw error;
      });
    assert.equal(
      await page.evaluate(() => window.check().phase),
      "live",
      JSON.stringify(await page.evaluate(() => window.peerState())),
    );
    await page.waitForFunction(() => window.heard(), null, { timeout: 10000 });
    if (mode === "speech") {
      await page.evaluate(() => window.pauseTone());
      await page.waitForTimeout(5000);
      assert.equal(await page.evaluate(() => window.heard()), false);
    }
    const tracks = mode === "speech" ? ["live"] : ["ended", "live"];
    assert.deepEqual(await page.evaluate(() => window.check()), {
      phase: "live",
      tracks,
      requests: ["/api/calls", "/api/calls/one/connected"],
    });
    assert.deepEqual(
      await page.evaluate(() => window.finish()),
      tracks.map(() => "ended"),
    );
    assert.deepEqual(await page.pageErrors(), []);
    console.log(
      "PASS. A local WebRTC peer received the tone, then all tracks stopped:",
      browser.browserType().name(),
      mode,
    );
  } finally {
    await page.close();
  }
}

for (const engine of [chromium, firefox]) {
  const browser = await engine.launch(
    engine === chromium
      ? {
          channel: "chrome",
          args: ["--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
        }
      : {
          firefoxUserPrefs: {
            "media.autoplay.default": 0,
            "media.navigator.streams.fake": true,
            "media.peerconnection.ice.loopback": true,
            "media.peerconnection.ice.obfuscate_host_addresses": false,
          },
        },
  );
  try {
    if (engine === chromium) await scenarios(browser);
    for (const mode of ["silent", "stalled", "speech"]) await loopback(browser, mode);
  } finally {
    await browser.close();
  }
}

const STARTUP_MS = 4000;
const live = (track: MediaStreamTrack) => track.readyState === "live";

export const openMicrophone = () =>
  navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });

function takeAudioTrack(stream: MediaStream, current?: MediaStreamTrack) {
  const [track] = stream.getAudioTracks();
  for (const extra of stream.getTracks()) if (extra !== track && extra !== current) extra.stop();
  return track;
}

async function silentSource(sender: RTCRtpSender, track: MediaStreamTrack) {
  const report = await sender.getStats();
  for (const source of report.values()) {
    if (source.type !== "media-source" || source.kind !== "audio") continue;
    if (source.trackIdentifier && source.trackIdentifier !== track.id) continue;
    if (source.audioLevel > 0 || source.totalAudioEnergy > 0) return false;
    if (source.totalAudioEnergy === 0 || source.totalSamplesDuration === 0) return true;
  }
  return null;
}

function watchSamples(track: MediaStreamTrack, signal: AbortSignal, cancel: () => void) {
  const ctx = new AudioContext();
  signal.addEventListener("abort", () => ctx.close().catch(() => {}), { once: true });
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 16384;
  ctx.createMediaStreamSource(new MediaStream([track])).connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  let last = ctx.currentTime;
  function sample() {
    if (signal.aborted) return false;
    const now = ctx.currentTime;
    if (ctx.state !== "running" || now - last > samples.length / ctx.sampleRate) return false;
    last = now;
    analyser.getFloatTimeDomainData(samples);
    const silent = samples.every((v) => v === 0);
    samples.fill(0);
    return silent;
  }
  const timer = setInterval(() => {
    if (!signal.aborted && !sample()) cancel();
  }, 100);
  signal.addEventListener("abort", () => clearInterval(timer), { once: true });
  return sample;
}

export function callMicrophone(stream: MediaStream, onEnded: () => void) {
  const initial = takeAudioTrack(stream);
  let current = initial;
  let pending: MediaStreamTrack | undefined;
  let closed = false;
  let checked = false;
  let check: AbortController | undefined;
  let peer: RTCPeerConnection;
  let sender: RTCRtpSender;

  function observe(track: MediaStreamTrack) {
    track.onended = () => {
      if (!closed && current === track && sender.track === track) onEnded();
    };
  }

  function finish() {
    checked = true;
    check?.abort();
    check = undefined;
  }

  async function watch(track: MediaStreamTrack, signal: AbortSignal) {
    const silent = await silentSource(sender, track);
    if (signal.aborted || silent === false) return;
    const stillSilent =
      silent === null ? watchSamples(track, signal, finish) : async () => (await silentSource(sender, track)) === true;
    const ready = () =>
      !signal.aborted && track.enabled && peer.connectionState === "connected" && sender.track === track;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, STARTUP_MS);
      signal.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
    });
    if (signal.aborted || !(await stillSilent()) || !ready()) return;
    checked = true;
    const replacement = takeAudioTrack(await openMicrophone(), track);
    if (!replacement || replacement === track) return;
    pending = replacement;
    try {
      if (signal.aborted || !(await stillSilent()) || !ready() || !live(replacement)) return;
      replacement.enabled = track.enabled;
      await sender.replaceTrack(replacement);
      if (closed || sender.track !== replacement) return;
      if (!live(replacement)) {
        await sender.replaceTrack(track);
        return;
      }
      current = replacement;
      observe(replacement);
      track.onended = null;
      track.stop();
    } finally {
      if (pending && pending !== current) pending.stop();
      pending = undefined;
    }
  }

  function connectionChanged() {
    if (!initial || closed) return;
    if (!initial.enabled || peer.connectionState !== "connected") {
      check?.abort();
      check = undefined;
    } else if (!checked && !check) {
      const controller = new AbortController();
      check = controller;
      watch(initial, controller.signal)
        .catch(() => {})
        .finally(() => {
          if (!controller.signal.aborted) finish();
        });
    }
  }

  return {
    attach(connection: RTCPeerConnection, muted: boolean) {
      peer = connection;
      if (!initial) return;
      initial.enabled = !muted;
      sender = peer.addTrack(initial, stream);
      observe(initial);
    },
    connectionChanged,
    mute(muted: boolean) {
      if (current) current.enabled = !muted;
      if (pending) pending.enabled = !muted;
      connectionChanged();
    },
    close() {
      closed = true;
      finish();
      pending?.stop();
      pending = undefined;
      if (current) {
        current.onended = null;
        current.stop();
      }
    },
  };
}

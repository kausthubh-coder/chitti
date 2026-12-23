export const RATE = 24_000;
export const LOUD = 0.012;

export const pcmMs = (samples: number) => (samples / RATE) * 1000;
export const samplesIn = (ms: number) => Math.round((ms / 1000) * RATE);

export function loudness(pcm: Int16Array): number {
  if (pcm.length === 0) return 0;
  let sum = 0;
  for (const sample of pcm) sum += sample * sample;
  return Math.sqrt(sum / pcm.length) / 32768;
}

export type LevelOf = { loudness: number; ms: number };

export const levelOf = (pcm: Int16Array): LevelOf => ({ loudness: loudness(pcm), ms: pcmMs(pcm.length) });

export function toBytes(pcm: Int16Array): Uint8Array<ArrayBuffer> {
  return new Uint8Array(pcm.buffer as ArrayBuffer, pcm.byteOffset, pcm.byteLength);
}

export function fromBytes(bytes: Uint8Array): Int16Array {
  const even = bytes.byteLength - (bytes.byteLength % 2);
  return new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + even));
}

export function double(pcm: Int16Array, before = 0): Int16Array {
  const out = new Int16Array(pcm.length * 2);
  let last = before;
  for (let i = 0; i < pcm.length; i++) {
    const sample = pcm[i]!;
    out[i * 2] = (last + sample) >> 1;
    out[i * 2 + 1] = sample;
    last = sample;
  }
  return out;
}

export function halve(pcm: Int16Array): Int16Array {
  const out = new Int16Array(pcm.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = (pcm[i * 2]! + pcm[i * 2 + 1]!) >> 1;
  return out;
}

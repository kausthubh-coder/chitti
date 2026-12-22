import { homedir } from "node:os";
import { join } from "node:path";
import { env, RawAudio } from "@huggingface/transformers";
import { KokoroTTS, TextSplitterStream } from "kokoro-js";
import { type SpeakJob, waveOf } from "./voiceNotes.logic.ts";

const MODEL = "onnx-community/Kokoro-82M-v1.0-ONNX";
const REVISION = "1939ad2a8e416c0acfeecc08a694d14ef25f2231";
const PAUSE_S = 0.25;

env.cacheDir = join(homedir(), ".cache", "chitti", "kokoro");
env.remotePathTemplate = `{model}/resolve/${REVISION}/`;

const { text, speaker, speed, wav }: SpeakJob = await Bun.stdin.json();
const voice = await KokoroTTS.from_pretrained(MODEL, { dtype: "q8", device: "cpu" });
const sentences = new TextSplitterStream();
sentences.push(text);
sentences.close();
const said: Float32Array[] = [];
let rate = 24_000;
for await (const { audio } of voice.stream(sentences, { voice: speaker, speed })) {
  rate = audio.sampling_rate;
  said.push(audio.audio, new Float32Array(Math.round(rate * PAUSE_S)));
}
const sound = new Float32Array(said.reduce((sum, part) => sum + part.length, 0));
let at = 0;
for (const part of said) {
  sound.set(part, at);
  at += part.length;
}
await Bun.write(wav, new RawAudio(sound, rate).toWav());
console.log(JSON.stringify({ ms: Math.round((sound.length / rate) * 1000), wave: waveOf(sound) }));

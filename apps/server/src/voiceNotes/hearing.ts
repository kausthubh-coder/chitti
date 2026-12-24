import { mkdir, mkdtemp, realpath, rename, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileType } from "@chitti/core/files.logic";
import type { BotState, HeardVoice } from "@chitti/core/protocol";
import { botFolder } from "../bots/folders.ts";
import { botFilePath } from "../pages/pages.logic.ts";
import { hearingHint, isSilent, samplesOf, waveOf, writtenWords } from "./voiceNotes.logic.ts";
import { run } from "./voiceNotes.ts";

const FFMPEG = "/opt/homebrew/bin/ffmpeg";
const WHISPER = "/opt/homebrew/bin/whisper-cli";
const FOLDER = join(homedir(), ".cache", "chitti", "whisper");
const MODEL = {
  file: "ggml-large-v3-turbo-q5_0.bin",
  url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-large-v3-turbo-q5_0.bin",
  sha256: "394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2",
};
const HEAR_MS = 5 * 60_000;
const SAMPLE_RATE = 16_000;

type Heard = Omit<HeardVoice, "path">;
export type Hear = (file: string, hint: string, signal: AbortSignal) => Promise<Heard>;

async function model(signal: AbortSignal): Promise<string> {
  const path = join(FOLDER, MODEL.file);
  if (await Bun.file(path).exists()) return path;
  await mkdir(FOLDER, { recursive: true });
  const part = `${path}.${crypto.randomUUID()}.part`;
  try {
    const answer = await fetch(MODEL.url, { signal });
    if (!answer.ok || !answer.body) throw new Error(`the speech model didn't download (${answer.status})`);
    const hash = new Bun.CryptoHasher("sha256");
    const file = Bun.file(part).writer();
    for await (const bytes of answer.body) {
      hash.update(bytes);
      file.write(bytes);
      await file.flush();
    }
    await file.end();
    if (hash.digest("hex") !== MODEL.sha256) throw new Error("the speech model arrived damaged");
    await rename(part, path);
    return path;
  } finally {
    await rm(part, { force: true });
  }
}

export const hearOnThisMac: Hear = async (file, hint, signal) => {
  const folder = await mkdtemp(join(tmpdir(), "chitti-hearing-"));
  const wav = join(folder, "voice.wav");
  try {
    await run(
      [FFMPEG, "-v", "error", "-i", file, "-ac", "1", "-ar", `${SAMPLE_RATE}`, "-c:a", "pcm_s16le", wav],
      "",
      signal,
    );
    const sound = samplesOf(Buffer.from(await Bun.file(wav).arrayBuffer()));
    const heard = { ms: Math.round((sound.length / SAMPLE_RATE) * 1000), wave: waveOf(sound), words: "" };
    if (isSilent(sound)) return heard;
    const words = await model(signal)
      .then((path) =>
        run([WHISPER, "-m", path, "-f", wav, "-l", "auto", "-nt", "-np", "-sns", "--prompt", hint], "", signal),
      )
      .catch((error: unknown) => {
        console.error(`voice message: couldn't write out the words: ${error instanceof Error ? error.message : error}`);
        return "";
      });
    return { ...heard, words: writtenWords(words) };
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
};

export function createHearing(deps: { botsHome: string; bot: (botId: string) => BotState | undefined; hear?: Hear }) {
  const hear = deps.hear ?? hearOnThisMac;
  let last: Promise<unknown> = Promise.resolve();
  return async (botId: string, path: string): Promise<HeardVoice | { error: string } | null> => {
    const bot = deps.bot(botId);
    if (!bot) return null;
    const folder = await realpath(botFolder(deps.botsHome, botId));
    const file = await realpath(join(folder, path)).catch(() => null);
    if (!file || botFilePath(path) !== path || !botFilePath(relative(folder, file)) || fileType(path)?.kind !== "audio")
      return { error: "That recording is gone. Record it again." };
    const hearing = last.then(() => hear(file, hearingHint(bot), AbortSignal.timeout(HEAR_MS)));
    last = hearing.catch(() => {});
    try {
      return { path, ...(await hearing) };
    } catch (error) {
      console.error(`voice message: couldn't read ${path}: ${error instanceof Error ? error.message : error}`);
      return { error: "The Mac couldn't read that recording. Record it again." };
    }
  };
}

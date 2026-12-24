import { mkdir, realpath, rename, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { VoiceNote } from "@chitti/core/protocol";
import { voiceSettingsOf } from "@chitti/core/voice.logic";
import { z } from "zod";
import { botFolder } from "../bots/folders.ts";
import { withoutTags } from "../chat/chat.logic.ts";
import type { EventLog } from "../events/eventLog.ts";
import { defineTool } from "../tools/gateway.ts";
import { mostlyEnglishLetters, type SpeakJob, sayable, speakerFor } from "./voiceNotes.logic.ts";

const FOLDER = "voice-notes";
const SPEAK_MS = 5 * 60_000;
const Spoken = VoiceNote.omit({ path: true });

export type Speak = (job: Omit<SpeakJob, "wav">, m4a: string, signal: AbortSignal) => Promise<z.infer<typeof Spoken>>;

export async function run(command: string[], input: string, signal: AbortSignal): Promise<string> {
  const child = Bun.spawn(command, {
    stdin: new Blob([input]),
    stdout: "pipe",
    stderr: "pipe",
    env: { HOME: homedir(), PATH: process.env.PATH ?? "", TMPDIR: tmpdir() },
    signal,
    killSignal: "SIGKILL",
  });
  const [out, problem, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  signal.throwIfAborted();
  if (code !== 0) throw new Error(problem.trim().split("\n").at(-1) || `it stopped with ${code}`);
  return out;
}

export const speakOnThisMac: Speak = async (job, m4a, signal) => {
  const wav = `${m4a}.wav`;
  try {
    const out = await run(
      [process.execPath, join(import.meta.dir, "speakNote.ts")],
      JSON.stringify({ ...job, wav } satisfies SpeakJob),
      signal,
    );
    await run(["/usr/bin/afconvert", "-f", "m4af", "-d", "aac", "-b", "48000", wav, m4a], "", signal);
    return Spoken.parse(JSON.parse(out.trim().split("\n").at(-1) ?? ""));
  } finally {
    await rm(wav, { force: true });
  }
};

export function voiceNoteTool(deps: {
  log: EventLog;
  botsHome: string;
  newId: () => string;
  privateTurn: (botId: string) => boolean;
  speak?: Speak;
}) {
  const speak = deps.speak ?? speakOnThisMac;
  let last: Promise<unknown> = Promise.resolve();
  return defineTool({
    name: "send_voice_note",
    managerOnly: true,
    description:
      "Send him a voice note in the chat: Chitti reads your words aloud in your voice and he plays it like a voice message. Use it when he asks for one, or when a routine's job says so, such as a morning briefing as a voice note. Write it the way you'd say it: short sentences, no lists, links, tables or markdown, and numbers and dates as people say them. English only. It posts right away with its words and buzzes his phone, so don't repeat it in your final answer: end the turn without text unless there's a link or detail to add. Making it takes about 25 seconds for a minute of sound.",
    input: z.object({
      words: z.string().trim().min(1).max(3500).describe("Exactly what to say, up to about 4 minutes"),
    }),
    async run({ words }, { botId, signal }) {
      const owner = deps.log.state().bots[botId];
      if (!owner) throw new Error("This bot no longer exists.");
      const text = sayable(withoutTags(words));
      if (!mostlyEnglishLetters(text)) return "Voice notes only work in English for now. Send this one as a message.";
      const id = deps.newId();
      const path = `${FOLDER}/${id}.m4a`;
      const folder = await realpath(botFolder(deps.botsHome, botId));
      await mkdir(join(folder, FOLDER), { recursive: true });
      if ((await realpath(join(folder, FOLDER))) !== join(folder, FOLDER))
        throw new Error(`${FOLDER} in your folder must be a plain folder, not a link.`);
      const part = join(folder, FOLDER, `.${id}.part.m4a`);
      const limit = AbortSignal.any([signal, AbortSignal.timeout(SPEAK_MS)]);
      const making = last.then(() => speak({ text, ...speakerFor(voiceSettingsOf(owner.bot)) }, part, limit));
      last = making.catch(() => {});
      try {
        const spoken = await making.catch((error: unknown) => {
          throw new Error(
            `The voice note couldn't be made (${error instanceof Error ? error.message : error}). Send it as a message instead.`,
          );
        });
        await rename(part, join(folder, path));
        deps.log.append({
          type: "item.added",
          item: {
            kind: "bot",
            id,
            botId,
            at: Date.now(),
            text,
            harness: owner.turn?.harness ?? null,
            voiceNote: { path, ...spoken },
            ...(deps.privateTurn(botId) ? { privateToChat: true as const } : {}),
          },
        });
        return `Sent a ${Math.round(spoken.ms / 1000)} second voice note.`;
      } finally {
        await rm(part, { force: true });
      }
    },
  });
}

import { type Blocked, type Voice, VoiceBlocked, type VoiceBrief, type VoiceEvent, type VoiceLine } from "./voice.ts";

const CHECK_MS = 2_000;
const OPEN_MS = 8_000;

export type Voices = ReturnType<typeof createVoices>;
export type Choice = { voice: Voice; blocked: Blocked | null };

function within<T>(work: Promise<T>, ms: number, late: () => T | Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const deadline = new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => {
      try {
        resolve(late());
      } catch (error) {
        reject(error);
      }
    }, ms);
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}

export function reasonOf(error: unknown): Blocked {
  if (error instanceof VoiceBlocked) return error.blocked;
  return { why: "couldn't start" };
}

export function createVoices(
  voices: () => Voice[],
  report: (line: string) => void = () => {},
  now: () => number = Date.now,
  openMs = OPEN_MS,
) {
  const limited = new Map<Voice, Blocked>();

  async function check(voice: Voice): Promise<Blocked | null> {
    const known = limited.get(voice);
    if (known?.until && known.until > now()) return known;
    limited.delete(voice);
    const blocked = await within(voice.blocked(), CHECK_MS, () => null).catch(reasonOf);
    if (blocked) remember(voice, blocked);
    return blocked;
  }

  function remember(voice: Voice, blocked: Blocked) {
    if (blocked.until) limited.set(voice, blocked);
  }

  return {
    choices: (): Promise<Choice[]> =>
      Promise.all(voices().map(async (voice) => ({ voice, blocked: await check(voice) }))),
    remember,
    async open(voice: Voice, brief: VoiceBrief, on: (event: VoiceEvent) => void): Promise<VoiceLine> {
      let late = false;
      const opening = voice.open(brief, (event) => {
        if (!late) on(event);
      });
      opening.then(
        (line) => late && line.close(),
        () => {},
      );
      try {
        return await within(opening, openMs, () => {
          throw new VoiceBlocked({ why: "didn't answer in time" });
        });
      } catch (error) {
        late = true;
        const blocked = reasonOf(error);
        remember(voice, blocked);
        report(`${voice.label} voice for ${brief.botId} ${error instanceof Error ? error.message : error}`);
        throw new VoiceBlocked(blocked);
      }
    },
  };
}

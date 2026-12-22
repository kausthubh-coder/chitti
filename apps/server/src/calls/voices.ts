import { type Blocked, type Voice, VoiceBlocked, type VoiceBrief, type VoiceEvent, type VoiceLine } from "./voice.ts";

const CHECK_MS = 2_000;
const OPEN_MS = 8_000;

export type Voices = ReturnType<typeof createVoices>;
export type Choice = { voice: Voice; blocked: Blocked | null };
export type Skipped = { voice: string; why: string; until?: number }[];
export type Opened = { skipped: Skipped; tried: string[] } & (
  | { line: VoiceLine; voice: Voice }
  | { line: null; voice: null }
);

const FRESH_MS = 5_000;
const KEPT_MS = 10 * 60_000;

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
    if (!blocked.until) return;
    limited.set(voice, blocked);
    if (known) known.choices = known.choices.map((choice) => (choice.voice === voice ? { voice, blocked } : choice));
  }

  let known: { at: number; choices: Choice[] } | null = null;
  let checking: Promise<Choice[]> | null = null;

  function choices(): Promise<Choice[]> {
    checking ??= Promise.all(voices().map(async (voice) => ({ voice, blocked: await check(voice) })))
      .then((found) => {
        known = { at: now(), choices: found };
        return found;
      })
      .finally(() => {
        checking = null;
      });
    return checking;
  }

  async function ready(): Promise<Choice[]> {
    const isBack = ({ blocked }: Choice) => !!blocked?.until && blocked.until <= now();
    if (!known || now() - known.at > KEPT_MS || known.choices.every(({ blocked }) => blocked)) return choices();
    if (known.choices.some(isBack)) return choices();
    if (now() - known.at > FRESH_MS) void choices();
    return known.choices;
  }

  async function open(voice: Voice, brief: VoiceBrief, on: (event: VoiceEvent) => void): Promise<VoiceLine> {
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
  }

  return {
    choices,
    anyReady: async () => (await ready()).some(({ blocked }) => !blocked),
    async openFirst(avoid: string[], brief: () => VoiceBrief, on: (event: VoiceEvent) => void): Promise<Opened> {
      const found = await ready();
      const skipped: Skipped = [];
      const tried: string[] = [];
      const skip = ({ label }: Voice, { why, until }: Blocked) =>
        skipped.push({ voice: label, why, ...(until ? { until } : {}) });
      for (const { voice, blocked } of found) if (blocked) skip(voice, blocked);
      const offered = new Set(voices());
      const usable = found.flatMap(({ voice, blocked }) => (blocked || !offered.has(voice) ? [] : [voice]));
      const last = (voice: Voice) => Number(avoid.includes(voice.label));
      for (const voice of usable.toSorted((a, b) => last(a) - last(b))) {
        try {
          const line = await open(voice, brief(), (event) => {
            if (event.type === "closed") remember(voice, event.blocked);
            on(event);
          });
          return { line, voice, skipped, tried };
        } catch (error) {
          tried.push(voice.label);
          skip(voice, reasonOf(error));
        }
      }
      return { line: null, voice: null, skipped, tried };
    },
  };
}

import type { Accessory } from "./accessories.logic.ts";
import { botName, newBotAppearance } from "./bots.logic.ts";
import { type AppState, BotColor, type Command, TEAM } from "./protocol.ts";
import { NEW_BOT_SCREEN_ACCESS } from "./screenAccess.logic.ts";

export type Look = { color: BotColor; blob: number; accessory: Accessory | null };
export type ReadyBot = { id: string; look: Look; line: string; job: string };

const ready = (id: string, color: BotColor, blob: number, line: string, job: string): ReadyBot => ({
  id,
  look: { color, blob, accessory: null },
  line,
  job,
});

const READY_BOTS: ReadyBot[] = [
  ready(
    "school",
    "blue",
    0,
    "Finds new work on Moodle and tells you before it's due.",
    "Keep track of my classes. Look for new assignments and changed due dates on Moodle, and tell me before something is due.",
  ),
  ready(
    "inbox",
    "orange",
    2,
    "Clears newsletters every morning and drafts your replies.",
    "Look after my email. Archive newsletters and promotions every morning, tell me what needs me, and draft my replies. Ask before you send or unsubscribe.",
  ),
  ready(
    "errands",
    "green",
    0,
    "Books appointments and handles small chores.",
    "Handle small chores: book appointments, fill in forms and order what I need. Show me the details before you book or pay.",
  ),
  ready(
    "research",
    "purple",
    1,
    "Compares things to buy and reads the reviews for you.",
    "Help me choose. Compare the options on the same terms, read the reviews, and give me one pick with the reason.",
  ),
  ready(
    "code",
    "pink",
    1,
    "Runs coding threads in T3 Code and shows you before it merges.",
    "Look after my code projects. Start coding threads in T3 Code, follow them, and tell me what changed. Ask before anything merges.",
  ),
  ready(
    "money",
    "olive",
    2,
    "Watches your subscriptions and bills, and tells you before one renews.",
    "Track what I pay for. Tell me a week before anything renews, and ask before you cancel.",
  ),
  ready(
    "career",
    "teal",
    0,
    "Finds internships that fit you and keeps track of where you applied.",
    "Find internships that fit me and keep a list of where I applied. Show me each application before you submit it.",
  ),
];

const takenNames = (state: AppState) =>
  new Set([
    TEAM,
    "constructor",
    ...Object.values(state.bots).flatMap(({ bot }) => [bot.id, botName(bot).toLowerCase()]),
  ]);

export function readyBots(state: AppState): ReadyBot[] {
  const taken = takenNames(state);
  return READY_BOTS.filter(({ id }) => !taken.has(id));
}

export const ownLook = (state: AppState): Look => ({ ...newBotAppearance(state), accessory: null });

const LOOKS = BotColor.options.length * 3;

export function anotherLook({ color, blob, accessory }: Look): Look {
  const at = BotColor.options.indexOf(color);
  const step = (at + blob * BotColor.options.length + 8) % LOOKS;
  return {
    color: BotColor.options[step % BotColor.options.length]!,
    blob: Math.floor(step / BotColor.options.length),
    accessory,
  };
}

export function nameProblem(state: AppState, name: string): string | null {
  return takenNames(state).has(name.trim().toLowerCase()) ? "That name is taken. Try another." : null;
}

export function newBotId(state: AppState, name: string): string {
  const taken = takenNames(state);
  const base =
    name
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^[^a-z]+|-+$/g, "")
      .slice(0, 20)
      .replace(/-+$/, "") || "bot";
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  return id;
}

export function newBotCommand(
  state: AppState,
  { name, job, look }: { name: string; job: string; look: Look },
): Extract<Command, { type: "bot.create" }> {
  const { accessory, ...face } = look;
  return {
    type: "bot.create",
    id: newBotId(state, name),
    name: name.trim(),
    job,
    ...face,
    ...(accessory ? { accessory } : {}),
    apps: [],
    screenAccess: NEW_BOT_SCREEN_ACCESS,
    greet: true,
  };
}

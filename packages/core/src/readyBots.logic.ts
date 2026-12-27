import type { Accessory } from "./accessories.logic.ts";
import { botName, newBotAppearance } from "./bots.logic.ts";
import { type AppState, type BotColor, type Command, TEAM } from "./protocol.ts";
import { NEW_BOT_SCREEN_ACCESS } from "./screenAccess.logic.ts";

export type Look = { color: BotColor; blob: number; accessory: Accessory | null };

export const READY_GROUPS = [
  { value: "email", label: "Email" },
  { value: "school", label: "School" },
  { value: "money", label: "Money" },
  { value: "home", label: "Home" },
  { value: "work", label: "Work" },
] as const;
export type ReadyGroup = (typeof READY_GROUPS)[number]["value"];
export type ReadyBot = { id: string; group: ReadyGroup; needs: string[]; look: Look; line: string; job: string };

const SWIPED = 7;

const READY_BOTS: ReadyBot[] = [
  {
    id: "school",
    group: "school",
    needs: ["Moodle"],
    look: { color: "blue", blob: 0, accessory: null },
    line: "Finds new work on Moodle and tells you before it's due.",
    job: "Keep track of my classes. Look for new assignments and changed due dates on Moodle, and tell me before something is due.",
  },
  {
    id: "inbox",
    group: "email",
    needs: ["Gmail"],
    look: { color: "orange", blob: 2, accessory: null },
    line: "Clears newsletters every morning and drafts your replies.",
    job: "Look after my email. Archive newsletters and promotions every morning, tell me what needs me, and draft my replies. Ask before you send or unsubscribe.",
  },
  {
    id: "errands",
    group: "home",
    needs: [],
    look: { color: "green", blob: 0, accessory: null },
    line: "Books appointments and handles small chores.",
    job: "Handle small chores: book appointments, fill in forms and order what I need. Show me the details before you book or pay.",
  },
  {
    id: "research",
    group: "money",
    needs: [],
    look: { color: "purple", blob: 1, accessory: null },
    line: "Compares things to buy and reads the reviews for you.",
    job: "Help me choose. Compare the options on the same terms, read the reviews, and give me one pick with the reason.",
  },
  {
    id: "code",
    group: "work",
    needs: ["T3 Code"],
    look: { color: "pink", blob: 1, accessory: null },
    line: "Runs coding threads in T3 Code and shows you before it merges.",
    job: "Look after my code projects. Start coding threads in T3 Code, follow them, and tell me what changed. Ask before anything merges.",
  },
  {
    id: "money",
    group: "money",
    needs: ["Gmail"],
    look: { color: "olive", blob: 2, accessory: null },
    line: "Watches your subscriptions and bills, and tells you before one renews.",
    job: "Track what I pay for. Tell me a week before anything renews, and ask before you cancel.",
  },
  {
    id: "career",
    group: "work",
    needs: [],
    look: { color: "teal", blob: 0, accessory: null },
    line: "Finds internships that fit you and keeps track of where you applied.",
    job: "Find internships that fit me and keep a list of where I applied. Show me each application before you submit it.",
  },
  {
    id: "briefing",
    group: "email",
    needs: ["Gmail", "Calendar"],
    look: { color: "purple", blob: 2, accessory: "monocle" },
    line: "Sends you one short summary of your day every morning.",
    job: "Every morning send me one short summary: today's events, the emails that need me and what is due. Leave out what can wait. Only read. Don't reply to anything or change my calendar.",
  },
  {
    id: "followup",
    group: "email",
    needs: ["Gmail"],
    look: { color: "teal", blob: 1, accessory: "bow-tie" },
    line: "Finds emails nobody answered and drafts a nudge.",
    job: "Look for emails I sent that got no answer, and ones I still owe an answer. Tell me about them on weekday mornings and draft a short reply for each. Ask before you send.",
  },
  {
    id: "study",
    group: "school",
    needs: [],
    look: { color: "green", blob: 1, accessory: "grad-cap" },
    line: "Quizzes you from your own notes before a test.",
    job: "Help me study for tests. Make practice questions from the notes and slides I send you, quiz me in the chat, and come back to what I got wrong. Don't do graded work for me.",
  },
  {
    id: "papers",
    group: "school",
    needs: [],
    look: { color: "olive", blob: 0, accessory: "glasses" },
    line: "Finds papers on your topic and says which to read first.",
    job: "Find papers on my topic. For each one give me what it found and a link, and say which to read first and why. Tell me when you could only read the summary.",
  },
  {
    id: "editor",
    group: "school",
    needs: [],
    look: { color: "pink", blob: 2, accessory: "beanie" },
    line: "Reads your draft and tells you what to fix first.",
    job: "Read the drafts I send you. Tell me what is unclear, missing or wrong, most important first, and keep my own voice. Don't send or hand in anything.",
  },
  {
    id: "receipts",
    group: "money",
    needs: ["Gmail"],
    look: { color: "blue", blob: 1, accessory: "top-hat" },
    line: "Collects receipts from your email in one spreadsheet.",
    job: "Every week find the receipts and invoices in my email. Keep a spreadsheet with the date, shop, amount and what it was for. Ask me when you can't tell. Don't delete or move the emails.",
  },
  {
    id: "orders",
    group: "money",
    needs: ["Gmail"],
    look: { color: "orange", blob: 0, accessory: "cap" },
    line: "Follows your orders and tells you before a return window closes.",
    job: "Keep track of what I order from the emails shops send. Tell me when something is late, and three days before I can no longer return it. Show me a return or a message to a shop before you submit it.",
  },
  {
    id: "prices",
    group: "money",
    needs: [],
    look: { color: "green", blob: 2, accessory: "sunglasses" },
    line: "Checks prices every day and tells you when one drops.",
    job: "Keep a list of things I want and the price I'd pay. Check the prices every day and tell me only when one gets there. Show me the full total before you buy anything.",
  },
  {
    id: "travel",
    group: "home",
    needs: [],
    look: { color: "blue", blob: 2, accessory: "scarf" },
    line: "Compares flights and places to stay, and keeps the plan in one page.",
    job: "Plan my trips. Compare flights and places to stay by their full price, and keep times, bookings and links in one page. Show me the details and the total before you book or pay.",
  },
  {
    id: "meals",
    group: "home",
    needs: ["your grocery store"],
    look: { color: "orange", blob: 1, accessory: null },
    line: "Plans your meals for the week and fills your grocery cart.",
    job: "Plan my meals for the week from what I like and what I already have. Put what's missing in my cart at my grocery store. Show me the cart and the total before you order.",
  },
  {
    id: "housing",
    group: "home",
    needs: [],
    look: { color: "teal", blob: 2, accessory: "beanie" },
    line: "Looks for apartments that fit and compares what they really cost.",
    job: "Look for apartments that fit my budget, dates and area every day. Keep a list with the full monthly cost and how far each one is. Show me each message or application before you send it.",
  },
  {
    id: "events",
    group: "home",
    needs: [],
    look: { color: "pink", blob: 0, accessory: "headphones" },
    line: "Finds things to do near you each week.",
    job: "Every Thursday find a few events near me that fit what I like and when I'm free. Give me the time, price and link for each. Ask before you sign me up or buy a ticket.",
  },
  {
    id: "news",
    group: "home",
    needs: [],
    look: { color: "purple", blob: 0, accessory: "headphones" },
    line: "Follows your topics and tells you what's new once a day.",
    job: "Follow the topics I give you. Once a day tell me what's new in a few lines, with a link to each source. Say nothing on days when nothing changed.",
  },
  {
    id: "people",
    group: "home",
    needs: [],
    look: { color: "olive", blob: 1, accessory: "scarf" },
    line: "Remembers birthdays and helps you keep in touch.",
    job: "Keep a list of people I care about, with their birthdays and when we last talked. Remind me a few days before a birthday, and draft a message when it's been a while. Ask before you send it.",
  },
  {
    id: "alerts",
    group: "home",
    needs: ["your Android phone"],
    look: { color: "blue", blob: 0, accessory: "cap" },
    line: "Watches your phone's notifications and passes on what matters.",
    job: "Watch the phone notifications I pick, such as my bank or a delivery. Tell me when one needs me and leave out the rest. Ask before you answer a text.",
  },
  {
    id: "calendar",
    group: "work",
    needs: ["Calendar"],
    look: { color: "orange", blob: 2, accessory: "glasses" },
    line: "Checks tomorrow every evening and catches clashes.",
    job: "Look after my calendar. Every evening tell me about tomorrow and anything that clashes, and find a time when I ask. Ask before you invite someone or move or cancel an event.",
  },
  {
    id: "meetings",
    group: "work",
    needs: [],
    look: { color: "teal", blob: 0, accessory: "headphones" },
    line: "Joins your Google Meet calls and writes down what was decided.",
    job: "Take notes in the Google Meet calls I give you. Ask before you join. Afterwards tell me what was decided, who does what and by when. Don't send the notes to anyone unless I say so.",
  },
  {
    id: "reviews",
    group: "work",
    needs: ["GitHub"],
    look: { color: "purple", blob: 1, accessory: "monocle" },
    line: "Reads new pull requests and tells you what to look at.",
    job: "Watch the GitHub repositories I pick. When a pull request opens, read it and tell me what changed, what looks wrong and whether the checks pass. Ask before you comment or merge.",
  },
  {
    id: "files",
    group: "work",
    needs: ["Drive"],
    look: { color: "green", blob: 0, accessory: "bow-tie" },
    line: "Finds the file you mean and keeps your Drive tidy.",
    job: "Look after my Drive. Find a file when I describe it, and suggest better names and folders. Show me the list before you move, rename, share or delete anything.",
  },
  {
    id: "data",
    group: "work",
    needs: [],
    look: { color: "pink", blob: 1, accessory: "glasses" },
    line: "Answers questions about a spreadsheet and draws the chart.",
    job: "Answer questions about the spreadsheets I send you. Show how you got each number, draw a chart when it helps, and say when the data can't answer it. Work on a copy and leave my file as it is.",
  },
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

export const swipedBots = (state: AppState): ReadyBot[] => readyBots(state).slice(0, SWIPED);

export const needsLine = ({ needs }: ReadyBot) => (needs.length ? `Needs ${needs.join(" and ")}` : "No account needed");

export function searchReadyBots(bots: ReadyBot[], query: string): ReadyBot[] {
  const typed = query.toLowerCase().split(/\s+/).filter(Boolean);
  const telling = typed.filter((word) => word.length > 2);
  const wanted = telling.length ? telling : typed;
  return bots.filter((bot) => {
    const text = ` ${[bot.id, bot.group, needsLine(bot), bot.line, bot.job].join(" ").toLowerCase()}`;
    return wanted.every((word) => text.includes(` ${word}`));
  });
}

export const ownLook = (state: AppState): Look => ({ ...newBotAppearance(state), accessory: null });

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
    job: job.trim(),
    ...face,
    ...(accessory ? { accessory } : {}),
    apps: [],
    screenAccess: NEW_BOT_SCREEN_ACCESS,
    greet: true,
  };
}

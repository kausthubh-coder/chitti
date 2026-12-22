import { nameOf } from "@chitti/core/bots.logic";
import { APP_NAMES, appKeyOf, appName } from "@chitti/core/brands";
import { mcpIdOf } from "@chitti/core/mcp.logic";
import { PHONE_PLUGINS, phoneApp } from "@chitti/core/phone.logic";
import { PLUGINS, pluginApp } from "@chitti/core/plugins.logic";
import { type AppState, ReadRule } from "@chitti/core/protocol";
import { usedToolkits } from "../connections/apps.logic.ts";
import type { AskQuick } from "./quick.ts";

const INSTRUCTIONS = `You turn what a person typed into one rule about what their assistants ("bots") do without asking. They see the rule in words and save it themselves, so keep to what they typed and never make it wider.
The user message is JSON: "text" is what they typed, "bot" is the bot whose page they are on or null, "bots" and "apps" list the ids you may use.
Reply with one JSON object and nothing else: {"rule":{…}} or {"problem":"…"}.
The rule has:
- says: "does" (without asking), "asks" (first) or "never".
- botId: an id from "bots", or null for every bot. Use "bot" unless they name another bot or say every bot.
- kinds: one or more of read, edit (make changes), send (messages, email), post (public), submit (forms, applications), delete, use (a Mac app), other.
- where: {"type":"domain","domain":"linkedin.com"} for a website, {"type":"app","app":"gmail"} for one of "apps", with "account" only when they name one, or {"type":"anywhere"}.
- when: only if they named a kind of thing rather than a place, a condition that finishes the word "if", such as "it's a job application". Leave it out otherwise.
- inRoutines: true only if they say it also counts on a schedule or in routines.
Paying and merging code always ask, and no rule can change that. If they ask for that, or the text is not a rule, answer with "problem": one short, plain sentence for them.`;

const UNREAD = { problem: "Chitti couldn't read that as a rule. Say who, what and where, or fill it in yourself." };

const OPTIONAL = ["when", "inRoutines", "account"];

const withoutUnset = (reply: unknown): unknown =>
  JSON.parse(JSON.stringify(reply ?? null), (key, value) => (OPTIONAL.includes(key) && !value ? undefined : value));

const accountApps = (state: AppState): string[] => {
  const servers = Object.values(state.bots).flatMap(({ bot }) => bot.apps.filter((app) => mcpIdOf(app)));
  return [...new Set([...Object.keys(APP_NAMES), ...usedToolkits(state).map(appKeyOf), ...servers])];
};

export async function ruleFromWords(
  ask: AskQuick,
  state: AppState,
  { text, botId }: { text: string; botId: string | null },
  signal: AbortSignal,
): Promise<ReadRule> {
  const apps = [
    ...accountApps(state).map((id) => ({ id, name: appName(id) })),
    ...PHONE_PLUGINS.map(({ id, name }) => ({ id: phoneApp(id), name: `${name} on the phone` })),
    ...PLUGINS.map(({ id, name }) => ({ id: pluginApp(id), name })),
  ];
  const bots = Object.keys(state.bots).map((id) => ({ id, name: nameOf(state, id) }));
  const read = ReadRule.safeParse(withoutUnset(await ask(INSTRUCTIONS, { text, bot: botId, bots, apps }, signal)));
  if (!read.success) return UNREAD;
  if ("problem" in read.data) return read.data;
  const { rule } = read.data;
  if (rule.botId && !state.bots[rule.botId]) return UNREAD;
  const { where } = rule;
  if (where.type === "app" && !apps.some(({ id }) => id === where.app)) return UNREAD;
  return { rule };
}

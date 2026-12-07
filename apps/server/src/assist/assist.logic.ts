import { assistUrl, stripAssistContext } from "@chitti/core/assist.logic";
import type { AppState, AssistContext, AssistResult, Bot, Command } from "@chitti/core/protocol";

type AssistCommand = Extract<Command, { type: "assist.context" }>;

const appSources = [
  { app: "gmail", bot: "inbox", package: "com.google.android.gm", host: /^mail\.google\.com$/ },
  { app: "moodle", bot: "school", package: "com.moodle.moodlemobile", host: /(?:^|\.)moodle(?:[.-]|$)/ },
  { app: "drive", package: "com.google.android.apps.docs", host: /^drive\.google\.com$/ },
  { app: "cal", package: "com.google.android.calendar", host: /^calendar\.google\.com$/ },
  { app: "notion", package: "notion.id", host: /(?:^|\.)notion\.(?:so|site)$/ },
  { app: "github", package: "com.github.android", host: /(?:^|\.)github\.com$/ },
];

function routeBot(bots: Bot[], context: AssistContext | null, lastBotId?: string) {
  const fallback = bots.find((bot) => bot.id === lastBotId);
  if (!context) return fallback;
  const host = context.url?.split("/")[2]?.split(":")[0];
  const source =
    appSources.find((entry) => host && entry.host.test(host)) ??
    appSources.find((entry) => entry.package === context.package);
  const matches = bots.filter((bot) =>
    bot.apps.some((grant) => {
      const app = grant.split("/", 1)[0]?.toLowerCase();
      if (!app) return false;
      const site = app.replace(/^site:/, "");
      return app === context.package || app === source?.app || (host && (host === site || host.endsWith(`.${site}`)));
    }),
  );
  return (
    matches.find((bot) => bot.id === source?.bot) ?? matches.find((bot) => bot === fallback) ?? matches[0] ?? fallback
  );
}

const month =
  "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";
const date = new RegExp(
  `\\b(?:\\d{4}-\\d{1,2}-\\d{1,2}(?:T[\\d:.+Z-]+)?|\\d{1,2}/\\d{1,2}/\\d{2,4}|${month}\\.? \\d{1,2}(?:,? \\d{4})?|\\d{1,2} ${month}(?: \\d{4})?)(?:,? \\d{1,2}:\\d{2}(?: ?[AP]M)?)?\\b`,
  "i",
);
const fileExtension = /\.(?:pdf|docx?|xlsx?|pptx?|csv|zip)(?:$|[?#])/i;

function suggestedCards(context: AssistContext | null): AssistResult["cards"] {
  if (!context) return [];
  const cards: AssistResult["cards"] = [];
  const deadlineLine = context.text
    .split("\n")
    .find((line) => /\b(?:due|deadline|closes)\b/i.test(line) && date.test(line));
  const due = context.details?.due?.match(date)?.[0] ?? deadlineLine?.match(date)?.[0];
  const file =
    context.details?.file ??
    context.text.match(/https?:\/\/[^\s<>"')\]]+\.(?:pdf|docx?|xlsx?|pptx?|csv|zip)\b/i)?.[0] ??
    (context.url && fileExtension.test(context.url) ? context.url : undefined);
  const rule =
    context.details?.rule ??
    context.text
      .split("\n")
      .find((line) => /^(?:rule|policy|late (?:rule|policy))[:\s]/i.test(line.trim()))
      ?.trim();
  if (due) cards.push({ kind: "calendar", label: "Add to calendar", detail: due });
  if (file) {
    const url = assistUrl(file);
    if (url) cards.push({ kind: "drive", label: "Save to Drive", detail: url });
  }
  if (rule && !rule.includes("[removed]"))
    cards.push({ kind: "remember", label: "Remember", detail: rule.slice(0, 500) });
  return cards;
}

export function assistContext(state: Pick<AppState, "bots">, command: AssistCommand): AssistResult {
  const context = stripAssistContext(command.context);
  const bots = Object.values(state.bots).map(({ bot }) => bot);
  const bot = routeBot(bots, context, command.lastBotId);
  return { botId: bot?.id ?? null, context, cards: suggestedCards(context) };
}

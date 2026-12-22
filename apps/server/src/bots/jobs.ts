import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { type Bot, BotTemplate, ModelSettings } from "@chitti/core/protocol";
import type { EventLog } from "../events/eventLog.ts";
import { botFolder, TEMPLATES } from "./folders.ts";

const STARTERS = Object.fromEntries(
  BotTemplate.options.map((name) => [name, readFileSync(join(TEMPLATES, name, "job.md"), "utf8").trim()]),
);

const joined = (...parts: (string | undefined)[]) =>
  parts
    .map((part) => part?.trim())
    .filter(Boolean)
    .join("\n\n");

export const startingJob = (job: string, template?: string) => joined(job, STARTERS[template ?? ""]);

export type OldBot = Omit<Bot, "job" | "models"> & {
  job?: string;
  about?: string;
  instructions?: string;
  models?: Record<string, string>;
};

export const jobFrom = (bot: OldBot) => joined(bot.about, STARTERS[bot.template ?? ""], bot.instructions);

function modelsFrom({ execution, computer, judgment, design, ...models }: Record<string, string>) {
  const helpers = models.helpers ?? execution ?? computer ?? judgment ?? design;
  return ModelSettings.parse({ ...models, ...(helpers ? { helpers } : {}) });
}

export function moveOldBots(home: string, log: EventLog) {
  for (const s of Object.values(log.state().bots)) {
    const bot: OldBot = s.bot;
    const oldModels = bot.models && !ModelSettings.safeParse(bot.models).success;
    if (bot.job !== undefined && !oldModels) continue;
    putAwayAgentsFile(botFolder(home, bot.id));
    log.append({
      type: "bot.updated",
      botId: bot.id,
      patch: {
        ...(bot.job === undefined ? { job: jobFrom(bot) } : {}),
        ...(oldModels ? { models: modelsFrom(bot.models!) } : {}),
      },
    });
  }
  for (const { bot } of Object.values(log.state().bots)) {
    const persona = bot.voiceSettings?.persona.trim();
    if (!persona) continue;
    log.append({
      type: "bot.updated",
      botId: bot.id,
      patch: {
        job: joined(bot.job, `How to sound on calls: ${persona}`),
        voiceSettings: { ...bot.voiceSettings!, persona: "" },
      },
    });
  }
}

function putAwayAgentsFile(folder: string) {
  const agents = join(folder, "AGENTS.md");
  if (existsSync(agents)) {
    const history = join(folder, "notes", "instruction-history");
    mkdirSync(history, { recursive: true });
    renameSync(agents, join(history, `${new Date().toISOString().replace(/[:.]/g, "-")}.md`));
  }
  const claude = join(folder, "CLAUDE.md");
  if (existsSync(claude) && readFileSync(claude, "utf8").trim() === "@AGENTS.md") rmSync(claude);
}

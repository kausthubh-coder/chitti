import { realpathSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { botName } from "@chitti/core/bots.logic";
import type { ApprovalCard, AppState, Bot, EventBody, HarnessName } from "@chitti/core/protocol";
import {
  askedGrant,
  MAX_SCRIPT_FOLDERS,
  type ScriptAsk,
  type ScriptGrant,
  screenAccessOf,
  scriptGrantOf,
  scriptsCan,
  scriptsMissing,
  shortPath,
} from "@chitti/core/screenAccess.logic";
import { z } from "zod";
import type { EventLog } from "../events/eventLog.ts";
import { defineTool } from "../tools/gateway.ts";
import { botFile } from "./folders.ts";
import { FOLDER_SPELLING, scriptFolderProblem } from "./scriptAccess.logic.ts";

export function resolveScriptFolder(input: string, home: string): { folder: string } | { problem: string } {
  const spelled = input.trim();
  if (!spelled.startsWith("~/") && !isAbsolute(spelled)) return { problem: FOLDER_SPELLING };
  const path = spelled.startsWith("~/") ? join(home, spelled.slice(2)) : spelled;
  let real: string;
  try {
    real = realpathSync(path);
    if (!statSync(real).isDirectory()) return { problem: `${spelled} is a file, not a folder.` };
  } catch {
    return { problem: `There's no folder at ${spelled}.` };
  }
  const problem = scriptFolderProblem(real, realpathSync(home));
  return problem ? { problem } : { folder: real };
}

export function checkedScriptGrant(grant: ScriptGrant, home: string): ScriptGrant {
  return {
    internet: grant.internet,
    folders: grant.folders.filter((folder) => {
      const checked = resolveScriptFolder(folder, home);
      return "folder" in checked && checked.folder === folder;
    }),
  };
}

export function allowedFile(botsHome: string, bot: Bot, path: string, home: string) {
  const { folders } = checkedScriptGrant(scriptGrantOf(screenAccessOf(bot)), home);
  return botFile(botsHome, bot.id, path.startsWith("~/") ? join(home, path.slice(2)) : path, folders);
}

export const SCRIPT_ACCESS_ASKED =
  "Asked him on a card. His answer arrives as a new message, and the access starts with your next turn. Don't run the script again until then. Continue independent work. If only waiting, reply exactly [quiet].";

const SCRIPT_ACCESS_DECLINED =
  "He said no to this. Don't ask again unless he brings it up; tell him briefly what you'll do instead.";

export function scriptAccessTool(deps: {
  log: EventLog;
  home: string;
  managerHarness: (botId: string) => HarnessName | null;
  show: (botId: string, card: ApprovalCard) => void;
}) {
  const { log, home } = deps;
  return defineTool({
    name: "request_script_access",
    managerOnly: true,
    description:
      "Ask Kausthubh once to let this bot's scripts (Bash, node, python) write in one more folder or reach the internet. Use it when a script fails with 'Operation not permitted' outside your folder or can't reach a site, and the job needs it, e.g. a project's tracker in ~/dev/career-ops or a scan that downloads job pages. It shows him an approval card; his answer arrives as a new message and the access starts with your next turn. Chrome and Chitti's tools don't need this.",
    input: z.object({
      folder: z
        .string()
        .trim()
        .min(1)
        .max(1024)
        .optional()
        .describe("A full path to an existing folder in his home folder, e.g. ~/dev/career-ops"),
      internet: z.boolean().optional().describe("true to let scripts reach any site"),
      why: z.string().trim().min(1).max(200).describe("The job this serves, in one sentence for his card"),
    }),
    async run({ folder, internet, why }, ctx) {
      if (!folder && !internet) throw new Error("Ask for a folder, the internet, or both.");
      const owner = log.state().bots[ctx.botId];
      if (!owner) throw new Error("This bot no longer exists.");
      if (internet && deps.managerHarness(ctx.botId) === "codex")
        return "Script internet works only while Claude runs this bot's chat, and Codex runs it now, so scripts stay offline. Use Chrome for web pages, or ask only for a folder.";
      let real: string | undefined;
      if (folder) {
        const checked = resolveScriptFolder(folder, home);
        if ("problem" in checked) return checked.problem;
        real = checked.folder;
      }
      const access = screenAccessOf(owner.bot);
      const ask: ScriptAsk = { ...(internet ? { internet: true as const } : {}), ...(real ? { folder: real } : {}) };
      const missing = scriptsMissing(access, ask);
      if (!missing) return `You already have that: your scripts can ${scriptsCan(askedGrant(ask))}.`;
      if (missing.folder && scriptGrantOf(access).folders.length >= MAX_SCRIPT_FOLDERS)
        return `This bot already has ${MAX_SCRIPT_FOLDERS} script folders. Ask him to remove one in its settings first.`;
      const same = (card: ApprovalCard) =>
        card.scriptAccess?.internet === missing.internet && card.scriptAccess?.folder === missing.folder;
      const previous = Object.values(log.state().cards).findLast(
        (item) =>
          item.botId === ctx.botId &&
          item.postedSeq >= (owner.createdSeq ?? 0) &&
          item.card.type === "approval" &&
          same(item.card),
      );
      if (previous?.status === "open") return SCRIPT_ACCESS_ASKED;
      if (
        previous?.close?.answer?.type === "decline" &&
        previous.closedSeq !== null &&
        !log.writtenSince(ctx.botId, previous.closedSeq)
      )
        return SCRIPT_ACCESS_DECLINED;
      deps.show(ctx.botId, {
        type: "approval",
        ...(ctx.origin ? { origin: ctx.origin } : {}),
        action: "other",
        title: `Let ${botName(owner.bot)}'s scripts ${scriptsCan(askedGrant(missing))}?`,
        rows: [
          ...(missing.folder ? [["Folder", shortPath(missing.folder)] as [string, string]] : []),
          ...(missing.internet ? [["Internet", "Its scripts can reach any site"] as [string, string]] : []),
        ],
        goal: why,
        reviewInChat: true,
        scriptAccess: missing,
        confirm: "Allow",
        decline: "Not now",
      });
      return SCRIPT_ACCESS_ASKED;
    },
  });
}

export function newScriptFolderProblem(state: AppState, events: EventBody[], home: string): string | null {
  for (const event of events) {
    const target =
      event.type === "bot.updated"
        ? { botId: event.botId, access: event.patch.screenAccess }
        : event.type === "bot.created"
          ? { botId: event.bot.id, access: event.bot.screenAccess }
          : null;
    const before = state.bots[target?.botId ?? ""]?.bot.screenAccess?.scripts?.folders ?? [];
    for (const folder of target?.access?.scripts?.folders ?? []) {
      if (before.includes(folder)) continue;
      const checked = resolveScriptFolder(folder, home);
      if ("problem" in checked) return checked.problem;
      if (checked.folder !== folder) return `Give ${folder} as its real path, ${checked.folder}.`;
    }
  }
  return null;
}

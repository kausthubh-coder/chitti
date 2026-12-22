import { nameOf } from "@chitti/core/bots.logic";
import { appName } from "@chitti/core/brands";
import { inWords } from "@chitti/core/cardFacts.logic";
import { andList } from "@chitti/core/chat.logic";
import { codingAccessOf, modeLabel } from "@chitti/core/coding.logic";
import { PLUGINS } from "@chitti/core/plugins.logic";
import type { ApprovalCard, AppState, Bot, Command, Routine } from "@chitti/core/protocol";
import { loginAccessFor } from "@chitti/core/rules.logic";
import { describeTrigger } from "@chitti/core/schedule.logic";
import { skillTitle } from "@chitti/core/skillMenu.logic";

type Rows = [string, string][];
type SettingsCard = Pick<ApprovalCard, "title" | "goal" | "rows" | "now" | "onlyHeSees" | "confirm" | "decline">;
type Patch = Extract<Command, { type: "bot.update" }>["patch"];
type Change = {
  what: string;
  title: string;
  goal?: string;
  confirm?: string;
  rows: Rows;
  now: Rows;
  onlyHeSees?: SettingsCard["onlyHeSees"];
};

const appWords = (key: string) => {
  const [app, account] = key.split("/");
  return account ? `${appName(app!)} · ${account}` : appName(app!);
};
const listOf = (names: string[]) => (names.length < 2 ? names.join("") : names.map((name) => `- ${name}`).join("\n"));
const oneLine = (rows: Rows): Rows => rows.filter(([, value]) => value.trim());

function listChange(
  what: string,
  next: string[],
  before: string[],
  words: (key: string) => string,
): Pick<Change, "rows" | "now"> {
  return {
    rows: [
      ["Adds", listOf(next.filter((key) => !before.includes(key)).map(words))],
      ["Removes", listOf(before.filter((key) => !next.includes(key)).map(words))],
    ],
    now: [[`${what} now`, listOf(before.map(words))]],
  };
}

const LOOK = new Set(["color", "blob", "accessory"]);

function botChanges(name: string, bot: Bot | undefined, patch: Patch): Change[] {
  const changes: Change[] = [];
  if (patch.name !== undefined)
    changes.push({
      what: "name",
      title: patch.name ? `Rename ${name} to ${patch.name}?` : `Remove ${name}’s name?`,
      rows: [["New name", patch.name]],
      now: [],
    });
  if (patch.job !== undefined)
    changes.push({
      what: "job",
      title: patch.job.trim() ? `Save this as ${name}’s job?` : `Clear ${name}’s job?`,
      goal: bot?.job.trim() ? "It replaces the job it has now." : `${name} has no job yet.`,
      rows: [["New job", patch.job]],
      now: [],
      ...(bot?.job.trim() ? { onlyHeSees: [{ label: "Job now", jobOf: bot.id }] } : {}),
    });
  if (patch.apps !== undefined)
    changes.push({
      what: "apps",
      title: `Change what ${name} can use?`,
      ...listChange("Can use", patch.apps, bot?.apps ?? [], appWords),
    });
  if (patch.skills !== undefined)
    changes.push({
      what: "skills",
      title: `Change ${name}’s skills?`,
      ...listChange("Skills", patch.skills, bot?.skills ?? [], (skill) => skillTitle(skill, bot?.skillTitles)),
    });
  if (patch.defaultAccounts !== undefined) {
    const accounts = (all: Record<string, string> = {}) =>
      listOf(Object.entries(all).map(([app, account]) => `${appName(app)} · ${account}`));
    changes.push({
      what: "usual accounts",
      title: `Change the accounts ${name} uses first?`,
      rows: [["Uses first", accounts(patch.defaultAccounts) || "No account in particular"]],
      now: [["Uses first now", accounts(bot?.defaultAccounts)]],
    });
  }
  if (patch.paused !== undefined)
    changes.push({
      what: "pause",
      title: patch.paused ? `Pause ${name}?` : `Let ${name} work again?`,
      goal: patch.paused ? "It stops working until you resume it." : "It is paused now.",
      confirm: patch.paused ? "Pause" : "Resume",
      rows: [],
      now: [],
    });
  if (patch.tellsWhenDone !== undefined)
    changes.push({
      what: "alerts",
      title: patch.tellsWhenDone
        ? `Alert you each time ${name} finishes?`
        : `Stop alerting you each time ${name} finishes?`,
      rows: [],
      now: [],
    });
  if (patch.coding !== undefined) {
    const words = ({ projects, mode, unasked }: ReturnType<typeof codingAccessOf>): Rows => [
      ["Projects", projects ? listOf(projects) || "None" : "Every project"],
      ["Permissions", modeLabel(mode)],
      ["Starts work", unasked ? "Without asking you" : "After you say yes"],
    ];
    changes.push({
      what: "coding access",
      title: `Change what ${name} can do in T3 Code?`,
      rows: words(patch.coding),
      now: words(codingAccessOf(bot)).map(([label, value]) => [`${label} now`, value]),
    });
  }
  if (patch.voiceSettings !== undefined)
    changes.push({
      what: "voice",
      title: `Change ${name}’s voice?`,
      rows: Object.entries(patch.voiceSettings).map(([key, value]) => [key, inWords(value)]),
      now: Object.entries(bot?.voiceSettings ?? {}).map(([key, value]) => [`${key} now`, inWords(value)]),
    });
  const look = Object.entries(patch).filter(([key]) => LOOK.has(key));
  if (look.length)
    changes.push({
      what: "look",
      title: `Change ${name}’s look?`,
      rows: look.map(([key, value]) => [key === "blob" ? "Shape" : key, lookWords(key, value)]),
      now: look.map(([key]) => [`${key === "blob" ? "Shape" : key} now`, lookWords(key, bot?.[key as keyof Bot])]),
    });
  return changes;
}

const lookWords = (key: string, value: unknown) =>
  key === "blob" && typeof value === "number"
    ? `Shape ${value + 1}`
    : key === "accessory" && !value
      ? "None"
      : inWords(value);

function routineRows({ title, prompt, schedule, enabled }: Partial<Routine>, when = ""): Rows {
  return [
    [`Name${when}`, title ?? ""],
    [`Runs${when}`, schedule ? describeTrigger(schedule) : ""],
    [`Turned on${when}`, enabled === undefined ? "" : inWords(enabled)],
    [`What it does${when}`, prompt ?? ""],
  ];
}

export function settingsCard(command: Command, state: AppState): SettingsCard {
  const name = "botId" in command && command.botId ? nameOf(state, command.botId) : "";
  const bot = "botId" in command && command.botId ? state.bots[command.botId]?.bot : undefined;
  const card = (title: string, rest: Partial<SettingsCard> = {}): SettingsCard => {
    const now = oneLine(rest.now ?? []);
    return {
      title,
      ...(rest.goal ? { goal: rest.goal } : {}),
      rows: oneLine(rest.rows ?? []),
      ...(now.length ? { now } : {}),
      ...(rest.onlyHeSees?.length ? { onlyHeSees: rest.onlyHeSees } : {}),
      confirm: rest.confirm ?? "Save",
      decline: rest.decline ?? "Don't",
    };
  };
  switch (command.type) {
    case "bot.create":
      return card(`Create a bot called ${command.name || command.id}?`, {
        confirm: "Create",
        rows: [
          ["Job", command.job],
          ["Can use", listOf(command.apps.map(appWords))],
          ["Skills", listOf((command.skills ?? []).map((skill) => skillTitle(skill)))],
        ],
      });
    case "bot.update": {
      const changes = botChanges(name, bot, command.patch);
      const [only] = changes;
      if (!only) return card(`Change ${name}’s settings?`, { goal: "Nothing changes." });
      return changes.length === 1
        ? card(only.title, only)
        : card(`Change ${name}’s ${andList(changes.map(({ what }) => what))}?`, {
            goal: changes.flatMap(({ goal }) => goal ?? []).join(" "),
            rows: changes.flatMap(({ rows, title }) =>
              oneLine(rows).length ? rows : [["Also", title.replace(/\?$/, "")]],
            ),
            now: changes.flatMap(({ now }) => now),
            onlyHeSees: changes.flatMap(({ onlyHeSees }) => onlyHeSees ?? []),
          });
    }
    case "bot.delete": {
      const routines = Object.values(state.routines).filter((routine) => routine.botId === command.botId);
      const memories = state.memory[command.botId]?.length ?? 0;
      return card(`Delete ${name}?`, {
        goal: "Its chat, routines and memories go too.",
        confirm: "Delete",
        rows: [["Memories deleted", memories ? String(memories) : ""]],
        onlyHeSees: [{ label: "Its job", jobOf: command.botId }],
        now: [
          ["Routines deleted", listOf(routines.map(({ title, schedule }) => `${title}, ${describeTrigger(schedule)}`))],
        ],
      });
    }
    case "account.name": {
      const before = state.accountLabels[`${command.app}/${command.account}`] ?? "";
      const account = `${appName(command.app)} · ${command.account}`;
      return card(command.label ? `Call this account ${command.label}?` : "Remove this account’s name?", {
        rows: [["Which account", account]],
        now: [["Name now", before]],
      });
    }
    case "plugin.set": {
      const plugin = PLUGINS.find(({ id }) => id === command.plugin);
      return card(`Turn ${plugin?.name ?? "this plugin"} ${command.on ? "on" : "off"}?`, {
        goal: plugin?.about,
        confirm: command.on ? "Turn on" : "Turn off",
      });
    }
    case "login.access": {
      const never = command.access === "never";
      return card(never ? `Stop ${name} using a saved login?` : `Make ${name} ask before it uses a saved login?`, {
        rows: /^[\w-]+(\.[\w-]+)+$/.test(command.login) ? [["Login", command.login]] : [],
        now: [
          [
            "Now",
            { allow: "Uses it without asking", ask: "Asks you first", never: "Can't use it" }[
              loginAccessFor(state, command.botId, command.login)
            ],
          ],
        ],
      });
    }
    case "site.signIn":
      return card(`Stop every bot signing in to ${command.site}?`, {
        goal: "Only you can turn it back on.",
        confirm: "Stop",
      });
    case "routine.add": {
      const github = command.webhook?.provider === "github" ? command.webhook : undefined;
      return card(`Add the routine “${command.title}” to ${name}?`, {
        confirm: "Add",
        rows: [
          ["Runs", describeTrigger(command.schedule)],
          ["Repository", github?.repo ?? ""],
          ["Starts on", github ? andList(github.events.map((event) => event.replaceAll("_", " "))) : ""],
          ["GitHub account", github?.account ?? ""],
          ["What it does", command.prompt],
        ],
      });
    }
    case "routine.update":
    case "routine.remove":
    case "routine.run": {
      const routine = state.routines[command.routineId];
      const whose = routine ? `${nameOf(state, routine.botId)}’s routine “${routine.title}”` : "this routine";
      const does = (label: string) => [{ label, promptOf: command.routineId }];
      if (command.type === "routine.update") {
        const { title, schedule, enabled, prompt } = command.patch;
        const before = {
          ...(title === undefined ? {} : { title: routine?.title }),
          ...(schedule ? { schedule: routine?.schedule } : {}),
          ...(enabled === undefined ? {} : { enabled: routine?.enabled }),
        };
        return card(`Change ${whose}?`, {
          rows: routineRows(command.patch),
          now: routineRows(before, " now"),
          onlyHeSees: prompt === undefined ? [] : does("What it does now"),
        });
      }
      if (command.type === "routine.run")
        return card(`Run ${whose} now?`, { confirm: "Run", onlyHeSees: does("What it does") });
      return card(`Delete ${whose}?`, {
        confirm: "Delete",
        now: routineRows({ schedule: routine?.schedule, enabled: routine?.enabled }),
        onlyHeSees: does("What it does"),
      });
    }
    case "chat.send":
      return card(`Send this to ${name}?`, {
        goal: `It goes into ${name}’s chat as your message.`,
        confirm: "Send",
        rows: [
          ["Message", command.text],
          ["Quotes", command.quoteText ?? ""],
          ["Files", listOf((command.attachments ?? []).map((file) => file.path.split("/").at(-1)!))],
        ],
      });
    case "chat.react":
      return card(
        command.emoji ? `React ${command.emoji} in ${name}’s chat?` : `Remove your reaction in ${name}’s chat?`,
        { confirm: command.emoji ? "React" : "Remove" },
      );
    case "call.end":
      return card(`End the call with ${name}?`, { confirm: "End call" });
    case "call.decline":
      return card(`Decline the call from ${name}?`, { confirm: "Decline" });
    case "turn.stop":
      return card(`Stop what ${name} is doing?`, { confirm: "Stop" });
    default:
      throw new Error("Chitti can't show this change on a card.");
  }
}

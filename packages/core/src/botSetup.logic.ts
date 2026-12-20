import { pluginOptions } from "./botAccess.logic.ts";
import { botName } from "./bots.logic.ts";
import { accountRows, accountTitle, HEALTH_LABEL } from "./connections.logic.ts";
import {
  type AppState,
  type BotColor,
  BotId,
  type BotState,
  type BotTemplate,
  type Command,
  type ConnectionsView,
  TEAM,
} from "./protocol.ts";

export const builtInAccess = "Each bot has its own Chrome profile. It can use Mac apps when computer use is available.";

export const newBotDraft = {
  name: null as string | null,
  color: null as BotColor | null,
  blob: null as number | null,
  primary: false,
  about: "",
  firstRequest: "",
  template: "" as BotTemplate | "",
  selected: [] as string[],
  memoryFrom: [] as string[],
  handoffFrom: null as string[] | null,
  peerGuard: [] as { id: string; seq: number }[],
};

export function selectPeers(
  state: AppState,
  draft: typeof newBotDraft,
  patch: Partial<Pick<typeof newBotDraft, "memoryFrom" | "handoffFrom">>,
) {
  const { memoryFrom, handoffFrom } = { ...draft, ...patch };
  const peers = [...new Set([...memoryFrom, ...(handoffFrom ?? [])])].sort();
  return {
    memoryFrom,
    handoffFrom,
    peerGuard: peers.map(
      (id) => draft.peerGuard.find((row) => row.id === id) ?? { id, seq: state.bots[id]?.createdSeq ?? 0 },
    ),
  };
}

export function firstReplyState(s: BotState) {
  const first = s.items[0];
  if (
    s.partial ||
    first?.kind !== "user" ||
    s.items.some((i) => i.kind === "bot" || i.kind === "card" || i.kind === "error")
  )
    return null;
  if (s.queue?.some((q) => q.itemId === first.id)) return "First request queued";
  if (s.turn && !s.turn.stopped) return "Working on your first request";
  return null;
}

export function toggleChoice(choices: string[], key: string) {
  return choices.includes(key) ? choices.filter((choice) => choice !== key) : [...choices, key];
}

function suggestName(about: string, template: string, taken: Set<string>) {
  const purpose = about.trim().toLowerCase();
  if (!template && !purpose) return "";
  let base = template;
  if (!base) {
    if (/\b(code|coding|t3|bugs?|pull requests?|github|repos?)\b/.test(purpose)) base = "coder";
    else if (/\b(jobs?|internships?|linkedin|resumes?)\b/.test(purpose)) base = "jobs";
    else if (/\b(subscriptions?|bills?|budget|expenses?)\b/.test(purpose)) base = "money";
    else if (/\b(inbox|emails?|gmail)\b/.test(purpose)) base = "inbox";
    else {
      const words = purpose.match(/[a-z][a-z0-9]*/g) ?? [];
      base =
        words.find(
          (word) =>
            !/^(a|an|the|i|want|you|my|me|to|for|with|help|please|track|manage|find|check|organize|plan|monitor)$/.test(
              word,
            ),
        ) ?? "helper";
    }
  }
  let id = base.slice(0, 24);
  for (let i = 2; taken.has(id); i++) {
    const suffix = `-${i}`;
    id = base.slice(0, 24 - suffix.length) + suffix;
  }
  return id;
}

export function botSetup(state: AppState, view: ConnectionsView | null, draft: typeof newBotDraft, loading = false) {
  const { about, template, selected, memoryFrom, handoffFrom, peerGuard } = draft;
  const taken = new Set([
    TEAM,
    "constructor",
    ...Object.values(state.bots).flatMap(({ bot }) => [bot.id, botName(bot).toLowerCase()]),
  ]);
  const firstRequest = draft.firstRequest.trim();
  const name = draft.name ?? suggestName(about.trim() || firstRequest, template, taken);
  const id = name.trim().toLowerCase().replace(/\s+/g, "-");
  const rows = view && !view.accountsError ? accountRows(view.apps) : [];
  const accounts = rows
    .filter(({ account }) => account.health === "working")
    .map(({ app, account }) => {
      const key = `${app.key}/${account.name}`;
      const detail = [account.name, account.identity !== account.name ? account.identity : null]
        .filter(Boolean)
        .join(" · ");
      return { key, choice: JSON.stringify([key, account.identity]), brand: app.key, title: app.name, detail };
    });
  const unavailable = rows
    .filter(({ account }) => account.health !== "working")
    .map((row) => `${accountTitle(row)} (${HEALTH_LABEL[row.account.health]})`);
  const plugins = pluginOptions(state)
    .filter(({ restriction }) => !restriction)
    .map(({ plugin, key }) => ({
      key,
      choice: key,
      brand: key,
      title: plugin.name,
      detail: plugin.about,
    }));
  const apps = [...accounts, ...plugins].filter(({ choice }) => selected.includes(choice)).map(({ key }) => key);
  const stale =
    selected.length !== apps.length ||
    [...memoryFrom, ...(handoffFrom ?? [])].some((source) => !Object.hasOwn(state.bots, source)) ||
    peerGuard.some((row) => row.seq !== (state.bots[row.id]?.createdSeq ?? 0));
  const refreshing = loading && accounts.some(({ choice }) => selected.includes(choice));
  const error =
    taken.has(id) || taken.has(name.trim().toLowerCase())
      ? "Choose another name. This one is taken."
      : id && !BotId.safeParse(id).success
        ? "Start with a letter and use only letters, digits and dashes."
        : null;
  const command: Command | null =
    !id || error || stale || refreshing
      ? null
      : {
          type: "bot.create",
          id,
          ...(name.trim() !== id ? { name: name.trim() } : {}),
          ...(draft.color !== null ? { color: draft.color } : {}),
          ...(draft.blob !== null ? { blob: draft.blob } : {}),
          ...(draft.primary ? { primary: true as const } : {}),
          about,
          ...(firstRequest ? { firstRequest } : {}),
          apps,
          ...(template ? { template } : {}),
          memoryFrom,
          ...(handoffFrom != null ? { handoffFrom } : {}),
          ...(peerGuard.length ? { peerGuard } : {}),
        };
  const pluginHint = !state.plugins.t3 ? "For coding, turn on T3 Code in Connections." : null;
  const unavailableView = !view || !!view.accountsError;
  const accountHint = unavailableView
    ? "Accounts unavailable."
    : unavailable.length
      ? `Check these accounts in Connections. ${unavailable.join(", ")}`
      : !accounts.length
        ? "Add an account in Connections."
        : null;
  const groups = [
    { title: "Plugins", choices: plugins, hint: pluginHint, retry: false },
    {
      title: "Accounts",
      choices: accounts,
      hint: loading ? "Loading accounts…" : accountHint,
      retry: !loading && unavailableView,
    },
  ];
  return { name, id, error, groups, stale, command };
}

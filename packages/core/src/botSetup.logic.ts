import { pluginOptions } from "./botAccess.logic.ts";
import { botName } from "./bots.logic.ts";
import { accountRows, accountTitle, HEALTH_LABEL } from "./connections.logic.ts";
import { mcpAddress, mcpApp } from "./mcp.logic.ts";
import {
  type AppState,
  type BotColor,
  BotId,
  type BotState,
  type Command,
  type ConnectionsView,
  TEAM,
} from "./protocol.ts";
import { NEW_BOT_SCREEN_ACCESS } from "./screenAccess.logic.ts";

export const newBotDraft = {
  name: null as string | null,
  color: null as BotColor | null,
  blob: null as number | null,
  primary: false,
  job: "",
  firstRequest: "",
  screenAccess: NEW_BOT_SCREEN_ACCESS,
  selected: [] as string[],
  handoffFrom: null as string[] | null,
  peerGuard: [] as { id: string; seq: number }[],
};

export function selectPeers(
  state: AppState,
  draft: typeof newBotDraft,
  patch: Partial<Pick<typeof newBotDraft, "handoffFrom">>,
) {
  const { handoffFrom } = { ...draft, ...patch };
  const peers = (handoffFrom ?? []).toSorted();
  return {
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

function nameBase(purpose: string) {
  if (/\b(code|coding|t3|bugs?|pull requests?|github|repos?)\b/.test(purpose)) return "coder";
  if (/\b(jobs?|internships?|linkedin|resumes?)\b/.test(purpose)) return "jobs";
  if (/\b(subscriptions?|bills?|budget|expenses?)\b/.test(purpose)) return "money";
  if (/\b(inbox|emails?|gmail)\b/.test(purpose)) return "inbox";
  const words = purpose.match(/[a-z][a-z0-9]*/g) ?? [];
  return (
    words.find(
      (word) =>
        !/^(a|an|the|i|want|you|my|me|to|for|with|help|please|track|manage|find|check|organize|plan|monitor|keep|up|watch|handle|look|after|all|and|of|on|in|every|tell|what|do|get|make)$/.test(
          word,
        ),
    ) ?? "helper"
  );
}

function suggestName(job: string, taken: Set<string>) {
  const purpose = job.trim().toLowerCase();
  if (!purpose) return "";
  const base = nameBase(purpose);
  let id = base.slice(0, 24);
  for (let i = 2; taken.has(id); i++) {
    const suffix = `-${i}`;
    id = base.slice(0, 24 - suffix.length) + suffix;
  }
  return id;
}

export function botSetup(state: AppState, view: ConnectionsView | null, draft: typeof newBotDraft, loading = false) {
  const { job, selected, handoffFrom, peerGuard, screenAccess } = draft;
  const taken = new Set([
    TEAM,
    "constructor",
    ...Object.values(state.bots).flatMap(({ bot }) => [bot.id, botName(bot).toLowerCase()]),
  ]);
  const firstRequest = draft.firstRequest.trim();
  const name = draft.name ?? suggestName(job.trim() || firstRequest, taken);
  const id = name.trim().toLowerCase().replace(/\s+/g, "-");
  const rows = view && !view.accountsError ? accountRows(view.apps) : [];
  const accounts = rows
    .filter(({ account }) => account.health === "working")
    .map(({ app, account }) => {
      const key = `${app.key}/${account.name}`;
      const detail = [account.label, account.identity].filter(Boolean).join(" · ") || account.name;
      return { key, choice: JSON.stringify([key, account.identity]), brand: app.key, title: app.name, detail };
    });
  const servers = (view?.mcps ?? [])
    .filter(({ status }) => status === "working")
    .map((server) => {
      const key = mcpApp(server.id);
      return { key, choice: key, brand: key, title: server.name, detail: mcpAddress(server.link) };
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
  const apps = [...accounts, ...servers, ...plugins]
    .filter(({ choice }) => selected.includes(choice))
    .map(({ key }) => key);
  const stale =
    selected.length !== apps.length ||
    (handoffFrom ?? []).some((source) => !Object.hasOwn(state.bots, source)) ||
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
          job,
          ...(firstRequest ? { firstRequest } : {}),
          apps,
          screenAccess,
          ...(handoffFrom != null ? { handoffFrom } : {}),
          ...(peerGuard.length ? { peerGuard } : {}),
        };
  const pluginHint = !state.plugins.t3 ? "For coding, turn on T3 Code in Settings." : null;
  const unavailableView = !view || !!view.accountsError;
  const accountHint = unavailableView
    ? "Accounts unavailable."
    : unavailable.length
      ? `Check these accounts in Settings. ${unavailable.join(", ")}`
      : !accounts.length
        ? "Add an account in Settings."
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

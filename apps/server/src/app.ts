import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Command, HarnessName, Live, Receipt } from "@chitti/core/protocol";
import { botTools } from "./bots/botTools.ts";
import { botFolder, ensureBotFolder, listSharedSkills } from "./bots/folders.ts";
import { createRunner } from "./bots/runner.ts";
import { answerForModel, CARD_WAIT_MS, createCards } from "./cards/cards.ts";
import { leftHost } from "./cards/leaving.logic.ts";
import { forModel, WAKING_REACTIONS } from "./chat/chat.logic.ts";
import { chatTools } from "./chat/chatTools.ts";
import { decide } from "./commands/commands.logic.ts";
import type { Executor } from "./connections/executor.ts";
import { gatewayTools } from "./connections/gatewayTools.ts";
import { openEventLog } from "./events/eventLog.ts";
import { browserServer } from "./harness/browser.ts";
import type { Harness } from "./harness/harness.ts";
import { pausedByTakeOver } from "./leases/leases.logic.ts";
import { createLeases } from "./leases/leases.ts";
import type { ChittiChrome } from "./logins/chittiChrome.ts";
import { hostOf, matchesHost } from "./logins/hosts.logic.ts";
import { loginTools } from "./logins/loginTools.ts";
import type { LoginSource } from "./logins/onepassword.ts";
import type { PasskeyStore } from "./logins/passkeys.ts";
import { memoryTools } from "./memory/memoryTools.ts";
import { type Ask, createTidy } from "./memory/tidy.ts";
import {
  ancestors,
  lockedUntil,
  PAGE_POLICY,
  pagePath,
  pageType,
  type Reserved,
  uploadPath,
} from "./pages/pages.logic.ts";
import type { Kriyan, KriyanAuth } from "./planner/kriyan.ts";
import { plannerTools } from "./planner/plannerTools.ts";
import { latestAndroidRelease } from "./releases/releases.ts";
import { routineTools } from "./routines/routineTools.ts";
import { createToolGateway } from "./tools/gateway.ts";
import { openLedger } from "./usage/ledger.ts";
import { usageView } from "./usage/usageView.ts";

export type AppOptions = {
  home: string;
  toolsBaseUrl: string;
  publicUrl?: string | null;
  harnesses: Partial<Record<HarnessName, Harness>>;
  sharedSkills?: string | null;
  executor?: Executor | null;
  logins?: { chrome: ChittiChrome; source: LoginSource; passkeys: PasskeyStore } | null;
  browse?: boolean;
  kriyan?: { client: Kriyan; auth: KriyanAuth | null } | null;
  ask?: Ask;
  t3Db?: string;
  report?: (line: string) => void;
};

export type Chitti = ReturnType<typeof createChitti>;

export function createChitti(options: AppOptions) {
  mkdirSync(options.home, { recursive: true });
  const log = openEventLog(join(options.home, "events.sqlite"));
  const ledger = openLedger(join(options.home, "usage.sqlite"));
  const newId = () => randomUUID();
  for (const s of Object.values(log.state().bots)) {
    if (s.turn) log.append({ type: "turn.ended", botId: s.bot.id, turnId: s.turn.id, status: "interrupted" });
    if (s.work) log.append({ type: "work.ended", botId: s.bot.id, workId: s.work.id, status: "interrupted" });
  }
  const liveListeners = new Set<(live: Live | { botId: string; itemId: string; text: null }) => void>();
  const chrome = options.logins?.chrome ?? null;
  const cards = createCards(
    log,
    newId,
    CARD_WAIT_MS,
    chrome
      ? {
          leaving: async (host) => {
            const pages = await chrome.pages().catch(() => []);
            const watched = new Set(pages.filter((p) => matchesHost(hostOf(p.url) ?? "", host)).map((p) => p.id));
            if (!watched.size) return null;
            return async () =>
              leftHost(
                watched,
                host,
                (await chrome.pages()).map((p) => ({
                  id: p.id,
                  host: hostOf(p.url),
                  path: URL.canParse(p.url) ? new URL(p.url).pathname : "",
                  text: () => chrome.textOf(p),
                })),
              );
          },
          answer: (botId, itemId, answer) =>
            dispatch(`watch:${itemId}`, { type: "card.answer", botId, itemId, answer }),
        }
      : null,
  );
  const leases = createLeases(log);
  for (const [resource, lease] of Object.entries(log.state().leases)) leases.release(resource, lease.holder);
  let takeOver: { botId: string | null; itemId: string | null; at: number } | null = null;
  const tidy = createTidy(log, options.ask ?? (async () => '{"proposals":[]}'), newId);
  const runner = createRunner({
    log,
    leases,
    harnesses: options.harnesses,
    tools: (botId, role) => gateway.endpoint(botId, role),
    browser:
      options.browse && options.logins
        ? async (cwd) => {
            options.logins!.chrome.launch().catch((error) => options.report?.(`Chitti's Chrome: ${error}`));
            return browserServer(options.logins!.chrome.endpoint, join(cwd, "browser"));
          }
        : undefined,
    home: options.home,
    sharedSkills: options.sharedSkills ?? null,
    newId,
    live: (live) => {
      for (const listener of liveListeners) listener(live);
    },
    report: options.report,
    onLimits: (limits) => ledger.record(limits),
  });
  const gateway = createToolGateway(options.toolsBaseUrl, [
    ...cards.tools,
    ...botTools(log, runner),
    ...chatTools(log, newId),
    ...memoryTools(log, newId),
    ...routineTools(log, newId),
    ...gatewayTools(log, cards, options.executor ?? null, newId),
    ...(options.kriyan
      ? plannerTools({
          kriyan: options.kriyan.client,
          auth: options.kriyan.auth,
          openSignIn: options.logins
            ? async (url) => {
                await options.logins!.chrome.open(url);
              }
            : null,
          callbackBase: options.publicUrl ?? options.toolsBaseUrl,
          log,
          linksFile: join(options.home, "kriyan-links.json"),
          newId,
        })
      : []),
    ...(options.logins
      ? loginTools({
          chrome: options.logins.chrome,
          logins: options.logins.source,
          passkeys: options.logins.passkeys,
          log,
        })
      : []),
  ]);

  log.subscribe((event) => {
    if (event.type !== "routine.ran") return;
    const routine = log.state().routines[event.routineId];
    if (!routine) return;
    runner.send(
      routine.botId,
      `It's time for your routine "${routine.title}". ${routine.prompt}\nWhen you're done, tell Kausthubh in one or two short sentences what you did.`,
    );
  });

  function dispatch(commandId: string, command: Command): Receipt {
    const before = log.state();
    const result = log.commit(commandId, (state) => decide(state, command, Date.now(), newId));
    if (!result.ok) return { commandId, ok: false, error: result.error };
    if (!result.events.length && command.type !== "turn.stop") return { commandId, ok: true };
    switch (command.type) {
      case "bot.update": {
        const bot = log.state().bots[command.botId]?.bot;
        if (bot) ensureBotFolder(options.home, bot);
        break;
      }
      case "bot.create": {
        const bot = log.state().bots[command.id]?.bot;
        if (bot) ensureBotFolder(options.home, bot);
        break;
      }
      case "chat.send": {
        const added = result.events.find((e) => e.type === "item.added");
        const itemId = added?.type === "item.added" ? added.item.id : null;
        const s = log.state().bots[command.botId];
        if (s) runner.send(command.botId, forModel(s, command.text.trim(), itemId), itemId);
        break;
      }
      case "chat.react": {
        const s = log.state().bots[command.botId];
        const item = s?.items.find((i) => i.id === command.itemId);
        if (s && item?.kind === "bot" && command.emoji && WAKING_REACTIONS.includes(command.emoji))
          runner.send(command.botId, forModel(s, "", null));
        break;
      }
      case "card.answer": {
        if (cards.deliver(command.itemId, command.answer)) break;
        const item = log.state().bots[command.botId]?.items.find((i) => i.id === command.itemId);
        if (item?.kind === "card") runner.send(command.botId, answerForModel(item.card, command.answer));
        break;
      }
      case "turn.stop":
        cards.release(command.botId);
        runner.stop(command.botId);
        break;
      case "screen.take":
        takeOver = { botId: command.botId, itemId: command.itemId, at: Date.now() };
        for (const botId of pausedByTakeOver(before.leases)) {
          cards.release(botId);
          runner.pauseForHuman(botId);
        }
        break;
      case "screen.give": {
        const from = takeOver;
        takeOver = null;
        if (from?.botId && from.itemId && !command.cancel) {
          const item = log.state().bots[from.botId]?.items.find((i) => i.id === from.itemId);
          if (item?.kind === "card" && !item.answer)
            dispatch(`${commandId}:card`, {
              type: "card.answer",
              botId: from.botId,
              itemId: from.itemId,
              answer: { type: "handled", how: "took-over", heldMs: command.heldMs },
            });
        }
        break;
      }
    }
    return { commandId, ok: true };
  }

  return {
    log,
    gateway,
    skills: () => listSharedSkills(options.sharedSkills ?? null),
    androidRelease: () => latestAndroidRelease(options.home),
    async saveFile(botId: string, name: string, body: ArrayBuffer) {
      const bot = log.state().bots[botId]?.bot;
      if (!bot) return null;
      const path = uploadPath(name);
      const target = join(ensureBotFolder(options.home, bot), path);
      mkdirSync(dirname(target), { recursive: true });
      await Bun.write(target, body);
      return { path };
    },
    async page(botId: string, raw: string): Promise<Response> {
      const bot = log.state().bots[botId]?.bot;
      const path = pagePath(raw);
      const type = path ? pageType(path) : null;
      if (!bot || !path || !type) return new Response("not found", { status: 404 });
      const dir = botFolder(options.home, botId);
      const reserved: Reserved[] = [];
      for (const folder of ancestors(path)) {
        const opens = Bun.file(join(dir, folder, "OPENS"));
        if (await opens.exists()) reserved.push({ path: `${folder}/`, from: (await opens.text()).trim() });
      }
      const until = lockedUntil(path, reserved, new Date());
      if (until)
        return new Response(`This is a reserved practice form. It opens on ${until}.`, {
          status: 403,
          headers: { "content-type": "text/plain; charset=utf-8" },
        });
      const file = Bun.file(join(dir, path));
      if (!(await file.exists())) return new Response("not found", { status: 404 });
      return new Response(file, {
        headers: { "content-type": type, "content-security-policy": PAGE_POLICY, "cache-control": "no-cache" },
      });
    },
    runner,
    leases,
    dispatch,
    executor: options.executor ?? null,
    kriyanAuth: options.kriyan?.auth ?? null,
    signedInElsewhere(urlPart: string) {
      for (const s of Object.values(log.state().bots))
        for (const item of s.items) {
          if (item.kind !== "card" || item.answer || item.card.type !== "blocked") continue;
          if (!item.card.link?.url.includes(urlPart)) continue;
          const answer = { type: "handled", how: "approved-elsewhere", heldMs: 0 } as const;
          log.commit(`signed-in:${item.id}`, (state) =>
            decide(state, { type: "card.answer", botId: s.bot.id, itemId: item.id, answer }, Date.now(), newId),
          );
          cards.deliver(item.id, answer);
        }
    },
    ledger,
    usage: () => usageView({ log, ledger, t3Db: options.t3Db ?? "", limits: runner.limits() }),
    logins: options.logins ?? null,
    tidy,
    onLive(listener: (live: Live | { botId: string; itemId: string; text: null }) => void) {
      liveListeners.add(listener);
      return () => liveListeners.delete(listener);
    },
    async close() {
      for (const harness of Object.values(options.harnesses)) await harness?.close();
      ledger.close();
      log.close();
    },
  };
}

import { nameOf } from "@chitti/core/bots.logic";
import { inWords, plainLabel } from "@chitti/core/cardFacts.logic";
import {
  botMayUsePhone,
  type PhonePlugin,
  phoneApp,
  phoneDevice,
  phoneFor,
  phonePlugin,
} from "@chitti/core/phone.logic";
import {
  type ApprovalCard,
  type Card,
  type CardAnswer,
  CHAT_ORIGIN,
  type ChatItemOf,
  PHONE,
  type PhoneRequest,
  type PhoneResult,
  type Rule,
  type RunOrigin,
  type ToolUse,
} from "@chitti/core/protocol";
import type { Act } from "@chitti/core/rules.logic";
import type { Permissions } from "../approvals/permissions.ts";
import { type Cards, DEFERRED_APPROVAL_MS } from "../cards/cards.ts";
import { actionDigest, bindingOf, claimApproval, EXPIRED } from "../cards/execution.ts";
import { closeCard, postCard } from "../cards/ledger.ts";
import type { EventLog } from "../events/eventLog.ts";
import type { Leases } from "../leases/leases.ts";
import type { ToolContext } from "../tools/gateway.ts";
import { describe, PhoneArgsError, phoneArgs, phoneReply } from "./phone.logic.ts";
import { lookOf, privateAppsRule, type Step, stepWords } from "./phoneApps.logic.ts";

export const PHONE_WAIT_MS = 45_000;
export const ONCE_MS = 10 * 60_000;
export const NEXT_WAIT_MS = 20_000;

export const ACCESS_ASKED =
  "The phone access card is in chat and in the phone's assistant. It is his OK for you, separate from the switch in Settings, so never send him to Settings for it. Chitti will ask separately for any required action approval and report the result. Do not repeat the request or the card details. Continue independent work.";

type Held = {
  ctx: ToolContext;
  botId: string;
  plugin: PhonePlugin;
  action: string;
  input: Record<string, unknown>;
  args: Record<string, unknown>;
  why: string | null;
  phoneStep?: ApprovalCard["phoneStep"];
  origin?: RunOrigin;
};

export type PhoneDeps = {
  log: EventLog;
  cards: Cards;
  leases: Leases;
  permissions: Permissions;
  newId: () => string;
  tellBot: (botId: string, text: string, origin?: RunOrigin) => void;
  grant: (botId: string, app: string) => void;
  waitMs?: number;
  nextWaitMs?: number;
  now?: () => number;
};

export type Phone = ReturnType<typeof createPhone>;

export function createPhone(deps: PhoneDeps) {
  const { log, cards, leases, permissions, newId } = deps;
  const now = deps.now ?? Date.now;
  const waitMs = deps.waitMs ?? PHONE_WAIT_MS;
  const queue = new Map<string, { request: PhoneRequest; deviceId: string; held: Held; approvalId?: string }>();
  const waiting = new Map<string, (result: PhoneResult | null) => void>();
  const held = new Map<string, Held>();
  const once = new Map<string, number>();
  const refusals = new Map<string, string>();
  const wakeListeners = new Set<() => void>();
  const listening = new Map<string, () => void>();
  const checking = new Map<string, () => void>();
  log.subscribe((event) => {
    if (event.type === "item.added" && event.item.kind === "card") {
      for (const id of event.item.supersedes ?? []) {
        const waiter = log.state().cards[id]?.waiter;
        if (waiter?.kind === "phone") held.delete(waiter.requestId);
      }
    }
    if (event.type !== "bot.updated" || !event.patch.apps) return;
    for (const key of [...once.keys()]) {
      const [botId, pluginId] = key.split(":");
      if (botId === event.botId && !event.patch.apps.includes(phoneApp(pluginId!))) once.delete(key);
    }
  });

  const record = (botId: string, plugin: string, action: string, outcome: ToolUse["outcome"], origin?: RunOrigin) =>
    log.append({
      type: "tool.used",
      use: { id: newId(), botId, app: phoneApp(plugin), tool: `${plugin}.${action}`, outcome, at: now(), origin },
    });

  function askForAccess(h: Held, card: Extract<Card, { type: "phone-access" }>) {
    const id = newId();
    held.set(id, h);
    const at = now();
    const actionKey = phoneDigest(h, phoneFor(log.state(), h.plugin.id)?.id);
    const execution = { digest: actionKey, expiresAt: at + DEFERRED_APPROVAL_MS };
    const bound = { ...card, execution, ...(h.phoneStep ? { phoneStep: h.phoneStep } : {}) };
    postCard(log, h.botId, id, bound, { kind: "phone", requestId: id, actionKey }, at);
  }

  function phoneDigest(h: Held, deviceId: string | undefined) {
    return actionDigest({ tool: h.plugin.id, action: h.action, deviceId, input: h.input });
  }

  const actOf = (botId: string, plugin: PhonePlugin, action: string, origin: RunOrigin = CHAT_ORIGIN): Act => ({
    botId,
    kinds: [plugin.actions[action]!],
    place: { app: phoneApp(plugin.id) },
    origin,
  });

  function cardFor(h: Held): ApprovalCard {
    const what = describe(h.plugin.id, h.action, h.args);
    const text = typeof h.args.text === "string" ? h.args.text : null;
    return {
      type: "approval",
      action: h.plugin.actions[h.action] === "send" ? "send" : "other",
      ...(h.phoneStep ? { phoneStep: h.phoneStep } : {}),
      ...(h.origin ? { origin: h.origin } : {}),
      title: `Let ${nameOf(log.state(), h.botId)} ${what}?`,
      ...(h.why ? { goal: h.why } : {}),
      rows: [
        ["Phone", h.plugin.name],
        ...(typeof h.args.to === "string" ? [["To", h.args.to] as [string, string]] : []),
        ...Object.entries(h.args).flatMap<[string, string]>(([key, value]) => {
          if (key === "to" || key === "text") return [];
          if (key === "steps") return [["Steps", (value as Step[]).map(stepWords).join(", ")]];
          const formatted =
            typeof value === "number" && ["at", "start", "end", "from"].includes(key)
              ? new Date(value).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })
              : inWords(value, key);
          return [[plainLabel(key), formatted]];
        }),
      ],
      ...(text ? { preview: text } : {}),
      scope: { kinds: [h.plugin.actions[h.action]!], where: { type: "app", app: phoneApp(h.plugin.id) } },
      confirm: h.plugin.actions[h.action] === "send" ? "Send" : "Allow",
      decline: "Don't",
    };
  }

  function askToAct(h: Held) {
    return cards.askApproval(h.ctx, h.botId, cardFor(h), phoneDigest(h, phoneFor(log.state(), h.plugin.id)?.id), {
      use: { app: phoneApp(h.plugin.id), tool: `${h.plugin.id}.${h.action}` },
    })!;
  }

  function ready(botId: string, pluginId: string) {
    const state = log.state();
    return botMayUsePhone(state.bots[botId]?.bot.apps ?? [], pluginId) && !!phoneFor(state, pluginId);
  }

  function permitted(botId: string, plugin: PhonePlugin, action: string) {
    const state = log.state();
    const allowed =
      botMayUsePhone(state.bots[botId]?.bot.apps ?? [], plugin.id) || (once.get(`${botId}:${plugin.id}`) ?? 0) > now();
    return allowed && permissions.now(actOf(botId, plugin, action)).says !== "never";
  }

  async function execute(
    h: Held,
    outcome: "allowed" | "approved",
    signal?: AbortSignal,
    approvalId?: string,
  ): Promise<{ text: string; jpeg?: string; done: boolean }> {
    const stopped = (text: string) => ({ text, done: false });
    if (!permitted(h.botId, h.plugin, h.action)) {
      record(h.botId, h.plugin.id, h.action, "refused", h.origin);
      return stopped(
        `Kausthubh's access or rules changed, so Chitti didn't ${describe(h.plugin.id, h.action, h.args)}.`,
      );
    }
    const { inMinutes, ...rest } = h.args;
    const args = typeof inMinutes === "number" ? { ...rest, at: now() + inMinutes * 60_000 } : h.args;
    if (typeof args.at === "number" && args.at < now()) {
      record(h.botId, h.plugin.id, h.action, "refused", h.origin);
      return stopped(
        `That time passed while it waited for his OK, so Chitti didn't ${describe(h.plugin.id, h.action, h.args)}.`,
      );
    }
    const device = phoneFor(log.state(), h.plugin.id);
    if (!device) {
      record(h.botId, h.plugin.id, h.action, "failed", h.origin);
      return stopped(`${h.plugin.name} is off on his phone now.`);
    }
    if (h.plugin.id === "apps") {
      const screen = leases.acquire(PHONE, h.botId);
      if (!screen.ok)
        return stopped(`${nameOf(log.state(), screen.heldBy)} is using his phone. Do other work and try again later.`);
    }
    if (approvalId) {
      const { previous } = claimApproval(
        log,
        h.botId,
        approvalId,
        phoneDigest(h, device.id),
        (answer) => answer?.type === "approve" || (answer?.type === "access" && answer.decision !== "no"),
        now(),
      );
      if (previous) {
        if (previous.result !== null) return { text: previous.result, done: true };
        throw new Error(previous.error ?? "Chitti could not confirm what the phone did. Check before asking again.");
      }
    }
    const request: PhoneRequest = {
      id: approvalId ?? newId(),
      botId: h.botId,
      plugin: h.plugin.id,
      action: h.action,
      args:
        h.plugin.id === "apps"
          ? {
              ...args,
              hold: String(log.state().leases[PHONE]?.since),
              botName: nameOf(log.state(), h.botId),
              look: lookOf(log.state().bots[h.botId]?.bot.color ?? "blue"),
              privateApps: privateAppsRule,
            }
          : args,
    };
    queue.set(request.id, { request, deviceId: device.id, held: h, approvalId });
    const result = await new Promise<PhoneResult | null>((resolve) => {
      const timer = setTimeout(() => finish(null), waitMs);
      const onAbort = () => finish(null);
      function finish(value: PhoneResult | null) {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        waiting.delete(request.id);
        queue.delete(request.id);
        checking.get(request.id)?.();
        resolve(value);
      }
      waiting.set(request.id, finish);
      signal?.addEventListener("abort", onAbort, { once: true });
      const phoneListens = listening.get(device.id);
      if (phoneListens) phoneListens();
      else for (const listener of wakeListeners) listener();
    });
    const refusal = refusals.get(request.id);
    if (refusal) {
      refusals.delete(request.id);
      record(h.botId, h.plugin.id, h.action, "refused", h.origin);
      return stopped(refusal);
    }
    if (!result) {
      record(h.botId, h.plugin.id, h.action, "failed", h.origin);
      return stopped(
        h.plugin.actions[h.action] === "read"
          ? "His phone didn't answer in time. It may be off or offline. Don't retry right away; tell him if it matters."
          : `His phone didn't confirm in time, so it may or may not have done it (${describe(h.plugin.id, h.action, h.args)}). Don't retry; check first or ask him.`,
      );
    }
    if (!result.ok) {
      record(h.botId, h.plugin.id, h.action, "failed", h.origin);
      if (result.reason === "permission" || result.reason === "off")
        return stopped(
          `${h.plugin.name} needs his OK on the phone: ${result.error} He can fix it in Chitti on his phone under Settings, Accounts and plugins, This phone.`,
        );
      return stopped(`His phone couldn't do it: ${result.error}`);
    }
    try {
      const reply = phoneReply(h.plugin.id, h.action, result.data, now(), args);
      record(h.botId, h.plugin.id, h.action, outcome, h.origin);
      return { ...reply, done: true };
    } catch {
      record(h.botId, h.plugin.id, h.action, "failed", h.origin);
      return stopped(
        "His phone answered with something Chitti couldn't read. The Chitti app on his phone may need an update.",
      );
    }
  }

  async function call(
    ctx: ToolContext,
    pluginId: string,
    input: Record<string, unknown> & { action: string },
    why: string | null,
  ): Promise<string | { text: string; jpeg: string }> {
    const { botId, signal, origin, approval } = ctx;
    const plugin = phonePlugin(pluginId);
    if (!plugin) return `There's no phone plugin named ${pluginId}.`;
    const group = plugin.actions[input.action];
    if (!group) return `${plugin.name} can't ${input.action}.`;
    let args: Record<string, unknown>;
    try {
      args = phoneArgs(plugin.id, input, now());
    } catch (error) {
      if (error instanceof PhoneArgsError) return error.message;
      throw error;
    }
    const state = log.state();
    const bot = state.bots[botId]?.bot;
    if (!bot) return "No such bot.";
    const act = actOf(botId, plugin, input.action, origin);
    const refused = (rule: Rule | undefined) => {
      record(botId, plugin.id, input.action, "refused", origin);
      return permissions.refusal(rule, describe(plugin.id, input.action, args));
    };
    const first = permissions.now(act);
    if (first.says === "never" && !approval) return refused(first.rule);
    if (!phoneDevice(state))
      return "Kausthubh hasn't set up the Chitti app on his phone, so phone tools don't work yet.";
    if (!phoneFor(state, plugin.id))
      return `${plugin.name} is turned off on his phone. If you need it, tell him he can turn it on in the Chitti app under Settings, Accounts and plugins, This phone.`;
    const h: Held = { ctx, botId, plugin, action: input.action, input, args, why, origin };
    if (approval) return (await execute(h, "approved", signal, approval)).text;
    if (plugin.id === "contacts" || plugin.id === "messages") {
      h.phoneStep =
        input.action === "send"
          ? { kind: "send" }
          : {
              kind: plugin.id === "contacts" ? "contact" : args.from ? "conversation" : "texts",
              ...(input.for_text === true ? { forText: true } : {}),
            };
    }
    const allowedOnce = (once.get(`${botId}:${plugin.id}`) ?? 0) > now();
    if (!botMayUsePhone(bot.apps, plugin.id) && !allowedOnce) {
      askForAccess(h, {
        type: "phone-access",
        plugin: plugin.id,
        ...(origin ? { origin } : {}),
        action: describe(plugin.id, input.action, args),
        ...(group === "send" && first.says === "asks" ? { reviewBeforeSend: true } : {}),
        ...(why ? { reason: why } : {}),
      });
      return ACCESS_ASKED;
    }
    const card = cardFor(h);
    const ruling = await permissions.check(act, card, { plugin: plugin.id, action: input.action, args, why }, signal);
    if (ruling.says === "never") return refused(ruling.rule);
    if (ruling.says === "asks") return askToAct(h);
    const wentAhead = permissions.letThrough(botId, card, ruling);
    if (!wentAhead) return askToAct(h);
    const { text, jpeg, done } = await execute(h, "allowed", signal);
    if (!done) permissions.didNotFinish(botId, ruling, wentAhead);
    return jpeg ? { text, jpeg } : text;
  }

  function later(h: Held, intro: string, approvalId: string) {
    execute(h, "approved", undefined, approvalId).then(
      ({ text }) => {
        log.finishApproval(approvalId, text, null);
        deps.tellBot(h.botId, `${intro} ${text}`, h.origin);
      },
      (error) => {
        const reason = error instanceof Error ? error.message : String(error);
        log.finishApproval(approvalId, null, reason);
        deps.tellBot(h.botId, `${intro} ${reason}`, h.origin);
      },
    );
  }

  function proceed(h: Held, decision: "once" | "always", approvalId: string) {
    const what = describe(h.plugin.id, h.action, h.args);
    if (permissions.now(actOf(h.botId, h.plugin, h.action, h.origin)).says === "asks") {
      askToAct(h);
      return;
    }
    later(
      h,
      `[Phone] Kausthubh let you use ${h.plugin.name}${decision === "once" ? " for the next 10 minutes" : ""}. You asked to ${what}:`,
      approvalId,
    );
  }

  function allow(botId: string, plugin: PhonePlugin, decision: "once" | "always") {
    if (decision === "always") deps.grant(botId, phoneApp(plugin.id));
    else once.set(`${botId}:${plugin.id}`, now() + ONCE_MS);
    for (const [id, sibling] of settle(botId, plugin, decision)) proceed(sibling, decision, id);
  }

  function settle(botId: string, plugin: PhonePlugin, decision: "no" | "once" | "always"): [string, Held][] {
    const settled: [string, Held][] = [];
    for (const item of Object.values(log.state().cards)) {
      if (
        item.botId !== botId ||
        item.status !== "open" ||
        item.card.type !== "phone-access" ||
        item.card.plugin !== plugin.id
      )
        continue;
      const { closed } = closeCard(log, item.id, {
        status: "answered",
        why: "answer",
        by: "you",
        via: "chitti",
        answer: { type: "access", decision },
      });
      if (!closed) continue;
      const sibling = held.get(item.id);
      held.delete(item.id);
      if (sibling) settled.push([item.id, sibling]);
    }
    return settled;
  }

  function answered(
    botId: string,
    item: Pick<ChatItemOf<"card">, "id" | "card">,
    answer: CardAnswer,
    requestId = item.id,
  ): boolean {
    const h = held.get(requestId);
    if (!h) {
      if (item.card.type !== "phone-access" || answer.type !== "access") return false;
      const origin = item.card.origin ?? { type: "card", cardId: item.id };
      const plugin = phonePlugin(item.card.plugin);
      if (!plugin) return false;
      if (answer.decision === "no") {
        settle(botId, plugin, "no");
        deps.tellBot(botId, "[Phone] Kausthubh said no to that on his phone. Don't try it again.", origin);
        return true;
      }
      allow(botId, plugin, answer.decision);
      deps.tellBot(
        botId,
        `[Phone] Kausthubh let you use ${plugin.name}${answer.decision === "once" ? " for the next 10 minutes" : ""}. Chitti restarted before it could do what you asked, so call the phone tool again now.`,
        origin,
      );
      return true;
    }
    held.delete(requestId);
    const what = describe(h.plugin.id, h.action, h.args);
    if (answer.type === "access" && answer.decision !== "no") {
      allow(h.botId, h.plugin, answer.decision);
      proceed(h, answer.decision, item.id);
      return true;
    }
    record(h.botId, h.plugin.id, h.action, "declined", h.origin);
    if (answer.type === "access")
      for (const [, sibling] of settle(h.botId, h.plugin, "no"))
        record(sibling.botId, sibling.plugin.id, sibling.action, "declined", sibling.origin);
    deps.tellBot(
      h.botId,
      answer.type === "dismissed"
        ? `[Phone] Kausthubh closed the card asking to ${what}. Don't do it; ask him in chat if it still matters.`
        : `[Phone] Kausthubh said no to letting you ${what}. Don't try again; tell him briefly what you'll do instead.`,
      h.origin,
    );
    return true;
  }

  function pull(deviceId: string): PhoneRequest[] {
    const out: PhoneRequest[] = [];
    for (const [id, q] of queue) {
      if (q.deviceId !== deviceId) continue;
      queue.delete(id);
      if (q.approvalId && (bindingOf(log.state().cards[q.approvalId]?.card)?.expiresAt ?? 0) <= now()) {
        refusals.set(id, EXPIRED);
      } else if (!permitted(q.held.botId, q.held.plugin, q.held.action)) {
        refusals.set(
          id,
          `Kausthubh's access or rules changed, so Chitti didn't ${describe(q.held.plugin.id, q.held.action, q.held.args)}.`,
        );
      }
      if (refusals.has(id)) waiting.get(id)?.(null);
      else out.push(q.request);
    }
    return out;
  }

  function untilTold(listeners: Map<string, () => void>, key: string, signal: AbortSignal) {
    return new Promise<void>((resolve) => {
      const timer = setTimeout(finish, deps.nextWaitMs ?? NEXT_WAIT_MS);
      function finish() {
        clearTimeout(timer);
        signal.removeEventListener("abort", finish);
        if (listeners.get(key) === finish) listeners.delete(key);
        resolve();
      }
      signal.addEventListener("abort", finish, { once: true });
      listeners.set(key, finish);
    });
  }

  async function stillWanted(requestId: string, signal: AbortSignal): Promise<boolean> {
    if (waiting.has(requestId)) await untilTold(checking, requestId, signal);
    return waiting.has(requestId);
  }

  async function next(deviceId: string, signal: AbortSignal): Promise<PhoneRequest[] | null> {
    const ready = pull(deviceId);
    if (ready.length) return ready;
    const inUse = () => log.state().leases[PHONE] !== undefined;
    if (!inUse()) return null;
    const close = log.subscribe((event) => {
      if (event.type === "lease.changed" && event.resource === PHONE && !event.holder) listening.get(deviceId)?.();
    });
    await untilTold(listening, deviceId, signal);
    close();
    if (signal.aborted) return [];
    const requests = pull(deviceId);
    return requests.length || inUse() ? requests : null;
  }

  return {
    call,
    ready,
    answered,
    pull,
    next,
    stillWanted,
    complete(result: PhoneResult): boolean {
      const finish = waiting.get(result.id);
      if (!finish) return false;
      finish(result);
      return true;
    },
    onWake(listener: () => void) {
      wakeListeners.add(listener);
      return () => wakeListeners.delete(listener);
    },
  };
}

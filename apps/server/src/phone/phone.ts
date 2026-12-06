import {
  botMayUsePhone,
  type PhonePlugin,
  phoneApp,
  phoneDevice,
  phoneFor,
  phonePlugin,
  phoneRuleFor,
} from "@chitti/core/phone.logic";
import type { Card, CardAnswer, ChatItemOf, PhoneRequest, PhoneResult, ToolUse } from "@chitti/core/protocol";
import { closeCard, postCard } from "../cards/ledger.ts";
import type { EventLog } from "../events/eventLog.ts";
import { describe, PhoneArgsError, phoneArgs, phoneText } from "./phone.logic.ts";

export const PHONE_WAIT_MS = 45_000;
export const ONCE_MS = 10 * 60_000;

export const ACCESS_ASKED =
  "Kausthubh has a card to allow this on his phone. If he allows it, Chitti does it and tells you the result in a new message; don't call it again. Keep going with anything that doesn't depend on it.";
export const PHONE_APPROVAL_ASKED =
  "His rules say to ask first, so he has an approval card. If he approves, Chitti does it and tells you the result in a new message; don't call it again. Keep going with anything that doesn't depend on it.";

type Held = { botId: string; plugin: PhonePlugin; action: string; args: Record<string, unknown>; why: string | null };

export type PhoneDeps = {
  log: EventLog;
  newId: () => string;
  tellBot: (botId: string, text: string) => void;
  grant: (botId: string, app: string) => void;
  waitMs?: number;
  now?: () => number;
};

export type Phone = ReturnType<typeof createPhone>;

export function createPhone(deps: PhoneDeps) {
  const { log, newId } = deps;
  const now = deps.now ?? Date.now;
  const waitMs = deps.waitMs ?? PHONE_WAIT_MS;
  const queue = new Map<string, { request: PhoneRequest; deviceId: string; held: Held }>();
  const waiting = new Map<string, (result: PhoneResult | null) => void>();
  const held = new Map<string, Held>();
  const once = new Map<string, number>();
  const revoked = new Set<string>();
  const wakeListeners = new Set<() => void>();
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

  const record = (botId: string, plugin: string, action: string, outcome: ToolUse["outcome"]) =>
    log.append({
      type: "tool.used",
      use: { id: newId(), botId, app: phoneApp(plugin), tool: `${plugin}.${action}`, outcome, at: now() },
    });

  function ask(h: Held, card: Card) {
    const id = newId();
    held.set(id, h);
    const actionKey = createHash("sha256")
      .update(JSON.stringify([h.plugin.id, h.action, Object.entries(h.args).sort(([a], [b]) => a.localeCompare(b))]))
      .digest("hex");
    postCard(log, h.botId, id, card, { kind: "phone", requestId: id, actionKey }, now());
  }

  function approvalCard(h: Held): Card {
    const what = describe(h.plugin.id, h.action, h.args);
    const text = typeof h.args.text === "string" ? h.args.text : null;
    return {
      type: "approval",
      action: h.plugin.actions[h.action] === "send" ? "send" : "other",
      title: `Let ${h.botId} ${what}?`,
      rows: [
        ["Phone", h.plugin.name],
        ...(h.why ? [["Why", h.why] as [string, string]] : []),
        ...(typeof h.args.to === "string" ? [["To", h.args.to] as [string, string]] : []),
      ],
      ...(text ? { preview: text } : {}),
      confirm: h.plugin.actions[h.action] === "send" ? "Send" : "Allow",
      decline: "Don't",
    };
  }

  function permitted(botId: string, plugin: PhonePlugin, action: string) {
    const state = log.state();
    const allowed =
      botMayUsePhone(state.bots[botId]?.bot.apps ?? [], plugin.id) || (once.get(`${botId}:${plugin.id}`) ?? 0) > now();
    return allowed && phoneRuleFor(state, plugin.id, plugin.actions[action]!) !== "never";
  }

  async function execute(h: Held, outcome: "allowed" | "approved", signal?: AbortSignal): Promise<string> {
    if (!permitted(h.botId, h.plugin, h.action)) {
      record(h.botId, h.plugin.id, h.action, "refused");
      return `Kausthubh's access or rules changed, so Chitti didn't ${describe(h.plugin.id, h.action, h.args)}.`;
    }
    const { inMinutes, ...rest } = h.args;
    const args = typeof inMinutes === "number" ? { ...rest, at: now() + inMinutes * 60_000 } : h.args;
    if (typeof args.at === "number" && args.at < now()) {
      record(h.botId, h.plugin.id, h.action, "refused");
      return `That time passed while it waited for his OK, so Chitti didn't ${describe(h.plugin.id, h.action, h.args)}.`;
    }
    const device = phoneFor(log.state(), h.plugin.id);
    if (!device) {
      record(h.botId, h.plugin.id, h.action, "failed");
      return `${h.plugin.name} is off on his phone now.`;
    }
    const request: PhoneRequest = {
      id: newId(),
      botId: h.botId,
      plugin: h.plugin.id,
      action: h.action,
      args,
    };
    queue.set(request.id, { request, deviceId: device.id, held: h });
    const result = await new Promise<PhoneResult | null>((resolve) => {
      const timer = setTimeout(() => finish(null), waitMs);
      const onAbort = () => finish(null);
      function finish(value: PhoneResult | null) {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        waiting.delete(request.id);
        queue.delete(request.id);
        resolve(value);
      }
      waiting.set(request.id, finish);
      signal?.addEventListener("abort", onAbort, { once: true });
      for (const listener of wakeListeners) listener();
    });
    if (revoked.delete(request.id)) {
      record(h.botId, h.plugin.id, h.action, "refused");
      return `Kausthubh's access or rules changed, so Chitti didn't ${describe(h.plugin.id, h.action, h.args)}.`;
    }
    if (!result) {
      record(h.botId, h.plugin.id, h.action, "failed");
      return h.plugin.actions[h.action] === "read"
        ? "His phone didn't answer in time. It may be off or offline. Don't retry right away; tell him if it matters."
        : `His phone didn't confirm in time, so it may or may not have done it (${describe(h.plugin.id, h.action, h.args)}). Don't retry; check first or ask him.`;
    }
    if (!result.ok) {
      record(h.botId, h.plugin.id, h.action, "failed");
      if (result.reason === "permission" || result.reason === "off")
        return `${h.plugin.name} needs his OK on the phone: ${result.error} He can fix it in Chitti on his phone under Settings, Phone.`;
      return `His phone couldn't do it: ${result.error}`;
    }
    try {
      const text = phoneText(h.plugin.id, h.action, result.data, now(), args);
      record(h.botId, h.plugin.id, h.action, outcome);
      return text;
    } catch {
      record(h.botId, h.plugin.id, h.action, "failed");
      return "His phone answered with something Chitti couldn't read. The Chitti app on his phone may need an update.";
    }
  }

  async function call(
    botId: string,
    pluginId: string,
    input: Record<string, unknown> & { action: string },
    why: string | null,
    signal: AbortSignal,
  ): Promise<string> {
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
    const rule = phoneRuleFor(state, plugin.id, group);
    if (rule === "never") {
      record(botId, plugin.id, input.action, "refused");
      return `Kausthubh's rules don't allow bots to ${describe(plugin.id, input.action, args)}. Tell him what you wanted instead.`;
    }
    if (!phoneDevice(state))
      return "Kausthubh hasn't set up the Chitti app on his phone, so phone tools don't work yet.";
    if (!phoneFor(state, plugin.id))
      return `${plugin.name} is turned off on his phone. If you need it, tell him he can turn it on in the Chitti app: Settings, then Phone.`;
    const h: Held = { botId, plugin, action: input.action, args, why };
    const allowedOnce = (once.get(`${botId}:${plugin.id}`) ?? 0) > now();
    if (!botMayUsePhone(bot.apps, plugin.id) && !allowedOnce) {
      ask(h, {
        type: "phone-access",
        plugin: plugin.id,
        action: describe(plugin.id, input.action, args),
        ...(why ? { reason: why } : {}),
      });
      return ACCESS_ASKED;
    }
    if (rule === "ask") {
      ask(h, approvalCard(h));
      return PHONE_APPROVAL_ASKED;
    }
    return execute(h, "allowed", signal);
  }

  function later(h: Held, intro: string) {
    execute(h, "approved").then(
      (text) => deps.tellBot(h.botId, `${intro} ${text}`),
      (error) => deps.tellBot(h.botId, `${intro} It failed: ${error instanceof Error ? error.message : error}`),
    );
  }

  function proceed(h: Held, decision: "once" | "always") {
    const what = describe(h.plugin.id, h.action, h.args);
    if (phoneRuleFor(log.state(), h.plugin.id, h.plugin.actions[h.action]!) === "ask") {
      ask(h, approvalCard(h));
      return;
    }
    later(
      h,
      `[Phone] Kausthubh let you use ${h.plugin.name}${decision === "once" ? " for the next 10 minutes" : ""}. You asked to ${what}:`,
    );
  }

  function allow(botId: string, plugin: PhonePlugin, decision: "once" | "always") {
    if (decision === "always") deps.grant(botId, phoneApp(plugin.id));
    else once.set(`${botId}:${plugin.id}`, now() + ONCE_MS);
    for (const sibling of settle(botId, plugin, decision)) proceed(sibling, decision);
  }

  function settle(botId: string, plugin: PhonePlugin, decision: "no" | "once" | "always"): Held[] {
    const settled: Held[] = [];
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
      if (sibling) settled.push(sibling);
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
      const plugin = item.card.type === "phone-access" ? phonePlugin(item.card.plugin) : null;
      if (!plugin || answer.type !== "access") {
        if (item.card.type !== "approval") return false;
        deps.tellBot(
          botId,
          answer.type === "approve"
            ? "[Phone] Chitti restarted before it could finish this request. It didn't do it. Ask again if it still matters."
            : "[Phone] Kausthubh declined that phone request. Don't do it.",
        );
        return true;
      }
      if (answer.decision === "no") {
        settle(botId, plugin, "no");
        deps.tellBot(botId, "[Phone] Kausthubh said no to that on his phone. Don't try it again.");
        return true;
      }
      allow(botId, plugin, answer.decision);
      deps.tellBot(
        botId,
        `[Phone] Kausthubh let you use ${plugin.name}${answer.decision === "once" ? " for the next 10 minutes" : ""}. Chitti restarted before it could do what you asked, so call the phone tool again now.`,
      );
      return true;
    }
    held.delete(requestId);
    const what = describe(h.plugin.id, h.action, h.args);
    if (answer.type === "access" && answer.decision !== "no") {
      allow(h.botId, h.plugin, answer.decision);
      proceed(h, answer.decision);
      return true;
    }
    if (answer.type === "approve") {
      later(h, `[Phone] Kausthubh approved: ${what}.`);
      return true;
    }
    record(h.botId, h.plugin.id, h.action, "declined");
    if (answer.type === "access")
      for (const sibling of settle(h.botId, h.plugin, "no"))
        record(sibling.botId, sibling.plugin.id, sibling.action, "declined");
    deps.tellBot(
      h.botId,
      answer.type === "dismissed"
        ? `[Phone] Kausthubh closed the card asking to ${what}. Don't do it; ask him in chat if it still matters.`
        : `[Phone] Kausthubh said no to letting you ${what}. Don't try again; tell him briefly what you'll do instead.`,
    );
    return true;
  }

  return {
    call,
    answered,
    pull(deviceId: string): PhoneRequest[] {
      const out: PhoneRequest[] = [];
      for (const [id, q] of queue) {
        if (q.deviceId !== deviceId) continue;
        queue.delete(id);
        if (permitted(q.held.botId, q.held.plugin, q.held.action)) out.push(q.request);
        else {
          revoked.add(id);
          waiting.get(id)?.(null);
        }
      }
      return out;
    },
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

import { createHash } from "node:crypto";

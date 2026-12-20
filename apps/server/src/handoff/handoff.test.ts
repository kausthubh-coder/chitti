import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openHandoffs } from "@chitti/core/chat.logic";
import { acceptsHandoffs, exchangeWith, inboxCommand, pendingHandoff } from "@chitti/core/handoffs.logic";
import type { Bot } from "@chitti/core/protocol";
import { Command } from "@chitti/core/protocol";
import { createCards } from "../cards/cards.ts";
import { decide } from "../commands/commands.logic.ts";
import { commandPolicy } from "../commands/managerPolicy.logic.ts";
import { openEventLog } from "../events/eventLog.ts";
import { pluginGate } from "../plugins/plugins.ts";
import { createToolGateway } from "../tools/gateway.ts";
import { handoffTools } from "./handoffTools.ts";

const bot = (id: string, apps: string[] = []): Bot => ({
  id,
  color: "blue",
  blob: 0,
  about: `${id} things`,
  task: "",
  apps,
  skills: [],
  createdAt: 0,
});

function team() {
  const log = openEventLog(join(mkdtempSync(join(tmpdir(), "chitti-handoff-")), "e.sqlite"));
  log.append({ type: "bot.created", bot: bot("jarvis", ["plugin.handoff"]) });
  log.append({ type: "bot.created", bot: bot("school") });
  let n = 0;
  const newId = () => `h${++n}`;
  const told: { botId: string; text: string }[] = [];
  let used = 0;
  const useId = () => `u${++used}`;
  const gate = pluginGate(log, createCards(log, useId), useId);
  const gateway = createToolGateway(
    "http://127.0.0.1:1",
    handoffTools({ log, gate, tell: (botId, text) => told.push({ botId, text }), toThread: async () => {}, newId }),
  );
  async function rpc(
    botId: string,
    method: string,
    params: Record<string, unknown> = {},
    role: "manager" | "worker" = "manager",
  ) {
    const { url, token } = gateway.endpoint(botId, role);
    const res = await gateway.handle(
      new Request(url, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      }),
    );
    return ((await res.json()) as { result: Record<string, unknown> }).result;
  }
  const tools = async (botId: string, role: "manager" | "worker" = "manager") =>
    ((await rpc(botId, "tools/list", {}, role)).tools as { name: string }[]).map((t) => t.name);
  const call = async (botId: string, name: string, args: Record<string, unknown>) =>
    ((await rpc(botId, "tools/call", { name, arguments: args })).content as { text: string }[])[0]!.text;
  return { log, told, tools, call };
}

test("a bot sees ask_bot only when Handoffs is on and he gave it to that bot", async () => {
  const { log, tools } = team();
  expect(await tools("jarvis")).toEqual([]);
  log.append({ type: "plugin.set", plugin: "handoff", on: true });
  expect(await tools("jarvis")).toEqual(["ask_bot"]);
  expect(await tools("school")).toEqual([]);
  log.close();
});

test("jarvis hands school a task, school answers, and jarvis gets the answer back", async () => {
  const { log, told, tools, call } = team();
  log.append({ type: "plugin.set", plugin: "handoff", on: true });

  expect(await call("jarvis", "ask_bot", {})).toBe("- school: school things");
  expect(await call("jarvis", "ask_bot", { bot: "school", task: "What's due this week?" })).toBe(
    "Sent to school. Its answer arrives later as a message starting with [school].",
  );
  expect(told).toHaveLength(1);
  expect(told[0]!.botId).toBe("school");
  expect(told[0]!.text).toStartWith("[from jarvis, handoff h1] What's due this week?");
  expect(log.state().bots.school!.items.at(-1)).toMatchObject({
    kind: "note",
    text: "jarvis asked: What's due this week?",
  });
  expect(log.state().bots.jarvis!.items.at(-1)).toMatchObject({
    kind: "note",
    text: "Asked school: What's due this week?",
  });

  expect(await tools("school")).toEqual(["reply_bot"]);
  expect(await call("school", "reply_bot", { handoff: "h1", answer: "CSC 316 project, Friday 11:59 PM." })).toBe(
    "Sent to jarvis.",
  );
  expect(told[1]).toEqual({
    botId: "jarvis",
    text: '[school] Answer to your handoff h1 ("What\'s due this week?"):\nCSC 316 project, Friday 11:59 PM.',
  });
  expect(log.state().handoffs.h1).toMatchObject({ answer: "CSC 316 project, Friday 11:59 PM." });
  expect(log.state().bots.jarvis!.items.at(-1)).toMatchObject({
    kind: "note",
    text: "school answered: CSC 316 project, Friday 11:59 PM.",
  });
  expect(await tools("school")).toEqual([]);
  log.close();
});

test("a bot can't reply to a handoff it wasn't given, or hand off to itself", async () => {
  const { log, call } = team();
  log.append({ type: "plugin.set", plugin: "handoff", on: true });
  expect(await call("jarvis", "ask_bot", { bot: "jarvis", task: "Do my thing" })).toBe("That's you. Do it yourself.");
  expect(await call("jarvis", "ask_bot", { bot: "nobody", task: "Do a thing" })).toBe(
    "There's no bot named nobody. Call ask_bot without a bot to see the team.",
  );
  await call("jarvis", "ask_bot", { bot: "school", task: "Check Moodle" });
  expect(await call("jarvis", "reply_bot", { handoff: "h1", answer: "done" })).toBe("No tool named reply_bot.");
  log.close();
});

test("a rule of never stops the handoff and records it", async () => {
  const { log, told, call } = team();
  log.append({ type: "plugin.set", plugin: "handoff", on: true });
  log.append({ type: "rule.set", app: "plugin.handoff", group: "write", action: "never" });
  expect(await call("jarvis", "ask_bot", { bot: "school", task: "Check Moodle" })).toBe(
    `Kausthubh's rules don't allow "Ask another bot". Tell him what you wanted to do instead.`,
  );
  expect(told).toEqual([]);
  expect(log.state().activity.at(-1)).toMatchObject({ botId: "jarvis", app: "plugin.handoff", outcome: "refused" });
  log.close();
});

test("a bot running on Codex while Opus is at its limit can still answer a handoff", async () => {
  const { log, tools, call } = team();
  log.append({ type: "plugin.set", plugin: "handoff", on: true });
  await call("jarvis", "ask_bot", { bot: "school", task: "What's due this week?" });
  expect(await tools("school", "worker")).toEqual(["reply_bot"]);
  expect(await tools("jarvis", "worker")).toEqual([]);
  log.close();
});

test("An informational exchange never waits for an answer and cannot be reopened by a late event", async () => {
  const { log, call, tools, told } = team();
  try {
    log.append({ type: "plugin.set", plugin: "handoff", on: true });
    expect(
      await call("jarvis", "ask_bot", { bot: "school", task: "The library closes at six.", mode: "note" }),
    ).toContain("No answer requested");
    const note = log.state().handoffs.h1!;
    expect(note.messageOnly).toBe(true);
    expect(pendingHandoff(note)).toBe(false);
    expect(log.state().bots.school?.queue?.[0]).toMatchObject({
      text: told[0]?.text,
      origin: { type: "handoff", fromBotId: "jarvis", handoffId: note.id, messageOnly: true },
    });
    expect(await tools("school")).toEqual([]);
    log.append(
      { type: "handoff.answered", handoffId: note.id, text: "late" },
      { type: "handoff.nudged", handoffId: note.id },
    );
    expect(log.state().handoffs.h1).toMatchObject({ answer: null, nudgedAt: null });
    expect(openHandoffs(log.state().bots.jarvis!, "asked")).toEqual([]);
    expect(openHandoffs(log.state().bots.school!, "helped")).toEqual([]);
  } finally {
    log.close();
  }
});

test("Inbox settings bind both bot identities and cannot be granted by an agent", async () => {
  const { log, call, told } = team();
  try {
    log.append({ type: "plugin.set", plugin: "handoff", on: true });
    const closed = Command.parse(inboxCommand(log.state(), "school", []));
    expect(commandPolicy(closed, log.state(), "jarvis")).toMatchObject({ refuse: expect.stringContaining("Only") });
    const apply = (change: Command) => log.append(...decide(log.state(), change, 1, () => "e"));
    apply(closed);
    expect(await call("jarvis", "ask_bot", {})).toContain("No other bot");
    for (const mode of ["ask", "note"])
      expect(await call("jarvis", "ask_bot", { bot: "school", task: "Check hours", mode })).toContain(
        "isn't accepting",
      );
    expect(told).toEqual([]);
    expect(() => apply(closed)).toThrow("inbox changed");
    const allow = inboxCommand(log.state(), "school", ["jarvis"]);
    apply(allow);
    expect(await call("jarvis", "ask_bot", { bot: "school", task: "Check hours" })).toContain("Sent to school");
    expect(acceptsHandoffs(log.state().bots.school!.bot, "jarvis")).toBe(true);
    const stale = inboxCommand(log.state(), "school", null);
    apply({ type: "bot.delete", botId: "jarvis" });
    expect(log.state().bots.school?.queue).toEqual([]);
    expect(log.state().handoffs.h1?.closed).toBe("removed");
    log.append({ type: "bot.created", bot: bot("jarvis", ["plugin.handoff"]) });
    expect(log.state().bots.school?.bot.handoffFrom).toEqual([]);
    expect(() => apply(stale)).toThrow("inbox changed");
    expect(() => apply(allow)).toThrow("inbox changed");
    expect(await call("jarvis", "ask_bot", { bot: "school", task: "Check hours" })).toContain("isn't accepting");
    expect(told).toHaveLength(1);
  } finally {
    log.close();
  }
});

test("A follow-up only contains context from the same answered exchange", async () => {
  const { log, call, told } = team();
  try {
    log.append(
      { type: "plugin.set", plugin: "handoff", on: true },
      { type: "bot.created", bot: bot("home", ["plugin.handoff"]) },
    );
    const first = { bot: "school", task: "Which room?" };
    await call("jarvis", "ask_bot", first);
    const next = { ...first, task: "What time?", follow_up_to: "h1" };
    expect(await call("jarvis", "ask_bot", next)).toContain("answered handoff");
    await call("school", "reply_bot", { handoff: "h1", answer: "Engineering 12" });
    log.append({ type: "handoff.answered", handoffId: "h1", text: "duplicate result" });
    expect(log.state().handoffs.h1?.answer).toBe("Engineering 12");
    expect(await call("home", "ask_bot", next)).toContain("answered handoff");
    await call("home", "ask_bot", { bot: "school", task: "A separate conversation" });
    await call("jarvis", "ask_bot", next);
    expect(told.at(-1)?.text).toContain("quoted context only");
    expect(told.at(-1)?.text).toContain("Engineering 12");
    expect(told.at(-1)?.text).not.toContain("A separate conversation");
    expect(log.state().handoffs.h3?.followUpTo).toBe("h1");
    expect(exchangeWith(log.state(), log.state().handoffs.h1!).map((h) => h.id)).toEqual(["h1", "h3"]);
    log.append(...decide(log.state(), { type: "bot.delete", botId: "school" }, 1, () => "e"));
    log.append({ type: "bot.created", bot: bot("school") });
    expect(await call("jarvis", "ask_bot", next)).toContain("answered handoff");
    await call("jarvis", "ask_bot", first);
    expect(exchangeWith(log.state(), log.state().handoffs.h4!).map((h) => h.id)).toEqual(["h4"]);
  } finally {
    log.close();
  }
});

test("New inbox restrictions do not revoke an answer the owner already requested", async () => {
  const { log, call } = team();
  try {
    log.append({ type: "plugin.set", plugin: "handoff", on: true });
    await call("jarvis", "ask_bot", { bot: "school", task: "Library hours?" });
    log.append(...decide(log.state(), inboxCommand(log.state(), "school", []), 1, () => "e"));
    expect(await call("school", "reply_bot", { handoff: "h1", answer: "Until 6" })).toBe("Sent to jarvis.");
    expect(log.state().bots.jarvis!.queue?.at(-1)?.origin).toMatchObject({
      type: "handoff",
      fromBotId: "school",
      handoffId: "h1",
    });
    expect(await call("jarvis", "ask_bot", { bot: "school", task: "Now reopen" })).toContain("isn't accepting");
  } finally {
    log.close();
  }
});

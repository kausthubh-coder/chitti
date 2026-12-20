import { expect, setSystemTime, test } from "bun:test";
import { APPS, type Command, type ScreenApproval } from "@chitti/core/protocol";
import { createCards } from "../cards/cards.ts";
import { decide } from "../commands/commands.logic.ts";
import { openEventLog } from "../events/eventLog.ts";
import { createLeases } from "../leases/leases.ts";
import type { ChittiChrome } from "../logins/chittiChrome.ts";
import { createToolGateway } from "../tools/gateway.ts";
import {
  hasPendingTabApproval,
  reviewTab,
  screenActionStatus,
  screenApprovalTool,
  screenRecovery,
} from "./screenApproval.ts";

const origin = "https://moodle.example.test";
const changed = "The details changed after approval.";

function fixture() {
  const log = openEventLog(":memory:");
  const leases = createLeases(log);
  const cards = createCards(log, () => crypto.randomUUID());
  const sent: string[] = [];
  const pressed: [string, string][] = [];
  let url = `${origin}/quiz`;
  let pageResult = "clicked";
  const chrome = {
    pages: async () => [{ id: "quiz", url }],
    async connect() {
      return {
        async send(method: string) {
          if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "main" } } };
          if (method === "Page.createIsolatedWorld") return { executionContextId: 1 };
          if (method !== "Runtime.evaluate") throw new Error(method);
          expect(log.state().leases["browser:school"]?.holder).toBe("school");
          sent.push(url);
          return { result: { value: pageResult } };
        },
        close() {},
      };
    },
  } as unknown as ChittiChrome;
  const gateway = createToolGateway("http://localhost", [
    ...cards.tools,
    screenApprovalTool(
      log,
      leases,
      async () => chrome,
      async (bundleId, control) => {
        expect(log.state().leases[APPS]?.holder).toBe("school");
        pressed.push([bundleId, control]);
        return "clicked";
      },
    ),
  ]);
  const command = (command: Command) =>
    log.commit(crypto.randomUUID(), (state) => decide(state, command, Date.now(), () => crypto.randomUUID()));
  for (const id of ["school", "infra"]) command({ type: "bot.create", id, about: "", apps: [] });
  async function call(bot: string, name: string, args: object) {
    const { url, token } = gateway.endpoint(bot, "worker");
    const response = await gateway.handle(
      new Request(url, {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
      }),
    );
    return (await response.json()).result;
  }
  async function ask(screenAction: ScreenApproval = { kind: "tab", origin, control: "Submit all and finish" }) {
    const result = await call("school", "request_approval", {
      action: "submit",
      title: "Submit the quiz?",
      details: [],
      preview: "Answer A",
      confirm: "Submit",
      screen_action: screenAction,
    });
    expect(result).toMatchObject({ isError: false });
    return Object.values(log.state().cards).at(-1)!;
  }
  return {
    log,
    command,
    ask,
    sent,
    pressed,
    navigate(next: string) {
      url = next;
    },
    pageSays(next: string) {
      pageResult = next;
    },
    approve: (id: string) => command({ type: "card.answer", botId: "school", itemId: id, answer: { type: "approve" } }),
    act: (id: string, bot = "school") => call(bot, "perform_screen_approval", { approval_id: id }),
  };
}

const error = (text: string) => ({ isError: true, content: [{ type: "text", text }] });

test("the bot can submit once on the approved origin without handing the screen to the user", async () => {
  const f = fixture();
  try {
    const item = await f.ask();
    expect(item.card).toMatchObject({
      type: "approval",
      rows: [
        ["Origin", origin],
        ["Control", "Submit all and finish"],
      ],
    });
    expect(await f.act(item.id)).toEqual(error("This action needs your approval."));
    expect(f.approve(item.id).ok).toBe(true);
    expect(f.log.state().bots.school?.queue?.[0]?.text).toContain(
      `perform_screen_approval with approval_id ${item.id}`,
    );
    expect(Object.values(f.log.state().cards).filter(({ card }) => card.type === "blocked")).toEqual([]);
    expect(await f.act(item.id, "infra")).toEqual(error(changed));
    f.navigate("https://payments.example.test/quiz");
    expect(await f.act(item.id)).toEqual(error(changed));
    expect(f.sent).toEqual([]);
    f.navigate(`${origin}/quiz`);
    const results = await Promise.all([f.act(item.id), f.act(item.id)]);
    expect(results).toContainEqual({
      isError: false,
      content: [
        { type: "text", text: 'Clicked "Submit all and finish" on the approved screen. Check the result there.' },
      ],
    });
    expect(results).toContainEqual(error("This approval was already used. Ask again for another action."));
    expect(f.sent).toEqual([`${origin}/quiz`]);
  } finally {
    f.log.close();
  }
});

test("a human screen lease and an expired approval both stop the bot from submitting", async () => {
  const f = fixture();
  try {
    const item = await f.ask();
    expect(f.approve(item.id).ok).toBe(true);
    expect(f.command({ type: "screen.take", botId: "school", screen: "tab", itemId: null }).ok).toBe(true);
    expect(await f.act(item.id)).toEqual(error("Kausthubh has the screen."));
    expect(f.command({ type: "screen.give", botId: "school", heldMs: 1, cancel: false }).ok).toBe(true);
    setSystemTime(Date.now() + 25 * 60 * 60_000);
    expect(await f.act(item.id)).toEqual(error("This approval expired. Ask again."));
    expect(f.sent).toEqual([]);
  } finally {
    setSystemTime();
    f.log.close();
  }
});

test("a native action runs once under the bot's desktop lease", async () => {
  const f = fixture();
  try {
    const item = await f.ask({ kind: "desktop", bundleId: "com.example.Mail", control: "Send" });
    expect(item.card).toMatchObject({
      rows: [
        ["App", "com.example.Mail"],
        ["Control", "Send"],
      ],
    });
    expect(f.approve(item.id).ok).toBe(true);
    expect(await f.act(item.id)).toMatchObject({ isError: false });
    expect(await f.act(item.id)).toEqual(error("This approval was already used. Ask again for another action."));
    expect(f.pressed).toEqual([["com.example.Mail", "Send"]]);
    expect(f.sent).toEqual([]);
  } finally {
    f.log.close();
  }
});

test("a page that turns unreadable between review and click uses up the approval as changed, not as a maybe-click", async () => {
  for (const reason of ["frame", "canvas", "secret", "file", "destination", "hidden", "insecure"]) {
    const f = fixture();
    try {
      const item = await f.ask();
      expect(f.approve(item.id).ok).toBe(true);
      f.pageSays(reason);
      expect(await f.act(item.id)).toEqual(error(changed));
      expect(await f.act(item.id)).toEqual(error(changed));
      expect(f.sent).toEqual([`${origin}/quiz`]);
    } finally {
      f.log.close();
    }
  }
});

test("two matching controls at click time use up the approval as a control problem", async () => {
  const f = fixture();
  try {
    const item = await f.ask();
    expect(f.approve(item.id).ok).toBe(true);
    f.pageSays("ambiguous");
    const control = error("The approved control is missing or ambiguous. Check the screen before trying again.");
    expect(await f.act(item.id)).toEqual(control);
    expect(await f.act(item.id)).toEqual(control);
  } finally {
    f.log.close();
  }
});

test("ScreenUsesReviewedTab: a new tab at the same URL cannot inherit a Save approval", async () => {
  const log = openEventLog(":memory:");
  const leases = createLeases(log);
  const botId = "jobs";
  const command = (cmd: Command) =>
    log.commit(crypto.randomUUID(), (state) => decide(state, cmd, Date.now(), () => crypto.randomUUID()));
  const target = { id: "original", url: origin };
  const replacement = { ...target, id: "replacement" };
  const blank = { ...target, id: "startup", url: "about:blank" };
  let pages = [blank, target];
  const inspected: string[] = [];
  const chrome = {
    pages: async () => pages,
    activePage: async (list: typeof pages) => list[0],
    connect: async (tab: typeof target) => ({
      async send(method: string) {
        if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "main", loaderId: "doc" } } };
        if (method === "Page.createIsolatedWorld") return { executionContextId: 1 };
        if (method !== "Runtime.evaluate") throw new Error(method);
        inspected.push(tab.id);
        return { result: { value: inspected.length === 1 ? "a".repeat(64) : "clicked" } };
      },
      close() {},
    }),
  } as unknown as ChittiChrome;
  const ctx = { botId, signal: new AbortController().signal };
  try {
    command({ type: "bot.create", id: botId, about: "", apps: [] });
    const cards = createCards(log, () => crypto.randomUUID(), undefined, {
      leaving: async () => null,
      review: (...args) => reviewTab(leases, async () => chrome, ...args),
    });
    const ask = cards.tools.find((t) => t.name === "request_approval")!;
    const input = ask.input.parse({
      action: "submit",
      title: "Save profile?",
      confirm: "Save",
      details: [{ label: "Skill", value: "TypeScript" }],
      screen_action: { kind: "tab", origin, control: "Save" },
    });
    pages = [target, replacement];
    await expect(ask.run(input, ctx)).rejects.toThrow("Multiple windows");
    pages = [blank, target];
    await ask.run(input, ctx);
    const id = Object.keys(log.state().cards).at(-1)!;
    command({ type: "card.answer", botId, itemId: id, answer: { type: "approve" } });
    const tool = screenApprovalTool(log, leases, async () => chrome);
    const act = () => tool.run({ approval_id: id }, ctx);
    pages = [replacement, blank];
    await expect(act()).rejects.toThrow(changed);
    expect(log.approvalRun(id)).toBeNull();
    expect(inspected).toEqual(["original"]);
    pages = [replacement, blank, target];
    expect(await act()).toContain('Clicked "Save"');
    await expect(act()).rejects.toThrow("already used");
    expect(inspected).toEqual(["original", "original"]);
  } finally {
    log.close();
  }
});

test("an interrupted worker can read a dispatch receipt without a second click or another bot's approval", async () => {
  const f = fixture();
  try {
    const item = await f.ask();
    const tool = screenActionStatus(f.log);
    const read = (botId = "school") =>
      tool.run({ approval_id: item.id }, { botId, signal: new AbortController().signal });
    expect(await read()).toContain("Waiting");
    expect(f.approve(item.id).ok).toBe(true);
    expect(await read()).toContain("no dispatch recorded");
    f.pageSays("validation");
    const answer = await f.act(item.id);
    expect(answer.content[0].text).toContain("validation problem");
    expect(await read()).toBe(answer.content[0].text);
    await expect(read("infra")).rejects.toThrow(changed);
    expect(await f.act(item.id)).toEqual(error("This approval was already used. Ask again for another action."));
    expect(f.sent).toHaveLength(1);
    const lost = await f.ask();
    f.approve(lost.id);
    expect(f.log.startApproval(lost.id)).toBe(true);
    expect(screenRecovery(f.log, "school")).toContain(`${lost.id} (dispatch outcome unknown)`);
    expect(screenRecovery(f.log, "school")).toContain(`${item.id} (clicked, effect unverified)`);
    expect(screenRecovery(f.log, "infra")).toBe("");
    expect(
      await tool.run({ approval_id: lost.id }, { botId: "school", signal: new AbortController().signal }),
    ).toContain("may have happened");
    expect(f.sent).toHaveLength(1);
  } finally {
    f.log.close();
  }
});

test("WaitingKeepsTab and CleanupReleasesTab: only a current review holds its own bot's Chrome", async () => {
  const f = fixture();
  try {
    await f.ask();
    const pending = (botId = "school", now = Date.now()) => hasPendingTabApproval(f.log, botId, now);
    expect(pending()).toBe(false);
    const cards = createCards(f.log, () => crypto.randomUUID(), undefined, {
      leaving: async () => null,
      review: async () => ({ review: "a".repeat(64), requestDigest: "b".repeat(64) }),
    });
    const request = cards.tools.find((tool) => tool.name === "request_approval")!;
    const ask = async () => {
      await request.run(
        request.input.parse({
          action: "submit",
          title: "Save?",
          confirm: "Save",
          details: [],
          screen_action: { kind: "tab", origin, control: "Save" },
        }),
        { botId: "school", signal: new AbortController().signal },
      );
      return Object.values(f.log.state().cards).at(-1)!;
    };
    const card = await ask();
    if (card.card.type !== "approval" || !card.card.execution) throw new Error("Expected a reviewed approval");
    expect(pending()).toBe(true);
    expect(pending("infra")).toBe(false);
    expect(pending("school", card.card.execution.expiresAt)).toBe(false);
    f.command({ type: "card.answer", botId: "school", itemId: card.id, answer: { type: "decline" } });
    expect(pending()).toBe(false);
    expect((await ask()).id).toBe(card.id);
    expect(pending()).toBe(false);
    f.command({ type: "chat.send", botId: "school", text: "Show me that Save action again." });
    const second = await ask();
    expect(second.id).not.toBe(card.id);
    f.approve(second.id);
    expect(pending()).toBe(true);
    const perform = screenApprovalTool(f.log, createLeases(f.log), async () => null);
    await expect(
      perform.run({ approval_id: second.id }, { botId: "school", signal: new AbortController().signal }),
    ).rejects.toThrow("reviewed browser closed");
    expect(f.log.approvalRun(second.id)).toBeNull();
  } finally {
    f.log.close();
  }
});

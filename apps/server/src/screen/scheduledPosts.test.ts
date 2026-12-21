import { expect, test } from "bun:test";
import type { Command } from "@chitti/core/protocol";
import { createCards } from "../cards/cards.ts";
import { actionDigest } from "../cards/execution.ts";
import { decide } from "../commands/commands.logic.ts";
import { openEventLog } from "../events/eventLog.ts";
import { createLeases } from "../leases/leases.ts";
import type { ChittiChrome } from "../logins/chittiChrome.ts";
import { createToolGateway } from "../tools/gateway.ts";
import type { BrowserAttachments } from "./browserAttachments.ts";
import { reviewTab, screenApprovalTool, startOf } from "./screenApproval.ts";

const origin = "https://www.linkedin.com";
const botId = "jobs";
const files: string[] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
const when: string[] = ["Tue, Dec 22, 11:00 AM", "Wed, Dec 23, 11:00 AM", "Thu, Dec 24, 9:30 AM"];

function fixture() {
  const log = openEventLog(":memory:");
  const leases = createLeases(log);
  const tabs = ["one", "two", "three"].map((id, index) => ({
    id,
    url: `${origin}/feed/`,
    text: `Post ${index + 1} text from the page`,
    hash: String(index + 1).repeat(64),
    clicks: 0,
  }));
  const chrome = {
    pages: async () => tabs.map(({ id, url }) => ({ id, url })),
    activePage: async () => null,
    async connect(target: { id: string }) {
      const tab = tabs.find((candidate) => candidate.id === target.id)!;
      return {
        async send(method: string, params: { expression?: string }) {
          if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "main", loaderId: "load" } } };
          if (method === "Page.createIsolatedWorld") return { executionContextId: 1 };
          if (method === "Page.bringToFront") return {};
          if (method !== "Runtime.evaluate") throw new Error(method);
          if (params.expression === "globalThis.chittiObservation") return { result: { value: "closed" } };
          const approved = params.expression?.match(/"review":"([0-9a-f]{64})"/)?.[1];
          if (!approved)
            return { result: { value: { review: tab.hash, contactEmails: [], post: { text: tab.text, links: [] } } } };
          if (approved !== tab.hash) return { result: { value: "changed" } };
          tab.clicks++;
          return { result: { value: "observing" } };
        },
        close() {},
      };
    },
  } as unknown as ChittiChrome;
  const attachments = {
    async read(_bot: string, id: string) {
      const index = files.indexOf(id);
      return {
        bytes: Buffer.from(`image ${index}`),
        info: {
          name: `post${index + 1}.png`,
          size: 7,
          mime: "image/png",
          digest: String.fromCharCode(97 + index).repeat(64),
          source: "jobs workspace",
        },
      };
    },
  } as unknown as BrowserAttachments;
  const cards = createCards(log, () => crypto.randomUUID(), undefined, {
    leaving: async () => null,
    review: (bot, action, signal, shown, skills, trusted, posts) =>
      reviewTab(leases, async () => chrome, bot, action, signal, shown, skills, trusted, posts, attachments),
  });
  const gateway = createToolGateway("http://localhost", [
    ...cards.tools,
    screenApprovalTool(log, leases, async () => chrome, undefined, attachments),
  ]);
  const command = (command: Command) =>
    log.commit(crypto.randomUUID(), (state) => decide(state, command, Date.now(), () => crypto.randomUUID()));
  command({ type: "bot.create", id: botId, about: "", apps: [] });
  async function call(name: string, args: object) {
    const { url, token } = gateway.endpoint(botId, "worker");
    const response = await gateway.handle(
      new Request(url, {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
      }),
    );
    const { result } = await response.json();
    return { error: result.isError as boolean, text: result.content[0].text as string };
  }
  const ask = () =>
    call("request_approval", {
      action: "send",
      title: "Schedule post 1 with these words the model wrote?",
      confirm: "Schedule",
      details: [],
      screen_action: { kind: "tab", origin, control: "Schedule" },
      scheduled_posts: tabs.map((tab, index) => ({ tab_id: tab.id, file_id: files[index], when: when[index] })),
    });
  return {
    log,
    tabs,
    ask,
    card: () => Object.values(log.state().cards).at(-1)!,
    approve: (id: string) => command({ type: "card.answer", botId, itemId: id, answer: { type: "approve" } }),
    act: (id: string) => call("perform_screen_approval", { approval_id: id }),
  };
}

test("the batch card shows what Chitti read in each tab and binds to each tab's review", async () => {
  const f = fixture();
  expect((await f.ask()).text).toStartWith("Approval requested.");
  const { card } = f.card();
  if (card.type !== "approval") throw new Error(card.type);
  expect(card.title).toBe("Schedule these 3 posts?");
  expect(card.confirm).toBe("Schedule 3 posts");
  expect(card.rows).toEqual([
    ["Post 1", when[0]!],
    ["Text 1", "Post 1 text from the page"],
    ["Image 1", `post1.png · SHA-256 ${"a".repeat(16)}`],
    ["Post 2", when[1]!],
    ["Text 2", "Post 2 text from the page"],
    ["Image 2", `post2.png · SHA-256 ${"b".repeat(16)}`],
    ["Post 3", when[2]!],
    ["Text 3", "Post 3 text from the page"],
    ["Image 3", `post3.png · SHA-256 ${"c".repeat(16)}`],
    ["Origin", origin],
    ["Control", "Schedule"],
  ]);
  const staged = f.tabs.map((tab, index) => ({
    tabId: tab.id,
    file: files[index]!,
    when: when[index]!,
    review: tab.hash,
  }));
  expect(card.stagedPosts).toEqual(staged);
  expect(card.execution?.review).toBe(actionDigest(staged));
  expect(f.tabs.map((tab) => tab.clicks)).toEqual([0, 0, 0]);
});

test("one approval clicks Schedule once on every unchanged tab and stops the tab that changed", async () => {
  const f = fixture();
  await f.ask();
  const { id } = f.card();
  expect((await f.act(id)).text).toBe("This action needs your approval.");
  f.approve(id);
  f.tabs[1]!.hash = "f".repeat(64);
  const receipt = await f.act(id);
  expect(receipt.error).toBe(false);
  expect(receipt.text).toStartWith(
    "Clicked Schedule on 2 of 3 posts in card order: post 1 (dialog closed), post 3 (dialog closed). Stopped post 2:",
  );
  expect(f.tabs.map((tab) => tab.clicks)).toEqual([1, 0, 1]);
  expect((await f.act(id)).text).toMatch(/already used/);
  expect(f.tabs.map((tab) => tab.clicks)).toEqual([1, 0, 1]);
});

test("no tab is clicked when every staged post changed after his review", async () => {
  const f = fixture();
  await f.ask();
  const { id } = f.card();
  f.approve(id);
  for (const tab of f.tabs) tab.hash = "e".repeat(64);
  const result = await f.act(id);
  expect(result.error).toBe(true);
  expect(result.text).toMatch(/changed/);
  expect(f.tabs.map((tab) => tab.clicks)).toEqual([0, 0, 0]);
});

test("a batch card never lets the model's own rows or a second use of a tab through", async () => {
  const f = fixture();
  const withRows = await f.ask().then(() => f.card());
  expect(JSON.stringify(withRows.card)).not.toContain("the model wrote");
  const twice = await (async () => {
    const tab = f.tabs[0]!;
    f.tabs[1]!.id = tab.id;
    return f.ask();
  })();
  expect(twice.error).toBe(true);
  expect(twice.text).toMatch(/its own tab/);
});

test("the start of a post keeps whole characters and marks a cut", () => {
  expect(startOf("Short  post\nwith a line")).toBe("Short post with a line");
  expect(startOf(`${"a".repeat(139)}👋 and more`)).toBe(`${"a".repeat(139)}👋…`);
});

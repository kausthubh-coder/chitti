import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCards } from "../cards/cards.ts";
import { openEventLog } from "../events/eventLog.ts";
import type { Executor } from "./executor.ts";
import { gatewayTools } from "./gatewayTools.ts";

function setup() {
  const log = openEventLog(join(mkdtempSync(join(tmpdir(), "chitti-gw-")), "e.sqlite"));
  log.append({
    type: "bot.created",
    bot: { id: "inbox", color: "orange", blob: 2, about: "", task: "", apps: ["gmail"], prefers: null, createdAt: 0 },
  });
  const calls: string[] = [];
  const executor: Executor = {
    consoleUrl: null,
    integrations: async () => [{ slug: "gmail", name: "Gmail", description: "", kind: "openapi" }],
    connections: async () => [],
    tools: async () => [],
    call: async (address) => {
      calls.push(address);
      return { status: "completed", text: `ran ${address}`, isError: false, executionId: null };
    },
    resume: async () => ({ status: "completed", text: "", isError: false, executionId: null }),
  };
  let n = 0;
  const cards = createCards(log, () => `card-${++n}`);
  const [, use] = gatewayTools(log, cards, executor, () => `use-${++n}`);
  const run = (tool: string, signal = new AbortController().signal) =>
    use!.run({ tool, arguments: {}, why: "Send the reply" }, { botId: "inbox", signal });
  return { log, calls, cards, run };
}

test("reads run, deletes never do, and other accounts are off limits", async () => {
  const { log, calls, run } = setup();
  expect(await run("gmail.users.messages.list")).toBe("ran gmail.users.messages.list");
  expect(await run("gmail.users.messages.trash")).toContain('don\'t allow "Delete" on gmail');
  expect(await run("github.repos.list")).toContain("You can't use github");
  expect(calls).toEqual(["gmail.users.messages.list"]);
  expect(log.state().activity.map((a) => `${a.tool}:${a.outcome}`)).toEqual([
    "gmail.users.messages.list:allowed",
    "gmail.users.messages.trash:refused",
    "github.repos.list:refused",
  ]);
});

test("sending waits for his approval card and only runs if he approves", async () => {
  const { log, calls, cards, run } = setup();
  const pending = run("gmail.users.messages.send");
  await Bun.sleep(5);
  const card = log.state().bots.inbox!.items.find((i) => i.kind === "card")!;
  expect(card).toMatchObject({ card: { type: "approval", action: "send", title: "Send the reply", confirm: "Allow" } });
  cards.deliver(card.id, { type: "approve" });
  expect(await pending).toBe("ran gmail.users.messages.send");

  const declined = run("gmail.users.messages.send");
  await Bun.sleep(5);
  const second = log
    .state()
    .bots.inbox!.items.filter((i) => i.kind === "card")
    .at(-1)!;
  cards.deliver(second.id, { type: "decline" });
  expect(await declined).toBe("Kausthubh said no. Don't do it.");
  expect(calls).toEqual(["gmail.users.messages.send"]);
});

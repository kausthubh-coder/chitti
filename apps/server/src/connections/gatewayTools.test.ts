import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCards } from "../cards/cards.ts";
import { openEventLog } from "../events/eventLog.ts";
import type { Executor } from "./executor.ts";
import { gatewayTools } from "./gatewayTools.ts";

const P = "tools.gmail.org.personal.gmail.users";
const S = "tools.gmail.org.school.gmail.users";

function setup(apps = ["gmail"]) {
  const log = openEventLog(join(mkdtempSync(join(tmpdir(), "chitti-gw-")), "e.sqlite"));
  log.append({
    type: "bot.created",
    bot: { id: "inbox", color: "orange", blob: 2, about: "", task: "", apps, skills: [], createdAt: 0 },
  });
  const calls: string[] = [];
  const executor: Executor = {
    consoleUrl: null,
    integrations: async () => [{ slug: "gmail", name: "Gmail", description: "", kind: "openapi" }],
    connections: async () => [
      {
        owner: "org",
        name: "personal",
        integration: "gmail",
        identityLabel: "kausthubh2007@gmail.com",
        lastHealth: null,
      },
      { owner: "org", name: "school", integration: "gmail", identityLabel: "kvnandim@ncsu.edu", lastHealth: null },
    ],
    tools: async () =>
      [`${P}.messages.list`, `${S}.messages.list`, `${S}.messages.send`].map((address) => ({
        address,
        integration: "gmail",
        name: address.split(".").at(-1)!,
        description: null,
      })),
    call: async (path) => {
      calls.push(path);
      return { status: "completed", text: `ran ${path}`, isError: false, executionId: null };
    },
    probe: async () => null,
    addServer: async () => {},
    addAccount: async () => ({ error: "not in tests" }),
    addToken: async () => ({ error: "not in tests" }),
    completeAccount: async () => ({ error: "not in tests" }),
    resume: async () => ({ status: "completed", text: "", isError: false, executionId: null }),
  };
  let n = 0;
  const cards = createCards(log, () => `card-${++n}`);
  const [list, use] = gatewayTools(log, cards, executor, () => `use-${++n}`);
  const listFor = (app?: string) => list!.run({ app }, { botId: "inbox", signal: new AbortController().signal });
  const run = (tool: string, signal = new AbortController().signal) =>
    use!.run({ tool, arguments: {}, why: "Send the reply" }, { botId: "inbox", signal });
  return { log, calls, cards, run, listFor };
}

test("reads run, deletes never do, and other apps are off limits", async () => {
  const { log, calls, run } = setup();
  expect(await run(`${P}.messages.list`)).toBe("ran gmail.org.personal.gmail.users.messages.list");
  expect(await run(`${P}.messages.trash`)).toContain('don\'t allow "Delete" on gmail');
  expect(await run("tools.github.org.personal.github.repos.list")).toContain("You can't use github/personal");
  expect(await run("gmail.users.messages.list")).toContain("isn't a tool address");
  expect(calls).toEqual(["gmail.org.personal.gmail.users.messages.list"]);
  expect(log.state().activity.map((a) => `${a.tool}:${a.outcome}`)).toEqual([
    `${P}.messages.list:allowed`,
    `${P}.messages.trash:refused`,
    "tools.github.org.personal.github.repos.list:refused",
  ]);
});

test("a bot given one account can't use the app's other accounts", async () => {
  const { calls, run, listFor } = setup(["gmail/school"]);
  expect(await run(`${S}.messages.list`)).toBe("ran gmail.org.school.gmail.users.messages.list");
  expect(await run(`${P}.messages.list`)).toContain("You can't use gmail/personal");
  expect(calls).toEqual(["gmail.org.school.gmail.users.messages.list"]);
  expect(await listFor()).toBe(
    [
      "- gmail/personal: Gmail, kausthubh2007@gmail.com (not allowed for you; ask Kausthubh to give you access)",
      "- gmail/school: Gmail, kvnandim@ncsu.edu",
    ].join("\n"),
  );
  expect(await listFor("gmail")).toBe(
    [`- ${S}.messages.list: `, `- ${S}.messages.send (asks Kausthubh first): `].join("\n"),
  );
});

test("sending waits for his approval card and only runs if he approves", async () => {
  const { log, calls, cards, run } = setup();
  const pending = run(`${S}.messages.send`);
  await Bun.sleep(5);
  const card = log.state().bots.inbox!.items.find((i) => i.kind === "card")!;
  expect(card).toMatchObject({ card: { type: "approval", action: "send", title: "Send the reply", confirm: "Allow" } });
  cards.deliver(card.id, { type: "approve" });
  expect(await pending).toBe("ran gmail.org.school.gmail.users.messages.send");

  const declined = run(`${S}.messages.send`);
  await Bun.sleep(5);
  const second = log
    .state()
    .bots.inbox!.items.filter((i) => i.kind === "card")
    .at(-1)!;
  cards.deliver(second.id, { type: "decline" });
  expect(await declined).toBe("Kausthubh said no. Don't do it.");
  expect(calls).toEqual(["gmail.org.school.gmail.users.messages.send"]);
});

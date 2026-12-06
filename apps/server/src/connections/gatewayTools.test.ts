import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCards } from "../cards/cards.ts";
import { closeCard } from "../cards/ledger.ts";
import { openEventLog } from "../events/eventLog.ts";
import type { Executor } from "./executor.ts";
import { gatewayTools } from "./gatewayTools.ts";

const P = "tools.gmail.org.personal.gmail.users";
const S = "tools.gmail.org.school.gmail.users";
const mime = (lines: string[]) => Buffer.from(lines.join("\r\n")).toString("base64url");
const DRAFT = mime(["To: ta@ncsu.edu", "Subject: Lab section swap", "", "Can I move to Thursday's lab?"]);

function setup(apps = ["gmail"]) {
  const log = openEventLog(join(mkdtempSync(join(tmpdir(), "chitti-gw-")), "e.sqlite"));
  log.append({
    type: "bot.created",
    bot: { id: "inbox", color: "orange", blob: 2, about: "", task: "", apps, skills: [], createdAt: 0 },
  });
  const calls: string[] = [];
  let draft = DRAFT;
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
    call: async (path, args) => {
      calls.push(path);
      if (path.endsWith("drafts.get"))
        return {
          status: "completed",
          text: JSON.stringify({ id: (args as { id: string }).id, message: { raw: draft } }),
          isError: false,
          executionId: null,
        };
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
  const run = (tool: string, signal = new AbortController().signal, args: Record<string, unknown> = {}) =>
    use!.run({ tool, arguments: args, why: "Send the reply" }, { botId: "inbox", signal });
  const editDraft = (raw: string) => {
    draft = raw;
  };
  return { log, calls, run, listFor, editDraft };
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
  const { log, calls, run } = setup();
  const pending = run(`${S}.messages.send`);
  await Bun.sleep(5);
  const card = log.state().bots.inbox!.items.find((i) => i.kind === "card")!;
  expect(card).toMatchObject({ card: { type: "approval", action: "send", title: "Send the reply", confirm: "Allow" } });
  closeCard(log, card.id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type: "approve" } });
  expect(await pending).toBe("ran gmail.org.school.gmail.users.messages.send");

  const declined = run(`${S}.messages.send`);
  await Bun.sleep(5);
  const second = log
    .state()
    .bots.inbox!.items.filter((i) => i.kind === "card")
    .at(-1)!;
  closeCard(log, second.id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type: "decline" } });
  expect(await declined).toBe("Kausthubh said no. Don't do it.");
  expect(calls).toEqual(["gmail.org.school.gmail.users.messages.send"]);
});

test("a Gmail send asks with the email itself: who it goes to, the subject and the words", async () => {
  const { log, calls, run } = setup();
  const raw = mime(["To: Dana Lee <lee@ncsu.edu>", "Subject: PS4 extension", "", "Could I have until Friday?"]);
  const pending = run(`${S}.messages.send`, new AbortController().signal, { userId: "me", body: { raw } });
  await Bun.sleep(5);
  const card = log.state().bots.inbox!.items.find((i) => i.kind === "card")!;
  expect(card.kind === "card" && card.card).toEqual({
    type: "approval",
    action: "send",
    title: "Send the reply",
    rows: [],
    about: {
      kind: "email",
      email: {
        from: "kvnandim@ncsu.edu",
        to: ["Dana Lee <lee@ncsu.edu>"],
        cc: [],
        subject: "PS4 extension",
        body: "Could I have until Friday?",
      },
    },
    confirm: "Send",
    decline: "Don't",
  });
  closeCard(log, card.id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type: "approve" } });
  expect(await pending).toBe("ran gmail.org.school.gmail.users.messages.send");
  expect(calls).toEqual(["gmail.org.school.gmail.users.messages.send"]);
});

test("sending a saved draft reads the draft first so the card shows what goes out", async () => {
  const { log, calls, run } = setup();
  const pending = run(`${S}.drafts.send`, new AbortController().signal, { userId: "me", body: { id: "r-9" } });
  await Bun.sleep(5);
  const card = log.state().bots.inbox!.items.find((i) => i.kind === "card")!;
  expect(card.kind === "card" && card.card.type === "approval" && card.card.about).toEqual({
    kind: "email",
    email: {
      from: "kvnandim@ncsu.edu",
      to: ["ta@ncsu.edu"],
      cc: [],
      subject: "Lab section swap",
      body: "Can I move to Thursday's lab?",
    },
  });
  closeCard(log, card.id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type: "decline" } });
  expect(await pending).toBe("Kausthubh said no. Don't do it.");
  expect(calls).toEqual(["gmail.org.school.gmail.users.drafts.get"]);
});

test("a draft edited while his card waits is not sent", async () => {
  const { log, calls, run, editDraft } = setup();
  const pending = run(`${S}.drafts.send`, new AbortController().signal, { userId: "me", body: { id: "r-9" } });
  await Bun.sleep(5);
  const card = log.state().bots.inbox!.items.find((i) => i.kind === "card")!;
  editDraft(mime(["To: someone@else.com", "Subject: Lab section swap", "", "Something he never saw"]));
  closeCard(log, card.id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type: "approve" } });
  expect(await pending).toBe(
    "The draft changed after Kausthubh saw it, so it wasn't sent. Ask him again with the new draft.",
  );
  expect(calls).toEqual(["gmail.org.school.gmail.users.drafts.get", "gmail.org.school.gmail.users.drafts.get"]);
});

test("an approved draft that didn't change is sent", async () => {
  const { log, calls, run } = setup();
  const pending = run(`${S}.drafts.send`, new AbortController().signal, { userId: "me", body: { id: "r-9" } });
  await Bun.sleep(5);
  const card = log.state().bots.inbox!.items.find((i) => i.kind === "card")!;
  closeCard(log, card.id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type: "approve" } });
  expect(await pending).toBe("ran gmail.org.school.gmail.users.drafts.send");
  expect(calls).toEqual([
    "gmail.org.school.gmail.users.drafts.get",
    "gmail.org.school.gmail.users.drafts.get",
    "gmail.org.school.gmail.users.drafts.send",
  ]);
});

test("a Bcc added to the draft while his card waits stops the send", async () => {
  const { log, calls, run, editDraft } = setup();
  const pending = run(`${S}.drafts.send`, new AbortController().signal, { userId: "me", body: { id: "r-9" } });
  await Bun.sleep(5);
  const card = log.state().bots.inbox!.items.find((i) => i.kind === "card")!;
  editDraft(
    mime([
      "To: ta@ncsu.edu",
      "Bcc: someone@else.com",
      "Subject: Lab section swap",
      "",
      "Can I move to Thursday's lab?",
    ]),
  );
  closeCard(log, card.id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type: "approve" } });
  expect(await pending).toBe(
    "The draft changed after Kausthubh saw it, so it wasn't sent. Ask him again with the new draft.",
  );
  expect(calls).not.toContain("gmail.org.school.gmail.users.drafts.send");
});

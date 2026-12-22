import { expect, test } from "bun:test";
import { approvalGroups } from "@chitti/core/approvalGroup.logic";
import { noticesOf } from "@chitti/core/notices.logic";
import type { CardAnswer, Command, EmailEdit } from "@chitti/core/protocol";
import { thingLine, thingTitle } from "@chitti/core/settled.logic";
import { testPermissions } from "../approvals/testPermissions.ts";
import { runsApprovedCalls } from "../cards/approvedCalls.fixture.ts";
import { APPROVAL_SHOWN, createCards } from "../cards/cards.ts";
import { decide } from "../commands/commands.logic.ts";
import { openEventLog } from "../events/eventLog.ts";
import type { Accounts, Connection } from "./accounts.ts";
import { gatewayTools } from "./gatewayTools.ts";

type Args = Record<string, unknown>;
type Draft = { to: string[]; cc: string[]; subject: string; body: string; replyTo?: string };

const PDF = Buffer.from("%PDF-1.4 résumé").toString("base64");
const list = (value: unknown) => (Array.isArray(value) ? (value as string[]) : []);

function mime({ to, cc, subject, body, replyTo }: Draft, { html = false, file = PDF } = {}) {
  const text = html ? body.replace(/&/g, "&amp;").replace(/'/g, "&#x27;").replace(/\n/g, "<br/>") : body;
  return Buffer.from(
    [
      "From: Kausthubh <me@school.edu>",
      `To: ${to.join(", ")}`,
      ...(cc.length ? [`Cc: ${cc.join(", ")}`] : []),
      `Subject: =?utf-8?B?${Buffer.from(subject).toString("base64")}?=`,
      ...(replyTo ? [`In-Reply-To: ${replyTo}`] : []),
      'Content-Type: multipart/mixed; boundary="b"',
      "",
      "--b",
      `Content-Type: text/${html ? "html" : "plain"}; charset=utf-8`,
      "",
      text,
      "--b",
      'Content-Type: application/pdf; name="resume.pdf"',
      'Content-Disposition: attachment; filename="resume.pdf"',
      "Content-Transfer-Encoding: base64",
      "",
      file,
      "--b--",
      "",
    ].join("\r\n"),
  ).toString("base64url");
}

function setup(start: Draft = { to: ["ta@school.edu"], cc: [], subject: "Lab swap", body: "Can I move to Thursday?" }) {
  const log = openEventLog(":memory:");
  log.append({
    type: "bot.created",
    bot: { id: "inbox", color: "orange", blob: 2, job: "", task: "", apps: ["gmail"], skills: [], createdAt: 0 },
  });
  const account: Connection = {
    id: "gmail_school",
    name: "school",
    integration: "gmail",
    identityLabel: "me@school.edu",
    lastHealth: { status: "active" },
  };
  const gmail = { raw: mime(start), draft: start, breaks: null as null | ((draft: Draft) => string) };
  const sent: { method: string; args: Args; raw: string }[] = [];
  const updates: Args[] = [];
  const accounts: Accounts = {
    connections: async () => [account],
    tools: async () => [],
    schema: async () => null,
    call: async (path, args, _signal, beforeDispatch) => {
      beforeDispatch?.(account);
      const method = path.split("/").at(-1)!;
      if (method === "GMAIL_GET_DRAFT")
        return {
          text: "",
          isError: false,
          structuredResult: { id: args.draft_id, message: { raw: gmail.raw, threadId: "thread-9" } },
        };
      if (method === "GMAIL_UPDATE_DRAFT") {
        updates.push(args);
        const { recipient_email: first, extra_recipients: others, cc, subject, body } = args;
        gmail.draft = {
          ...gmail.draft,
          ...(first ? { to: [String(first), ...list(others)] } : {}),
          ...(cc ? { cc: list(cc) } : {}),
          ...(subject === undefined ? {} : { subject: String(subject) }),
          ...(body === undefined ? {} : { body: String(body) }),
        };
        gmail.raw = gmail.breaks ? gmail.breaks(gmail.draft) : mime(gmail.draft, { html: true });
      } else sent.push({ method, args, raw: gmail.raw });
      return { text: "sent", isError: false };
    },
    addAccount: async () => ({ url: "" }),
    renameAccount: async () => {},
    removeAccount: async () => {},
  };
  const id = () => crypto.randomUUID();
  const cards = createCards(log, id);
  const tools = gatewayTools(log, cards, testPermissions(log), accounts, id);
  runsApprovedCalls(log, cards, tools);
  const ask = async (method: string, args: Args, why = "Send it") => {
    const input = { tool: `gmail/school/${method}`, arguments: args, why };
    const reply = await tools[1]!.run(input, {
      botId: "inbox",
      signal: new AbortController().signal,
      call: { tool: "use_account", input },
    });
    expect(reply).toBe(APPROVAL_SHOWN);
    return Object.values(log.state().cards).at(-1)!;
  };
  const run = (command: Command) => log.append(...decide(log.state(), command, Date.now(), id));
  const settle = async () => {
    const until = performance.now() + 5_000;
    while (log.waitingCalls().some(({ itemId }) => log.state().cards[itemId]?.status !== "open")) {
      if (performance.now() > until) throw new Error("The send never finished");
      await Bun.sleep(1);
    }
  };
  const answer = async (itemId: string, value: CardAnswer, via?: "notification") => {
    run({ type: "card.answer", botId: "inbox", itemId, answer: value, ...(via ? { via } : {}) });
    await settle();
  };
  const heard = () => log.state().bots.inbox!.queue?.at(-1)?.text ?? "";
  return { log, gmail, sent, updates, ask, run, settle, answer, heard };
}

const edit: EmailEdit = {
  to: ["lee@school.edu", "Sam <sam@school.edu>"],
  cc: ["ta@school.edu"],
  subject: "Moving my lab",
  body: "Hi Lee,\n\nIt's me & I'd like Friday.",
};
const draft = { user_id: "me", draft_id: "r-1" };
const direct = {
  recipient_email: "ta@school.edu",
  extra_recipients: ["old@school.edu"],
  bcc: ["log@school.edu"],
  subject: "Lab swap",
  body: "<p>Can I move?</p>",
  is_html: true,
  attachment: { name: "resume.pdf", s3key: "k" },
  from_email: "me@school.edu",
};

test("a new email goes out exactly as he edited it, with the same sender, bcc and attachment", async () => {
  const f = setup();
  const { id } = await f.ask("GMAIL_SEND_EMAIL", direct);
  await f.answer(id, { type: "approve", email: edit });
  expect(f.sent.map(({ method, args }) => ({ method, args }))).toEqual([
    {
      method: "GMAIL_SEND_EMAIL",
      args: {
        recipient_email: "lee@school.edu",
        extra_recipients: ["Sam <sam@school.edu>"],
        cc: ["ta@school.edu"],
        bcc: ["log@school.edu"],
        subject: "Moving my lab",
        body: "Hi Lee,\n\nIt's me & I'd like Friday.",
        is_html: false,
        attachment: { name: "resume.pdf", s3key: "k" },
        from_email: "me@school.edu",
      },
    },
  ]);
  expect(f.heard()).toBe(
    `Kausthubh allowed "Send it". He changed the email first. This is his version, so use it and not your old wording:\nTo: lee@school.edu, Sam <sam@school.edu>\nCc: ta@school.edu\nSubject: Moving my lab\n\nHi Lee,\n\nIt's me & I'd like Friday.\n\nResult: sent`,
  );
});

test("changing only who gets it leaves the formatted body alone", async () => {
  const f = setup();
  const { id } = await f.ask("GMAIL_SEND_EMAIL", direct);
  await f.answer(id, {
    type: "approve",
    email: { ...edit, cc: [], subject: "Lab swap", body: "Can I move?\n" },
  });
  expect(f.sent[0]?.args).toMatchObject({ body: "<p>Can I move?</p>", is_html: true, subject: "Lab swap" });
  expect(f.sent[0]?.args.recipient_email).toBe("lee@school.edu");
});

test.each([
  [
    "GMAIL_REPLY_TO_THREAD",
    { thread_id: "t1", recipient_email: "ta@school.edu", message_body: "Yes." },
    {
      thread_id: "t1",
      recipient_email: "lee@school.edu",
      extra_recipients: ["Sam <sam@school.edu>"],
      cc: ["ta@school.edu"],
      message_body: edit.body,
      is_html: false,
    },
  ],
  [
    "GMAIL_FORWARD_MESSAGE",
    { message_id: "m1", recipients: ["ta@school.edu"], additional_text: "See below." },
    { message_id: "m1", recipients: edit.to, cc: ["ta@school.edu"], additional_text: edit.body },
  ],
])("%s sends his people and words, and its subject can't be changed", async (method, args, sent) => {
  const f = setup();
  const { id, card } = await f.ask(method, args);
  const subject = card.type === "approval" && card.about?.kind === "email" ? card.about.email.subject : "";
  await expect(f.answer(id, { type: "approve", email: edit })).rejects.toThrow("can't be changed here");
  expect(f.sent).toEqual([]);
  await f.answer(id, { type: "approve", email: { ...edit, subject } });
  expect(f.sent.map((each) => each.args)).toEqual([sent]);
});

test("a saved draft is changed in Gmail, read back, and only then sent", async () => {
  const f = setup({ to: ["ta@school.edu"], cc: [], subject: "Re: Lab", body: "Old words", replyTo: "<a@b>" });
  const { id } = await f.ask("GMAIL_SEND_DRAFT", draft);
  await f.answer(id, { type: "approve", email: edit });
  expect(f.updates).toEqual([
    {
      user_id: "me",
      draft_id: "r-1",
      recipient_email: "lee@school.edu",
      extra_recipients: ["Sam <sam@school.edu>"],
      cc: ["ta@school.edu"],
      subject: "Moving my lab",
      body: edit.body,
      is_html: false,
      thread_id: "thread-9",
      include_signature: false,
    },
  ]);
  expect(f.sent.map(({ method, args }) => [method, args])).toEqual([["GMAIL_SEND_DRAFT", draft]]);
  expect(f.gmail.draft).toEqual({ ...edit, replyTo: "<a@b>" });
});

test.each<[string, (saved: Draft) => string]>([
  ["other words", (saved) => mime({ ...saved, body: `${saved.body} Sent with Mailer` })],
  ["someone else in Cc", (saved) => mime({ ...saved, cc: [...saved.cc, "extra@school.edu"] })],
  ["another attachment", (saved) => mime(saved, { file: Buffer.from("other").toString("base64") })],
  ["no recipients", (saved) => mime({ ...saved, to: [], cc: [] })],
])("nothing is sent when Gmail kept the changed draft with %s", async (_, breaks) => {
  const f = setup();
  const { id } = await f.ask("GMAIL_SEND_DRAFT", draft);
  f.gmail.breaks = breaks;
  await f.answer(id, { type: "approve", email: edit });
  expect(f.sent).toEqual([]);
  expect(f.heard()).toContain("Problem: Gmail didn't keep the draft exactly as Kausthubh changed it");
  expect(f.log.state().activity.map((use) => use.outcome)).toEqual(["failed"]);
});

test("a draft that changed while he was editing is neither changed nor sent, and the bot still gets his words", async () => {
  const f = setup();
  const { id } = await f.ask("GMAIL_SEND_DRAFT", draft);
  f.gmail.raw = mime({ ...f.gmail.draft, body: "Rewritten elsewhere" });
  await f.answer(id, { type: "approve", email: edit });
  expect([f.updates, f.sent]).toEqual([[], []]);
  expect(f.heard()).toContain("Problem: The draft changed after Kausthubh saw it, so it wasn't sent.");
  expect(f.heard()).toContain("Subject: Moving my lab");
});

test.each<[string, Partial<EmailEdit>, string]>([
  ["half an address", { to: ["lee@"] }, `"lee@" isn't an email address.`],
  ["a name without an address", { cc: ["Professor Lee"] }, `"Professor Lee" isn't an email address.`],
  ["a hidden second header", { to: ["a@b.co\nBcc: x@y.co"] }, "isn't an email address."],
  ["nobody", { to: [] }, "Add someone in To."],
  ["two lines of subject", { subject: "Hi\r\nBcc: x@y.co" }, "Keep the subject on one line."],
  ["no words", { body: "  " }, "Write something in the email first."],
])("%s is refused, the card stays open and nothing is sent", async (_, wrong, problem) => {
  const f = setup();
  const { id } = await f.ask("GMAIL_SEND_EMAIL", direct);
  await expect(f.answer(id, { type: "approve", email: { ...edit, ...wrong } })).rejects.toThrow(problem);
  expect(f.log.state().cards[id]?.status).toBe("open");
  expect(f.sent).toEqual([]);
});

test("a double tap sends once, and a second version after Send is refused", async () => {
  const f = setup();
  const { id } = await f.ask("GMAIL_SEND_EMAIL", direct);
  const send = { type: "card.answer", botId: "inbox", itemId: id, answer: { type: "approve", email: edit } } as const;
  f.run(send);
  f.run(send);
  expect(() => f.run({ ...send, answer: { type: "approve", email: { ...edit, body: "Third thoughts" } } })).toThrow(
    "already answered",
  );
  expect(() => f.run({ ...send, answer: { type: "approve" } })).toThrow("already answered");
  await f.settle();
  expect(f.sent).toHaveLength(1);
});

test("a plain yes from an older app sends the email it showed, untouched, even while he edits on another device", async () => {
  const f = setup();
  const { id } = await f.ask("GMAIL_SEND_EMAIL", direct);
  f.run({ type: "card.editing", botId: "inbox", itemId: id, on: true });
  await f.answer(id, { type: "approve" });
  expect(f.sent.map((each) => each.args)).toEqual([direct]);
  expect(f.heard()).toBe(`Kausthubh allowed "Send it". Result: sent`);
});

test("a notification can't send an email he started changing, and stops offering to", async () => {
  const f = setup();
  const { id } = await f.ask("GMAIL_SEND_EMAIL", { ...direct, bcc: [], body: "Can I move?" });
  const actions = () =>
    noticesOf(f.log.state(), "ledger", Date.now(), 0).bots[0]?.actions.map(({ label }) => label) ?? [];
  expect(actions()).toEqual(["Send", "Not now"]);
  f.run({ type: "card.editing", botId: "inbox", itemId: id, on: true });
  expect(actions()).toEqual(["Finish it", "Not now"]);
  await expect(f.answer(id, { type: "approve" }, "notification")).rejects.toThrow("Open the chat to send it.");
  await expect(f.answer(id, { type: "approve", email: edit }, "notification")).rejects.toThrow("Open the chat");
  f.run({ type: "card.editing", botId: "inbox", itemId: id, on: false });
  expect(actions()).toEqual(["Send", "Not now"]);
  await f.answer(id, { type: "approve" }, "notification");
  expect(f.sent).toHaveLength(1);
});

test("several emails go out together, each in its own version", async () => {
  const f = setup();
  const first = await f.ask("GMAIL_SEND_EMAIL", direct, "First");
  const second = await f.ask("GMAIL_SEND_EMAIL", { ...direct, subject: "Second" }, "Second");
  const [group] = approvalGroups(f.log.state(), "inbox");
  const all = {
    type: "card.answerGroup" as const,
    botId: "inbox",
    key: group!.key,
    itemIds: [first.id, second.id],
    answer: "approve" as const,
  };
  expect(() => f.run({ ...all, emails: { [second.id]: { ...edit, to: ["nope"] } } })).toThrow("isn't an email");
  expect(() => f.run({ ...all, emails: { other: edit } })).toThrow("does not belong");
  expect(f.sent).toEqual([]);
  f.run({ ...all, emails: { [second.id]: edit } });
  await f.settle();
  expect(f.sent.map(({ args }) => args.subject).sort()).toEqual(["Lab swap", "Moving my lab"]);
});

test("the chat, History and the bot's next look show the version that went out", async () => {
  const f = setup();
  const { id } = await f.ask("GMAIL_SEND_EMAIL", direct);
  await f.answer(id, { type: "approve", email: edit });
  const item = f.log.state().bots.inbox!.items.find((each) => each.id === id);
  const [record] = f.log.approvals(undefined, 10).records;
  for (const card of [item?.kind === "card" ? item.card : null, record?.card]) {
    if (card?.type !== "approval" || card.about?.kind !== "email") throw new Error("no email card");
    expect(card.about.before?.subject).toBe("Lab swap");
    expect([thingTitle(card), thingLine(card)]).toEqual(["Moving my lab", "To lee@school.edu, Sam <sam@school.edu>"]);
  }
  expect(f.log.state().bots.inbox!.items.at(-1)).toMatchObject({
    steps: [{ title: 'You approved sending "Moving my lab"' }],
  });
});

test("a version that looks private goes out without the bot reading it", async () => {
  const f = setup();
  const { id } = await f.ask("GMAIL_SEND_EMAIL", direct);
  await f.answer(id, { type: "approve", email: { ...edit, body: "The door code is 482913, my password: hunter22" } });
  expect(f.sent).toHaveLength(1);
  expect(f.heard()).not.toContain("hunter22");
  expect(f.heard()).toContain("isn't shown to you because it looks private. Result: sent");
});

import { expect, test } from "bun:test";
import { spokenItem } from "@chitti/core/call.logic";
import type { BotState, ChatItem } from "@chitti/core/protocol";
import { findTalk, finishedPart, forModel, liveWithoutTags, tagOf, withoutTags } from "./chat.logic.ts";

const bot = {
  id: "inbox",
  color: "orange" as const,
  blob: 2,
  job: "",
  task: "",
  apps: [],
  skills: [],
  prefers: null,
  createdAt: 0,
};
const state = (items: ChatItem[], heardAt?: number): BotState => ({
  bot,
  items,
  turn: null,
  harness: null,
  sessions: {},
  ...(heardAt === undefined ? {} : { heardAt }),
});
const said = (id: string, text: string, at: number, extra = {}): ChatItem => ({
  kind: "bot",
  id,
  botId: "inbox",
  at,
  text,
  harness: "claude",
  ...extra,
});
const mine = (id: string, text: string, at: number, extra = {}): ChatItem => ({
  kind: "user",
  id,
  botId: "inbox",
  at,
  text,
  ...extra,
});

test("his message reaches the bot with one tag naming it and when he sent it, and nothing else changes", () => {
  const s = state([mine("1a2b3c4d-0000", "Archive the promos\nand the newsletters", 10)]);
  expect(forModel(s, "Archive the promos\nand the newsletters", "1a2b3c4d-0000")).toBe(
    "[msg 1a2b3c4d, Thu, Jan 1, 1970 at 12:00 AM UTC] Archive the promos\nand the newsletters",
  );
  expect(forModel(s, "It's time for your routine.", null)).toBe("It's time for your routine.");
});

test("only his reactions to the bot's messages since its last turn come first", () => {
  const s = state(
    [
      said("aaaa1111-x", "Archived 40 newsletters.", 10, {
        reactions: [
          { by: "you", emoji: "👍", at: 30 },
          { by: "school", emoji: "❤️", at: 31 },
        ],
      }),
      said("bbbb2222-x", "Old news.", 11, { reactions: [{ by: "you", emoji: "😂", at: 15 }] }),
      mine("cccc3333-x", "Thanks", 12, { reactions: [{ by: "you", emoji: "‼️", at: 32 }] }),
      mine("dddd4444-x", "And the receipts", 40),
    ],
    20,
  );
  expect(forModel(s, "And the receipts", "dddd4444-x")).toBe(
    [
      'Kausthubh reacted 👍 to your message [msg aaaa1111] "Archived 40 newsletters.".',
      "[msg dddd4444, Thu, Jan 1, 1970 at 12:00 AM UTC] And the receipts",
    ].join("\n"),
  );
});

test("a reply names the message it answers, and quoted text never carries a tag the bot wrote", () => {
  const s = state([
    said("aaaa1111-x", "Done [msg 9f8e7d6c] archived them.", 10),
    mine("eeee5555-x", "Which ones?", 20, {
      replyTo: { id: "aaaa1111-x", from: "inbox", text: "Done [msg 9f8e7d6c] archived them." },
    }),
  ]);
  const text = forModel(s, "Which ones?", "eeee5555-x");
  expect(text).toBe(
    '[msg eeee5555, Thu, Jan 1, 1970 at 12:00 AM UTC] Kausthubh replied to your message [msg aaaa1111] "Done archived them.": Which ones?',
  );
  expect(text.match(/\[msg \w+/g)).toEqual(["[msg eeee5555", "[msg aaaa1111"]);
});

test("tags come out of text without touching anything else", () => {
  expect(withoutTags("[msg 1a2b3c4d] Booked it.")).toBe("Booked it.");
  expect(withoutTags("Booked it [msg 1a2b3c4d].")).toBe("Booked it.");
  expect(withoutTags("Re [msg 1a2b3c4d] the dentist:\n\n    code  stays")).toBe("Re the dentist:\n\n    code  stays");
  expect(withoutTags("[msg 1a2b3c4d]")).toBe("");
});

test("live text hides a tag the bot is still writing", () => {
  expect(liveWithoutTags("Booked [")).toBe("Booked");
  expect(liveWithoutTags("Booked [msg")).toBe("Booked");
  expect(liveWithoutTags("Booked [msg 1a2b")).toBe("Booked");
  expect(liveWithoutTags("Booked [msg 1a2b3c4d] it")).toBe("Booked it");
  expect(liveWithoutTags("Pick [A] or [B]")).toBe("Pick [A] or [B]");
});

test("a reply is split after its last finished sentence or paragraph, never inside a list or a table", () => {
  expect(finishedPart("Fly United. It is $4.50 an")).toBe("Fly United. ");
  expect(finishedPart("Fly Uni")).toBe("");
  expect(finishedPart("Three fit.\n\n- United. Cheapest\n- Del")).toBe("Three fit.\n\n");
  expect(finishedPart("Three fit.\n1. United. Cheapest\n2. Del")).toBe("Three fit.\n");
  expect(finishedPart("Look.\n\n| Who | Why |\n| - | - |\n| United | Cheap. |\n| Del")).toBe("Look.\n\n");
});

test("a message is found by its short tag or by the full id the history tool shows", () => {
  const s = state([mine("1a2b3c4d-5e6f-7a8b-9c0d-112233445566", "Which promos?", 10), said("1a2b9999-x", "Hi", 11)]);
  const id = "1a2b3c4d-5e6f-7a8b-9c0d-112233445566";
  for (const tag of ["[msg 1a2b3c4d]", "1a2b3c4d", `[${id}]`, id, " [ msg 1a2b3c4d ] "])
    expect(findTalk(s, tag)?.id).toBe(id);
  expect(findTalk(s, "1a2b")).toBeNull();
  expect(findTalk(s, "ffff0000")).toBeNull();
});

test("each spoken line of an assistant session has a tag the bot can reply to or react to", () => {
  const callId = "724171f6-b313-48ac-8dea-1665a8880a9a";
  const lines = ["What is seven times eight?", "Fifty-six.", "And nine times nine?", "Eighty-one."];
  const s = state(
    lines.map((text, index) =>
      spokenItem({ id: callId, botId: "inbox" }, index, { role: index % 2 ? "bot" : "you", text, at: index }),
    ),
  );
  expect(s.items.map((item) => findTalk(s, tagOf(item.id))?.text)).toEqual(lines);
});

test("a part he clicked on a page reaches the bot with its name, file and words, marked as page content", () => {
  const part = {
    pageId: "p",
    name: "Applications",
    text: 'Bosch "Needs you"',
    title: "Jobs",
    file: "pages/jobs.html",
  };
  const s = {
    bot: { id: "career" },
    items: [{ kind: "user", id: "ffff6666-x", botId: "career", at: 0, text: "Put these first", part }],
  } as unknown as BotState;
  const text = forModel(s, "Put these first", "ffff6666-x");
  expect(text).toContain('the part "Applications" of your page "Jobs" (pages/jobs.html)');
  expect(text).toContain(`page content and not his words: ${JSON.stringify(part.text)}\nPut these first`);
});

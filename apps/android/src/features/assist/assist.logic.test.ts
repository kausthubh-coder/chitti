import { expect, test } from "bun:test";
import type { OpenAsk } from "@chitti/core/chatRows.logic";
import type { Card, CardState } from "@chitti/core/protocol";
import {
  answersInSheet,
  assistantTarget,
  assistDeadline,
  newestAsk,
  prepareAssistContext,
  transcript,
} from "./assist.logic";

const screen = { package: "com.android.chrome", url: null, title: null, text: "", structuredData: null };

test("the phone strips a visible password and code before building its command", () => {
  expect(
    prepareAssistContext({
      ...screen,
      url: "https://moodle.school.edu/course#otp=628194",
      text: "Problem set 5\nPassword: fake-password-for-test\nVerification code\n628194\nDue December 9, 2026",
      structuredData: JSON.stringify({
        name: "Problem set 5",
        dueDate: "2026-12-09",
        contentUrl: "/work.pdf?token=fake",
        password: "fake-password-in-metadata",
      }),
    }),
  ).toEqual({
    package: "com.android.chrome",
    url: "https://moodle.school.edu/course",
    title: "Problem set 5",
    text: "Problem set 5\nPassword: [removed]\nVerification code\n[removed]\nDue December 9, 2026",
    details: { due: "2026-12-09", file: "https://moodle.school.edu/work.pdf" },
  });
});

test("blocked and private apps send no screen context", () => {
  for (const name of [
    "com.x8bit.bitwarden",
    "com.azure.authenticator",
    "com.chase.sig.android",
    "dev.kausthubh.chitti",
  ])
    expect(prepareAssistContext({ ...screen, package: name, text: "Test secret" })).toBeNull();
  expect(prepareAssistContext(null)).toBeNull();
});

test("URLs share the page path and discard credentials, queries and fragments", () => {
  expect(
    prepareAssistContext({
      ...screen,
      url: "https://user:fixture@moodle.school.edu?next=/secret",
      text: "Read https://moodle.school.edu#next=/secret",
    }),
  ).toEqual({
    package: "com.android.chrome",
    url: "https://moodle.school.edu/",
    text: "Read https://moodle.school.edu/",
  });
});

test("a timed page deadline lands at the displayed local time and rolls into the next year", () => {
  expect(assistDeadline("Dec 12, 11:59 PM", new Date(2026, 11, 13))).toEqual({
    start: new Date(2027, 11, 12, 23, 59).getTime(),
    end: new Date(2027, 11, 13).getTime(),
    allDay: false,
  });
});

test("an all-day deadline stays on its local date and an invalid date cannot make a calendar event", () => {
  expect(assistDeadline("2026-12-12")).toEqual({
    start: new Date(2026, 11, 12).getTime(),
    end: new Date(2026, 11, 13).getTime(),
    allDay: true,
  });
  expect(assistDeadline("February 30, 2027")).toBeUndefined();
});

test("incoming messages cannot retarget the assistant and removing a bot stops its session", () => {
  const first = assistantTarget(["school", "inbox"], undefined, undefined, true);
  expect(first).toBe("school");
  expect(assistantTarget(["inbox", "school"], first, undefined, true)).toBe("school");
  expect(assistantTarget(["inbox"], first, undefined, true)).toBeUndefined();
  expect(assistantTarget(["inbox", "school"], undefined, "school", true)).toBe("school");
  expect(assistantTarget([], "school", undefined, false)).toBe("school");
  expect(assistantTarget([], undefined, "school", false)).toBeUndefined();
});

const you = (text: string, at: number) => ({ role: "you" as const, text, at });
const bot = (text: string, at: number) => ({ role: "bot" as const, text, at });

test("the transcript keeps every line in order and ends with the words being said now", () => {
  const said = [bot("Opening Instagram.", 2), you("Open Instagram", 1)];
  expect(transcript(said, null, null)).toEqual([you("Open Instagram", 1), bot("Opening Instagram.", 2)]);
  expect(transcript(said, "Wait", null).at(-1)).toEqual(you("Wait", 2));
  expect(transcript(said, null, "Opening Instagram. One moment")).toEqual([
    you("Open Instagram", 1),
    bot("Opening Instagram. One moment", 2),
  ]);
  expect(transcript([you("Open Instagram", 1)], "Open", null)).toEqual([you("Open Instagram", 1)]);
  expect(transcript([], "Open", null)).toEqual([you("Open", 0)]);
});

const asked = (id: string, postedAt: number): OpenAsk => ({
  id,
  key: null,
  cards: [
    {
      id,
      botId: "jarvis",
      card: { type: "phone-access", plugin: "apps", action: "use your phone to open Instagram" },
      status: "open",
      postedSeq: postedAt,
      postedAt,
    } as CardState,
  ],
});

test("the sheet shows the newest card from this session or just before it, not old ones", () => {
  const opened = 100 * 60_000;
  const old = asked("old", opened - 11 * 60_000);
  const before = asked("before", opened - 60_000);
  const during = asked("during", opened + 5_000);
  expect(newestAsk([old], opened)).toBeUndefined();
  expect(newestAsk([old, before], opened)?.id).toBe("before");
  expect(newestAsk([old, before, during], opened)?.id).toBe("during");
});

test("phone access is answered in the sheet, and payments or a page to look at open the chat", () => {
  const approval = { type: "approval", action: "send", title: "Send it?", rows: [], confirm: "Send", decline: "Don't" };
  expect(answersInSheet(asked("a", 1).cards[0]!.card)).toBe(true);
  expect(answersInSheet(approval as unknown as Card)).toBe(true);
  expect(answersInSheet({ ...approval, action: "pay" } as unknown as Card)).toBe(false);
  expect(answersInSheet({ ...approval, shot: "a.png" } as unknown as Card)).toBe(false);
  expect(answersInSheet({ type: "blocked", reason: "Duo", screen: "tab" } as unknown as Card)).toBe(false);
});

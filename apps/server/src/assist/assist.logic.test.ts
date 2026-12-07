import { expect, test } from "bun:test";
import { Command } from "@chitti/core/protocol";
import { applyEvent, emptyState } from "@chitti/core/state.logic";
import { assistContext } from "./assist.logic.ts";

let state = emptyState();
for (const [id, apps] of [
  ["school", ["moodle", "gmail/school"]],
  ["inbox", ["gmail/personal"]],
  ["research", ["site:example.org"]],
] as const) {
  state = applyEvent(state, {
    type: "bot.created",
    at: 0,
    seq: state.seq + 1,
    bot: { id, apps: [...apps], color: "blue", blob: 0, about: "", task: "", skills: [], createdAt: 0 },
  });
}

test("the server rescrubs a Moodle page and proposes actions without changing state", () => {
  const command = Command.parse({
    type: "assist.context",
    lastBotId: "inbox",
    context: {
      package: "com.android.chrome",
      url: "https://moodle-courses2527.wolfware.ncsu.edu/course?id=2#token=pretend",
      text: "Due Dec 12, 2026\nPolicy: Late work loses 10%.\nhttps://moodle.school.edu/guide.pdf\nOTP 248376\nCard 4111 1111 1111 1111\nBearer short-token\nHex abcd0123abcd0123abcd0123\nJWT eyJhbGciOiJIUzI1NiJ9.e30.signature",
    },
  });
  if (command.type !== "assist.context") throw Error();
  const before = structuredClone(state);
  expect(assistContext(state, command)).toEqual({
    botId: "school",
    context: {
      package: "com.android.chrome",
      url: "https://moodle-courses2527.wolfware.ncsu.edu/course",
      text: "Due Dec 12, 2026\nPolicy: Late work loses 10%.\nhttps://moodle.school.edu/guide.pdf\nOTP [removed]\nCard [removed]\nBearer [removed]\nHex [removed]\nJWT [removed]",
    },
    cards: [
      { kind: "calendar", label: "Add to calendar", detail: "Dec 12, 2026" },
      { kind: "drive", label: "Save to Drive", detail: "https://moodle.school.edu/guide.pdf" },
      { kind: "remember", label: "Remember", detail: "Policy: Late work loses 10%." },
    ],
  });
  expect(state).toEqual(before);
});

test("the server uses the app or site grant, then the last bot", () => {
  const command = {
    type: "assist.context",
    lastBotId: "school",
    context: { package: "com.google.android.gm", text: "" },
  } as const;
  expect(assistContext(state, command).botId).toBe("inbox");
  expect(
    assistContext(state, {
      ...command,
      context: { package: "org.mozilla.firefox", text: "", url: "https://work.example.org/" },
    }).botId,
  ).toBe("research");
  expect(assistContext(state, { ...command, context: { package: "org.mozilla.firefox", text: "" } }).botId).toBe(
    "school",
  );
  expect(
    assistContext(state, { ...command, context: { package: "com.authy.authy", text: "Verification code 356710" } }),
  ).toEqual({ botId: "school", context: null, cards: [] });
  expect(assistContext(state, { ...command, context: null, lastBotId: "deleted" })).toEqual({
    botId: null,
    context: null,
    cards: [],
  });
});

test("the server caps the scrubbed text itself", () => {
  const text = "Screen text. ".repeat(850);
  expect(
    assistContext(state, { type: "assist.context", context: { package: "com.android.chrome", text } }).context?.text,
  ).toBe(text.slice(0, 8000));
});

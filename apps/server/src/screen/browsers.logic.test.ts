import { expect, test } from "bun:test";
import type { BotState } from "@chitti/core/protocol";
import { browserPage, browserProfile, closeIdleBrowser, needsBrowserTile } from "./browsers.logic.ts";

test("each bot keeps its profile inside this data folder", () => {
  expect(browserProfile("/work/.chitti-dev", "school")).toBe("/work/.chitti-dev/browsers/school");
  expect(browserProfile("/work/.chitti-dev", "inbox")).toBe("/work/.chitti-dev/browsers/inbox");
  expect(() => browserProfile("/work/.chitti-dev", "../../chrome")).toThrow();
});

test("idle browsers close only after the deadline with no turn or viewer", () => {
  expect(closeIdleBrowser(300_000, 0, false, 0, 300_000)).toBe(true);
  expect(closeIdleBrowser(299_999, 0, false, 0, 300_000)).toBe(false);
  expect(closeIdleBrowser(600_000, 0, true, 0, 300_000)).toBe(false);
  expect(closeIdleBrowser(600_000, 0, false, 1, 300_000)).toBe(false);
});

test("streams follow the active tab, new tabs, and preserve the last tab when Chrome is occluded", () => {
  const pages = [
    { id: "new", title: "Sign in" },
    { id: "old", title: "Course" },
  ];
  expect(browserPage(pages, "old", null, "new", new Set(["old", "new"]))).toEqual({ id: "old", title: "Course" });
  expect(browserPage(pages, null, null, "old", new Set(["old"]))).toEqual({ id: "new", title: "Sign in" });
  expect(browserPage(pages, null, null, "old", new Set(["old", "new"]))).toEqual({ id: "old", title: "Course" });
  expect(browserPage(pages, "old", "new", "old", new Set(["old", "new"]))).toEqual({ id: "new", title: "Sign in" });
  expect(browserPage([], null, null, null, new Set())).toBeNull();
});

test("streams skip Chrome's blank start tab once the bot has opened a page in the background", () => {
  const blank = { id: "blank", url: "about:blank" };
  const work = { id: "work", url: "https://www.iana.org/help/example-domains" };
  expect(browserPage([blank, work], "blank", null, null, new Set(["blank", "work"]))).toEqual(work);
  expect(browserPage([blank, work], "blank", null, "work", new Set(["blank", "work"]))).toEqual(work);
  expect(browserPage([blank], "blank", null, null, new Set())).toEqual(blank);
});

test("a bot browsing in its own Chrome gets one live tile per turn", () => {
  const steps = (at: number, title: string) => ({
    kind: "steps" as const,
    id: `s${at}`,
    botId: "school",
    at,
    steps: [{ kind: "browse" as const, title }],
    open: true,
  });
  const tile = (at: number) => ({
    kind: "card" as const,
    id: `w${at}`,
    botId: "school",
    at,
    card: { type: "watch" as const, screen: "tab" as const, target: null, note: "Browsing in its own Chrome" },
    answer: null,
  });
  const bot: BotState["bot"] = {
    id: "school",
    color: "blue",
    blob: 0,
    about: "",
    task: "",
    apps: [],
    skills: [],
    createdAt: 0,
  };
  const state = (items: BotState["items"], startedAt: number | null): BotState => ({
    bot,
    items,
    turn: startedAt === null ? null : { id: "t", harness: "codex", startedAt },
    harness: "codex",
    sessions: {},
  });
  expect(needsBrowserTile(state([steps(10, "Used Chrome")], 5))).toBe(true);
  expect(needsBrowserTile(state([steps(10, "Used Chrome"), tile(11)], 5))).toBe(false);
  expect(needsBrowserTile(state([steps(10, "Used Chrome"), tile(11)], 20))).toBe(false);
  expect(needsBrowserTile(state([tile(11), steps(30, "Used Chrome")], 20))).toBe(true);
  expect(needsBrowserTile(state([steps(10, "Read example.com"), steps(11, "Used the Mac")], 5))).toBe(false);
  expect(needsBrowserTile(state([steps(10, "Used Chrome")], null))).toBe(false);
});

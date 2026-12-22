import { expect, test } from "bun:test";
import type { BotState } from "@chitti/core/protocol";
import {
  browserPage,
  browserProfile,
  cardTab,
  closeIdleBrowser,
  needsBrowserTile,
  seenPageIds,
} from "./browsers.logic.ts";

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

test("streams start on the visible tab, follow new tabs, and keep the streamed tab after that", () => {
  const pages = [
    { id: "new", title: "Sign in" },
    { id: "old", title: "Course" },
  ];
  expect(browserPage(pages, "old", null, null, new Set(["old", "new"]))).toEqual({ id: "old", title: "Course" });
  expect(browserPage(pages, "old", null, "new", new Set(["old", "new"]))).toEqual({ id: "new", title: "Sign in" });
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

test("streams follow a tab the bot opens in the background, unless he picked a tab", () => {
  const first = { id: "first", url: "https://canvas.example.edu/" };
  const second = { id: "second", url: "https://canvas.example.edu/grades" };
  expect(browserPage([second, first], "first", null, "first", new Set(["first"]))).toEqual(second);
  expect(browserPage([second, first], "second", null, "second", new Set(["first", "second"]))).toEqual(second);
  expect(browserPage([second, first], "first", "first", "first", new Set(["first"]))).toEqual(first);
  expect(browserPage([second, first], "first", null, null, new Set())).toEqual(first);
});

test("a background tab still loading stays new until it has a page", () => {
  const first = { id: "first", url: "https://canvas.example.edu/" };
  const loading = { id: "second", url: "about:blank" };
  const loaded = { id: "second", url: "https://canvas.example.edu/grades" };
  const seen = seenPageIds([loading, first]);
  expect(seen).toEqual(new Set(["first"]));
  expect(browserPage([loading, first], "first", null, "first", seen)).toEqual(first);
  expect(browserPage([loaded, first], "first", null, "first", seen)).toEqual(loaded);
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
    job: "",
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

test("a card's tab is the one the bot names, else the only tab on the site, and never a guess", () => {
  const tab = (id: string, url: string) => ({ id, url, title: id });
  const job = tab("job", "https://boards.greenhouse.io/acme/apply");
  const login = tab("login", "https://www.linkedin.com/login");
  const blank = tab("blank", "about:blank");
  expect(cardTab([job, login, blank], "linkedin.com", undefined)).toEqual({ tab: "login" });
  expect(cardTab([job, login], "https://www.linkedin.com/login", undefined)).toEqual({ tab: "login" });
  expect(cardTab([job, login], null, "job")).toEqual({ tab: "job" });
  expect(cardTab([job, blank], null, undefined)).toEqual({ tab: "job" });
  expect(cardTab([job, login], null, undefined)).toEqual({ choices: [job, login] });
  expect(cardTab([job], "linkedin.com", undefined)).toEqual({ choices: [job] });
  const second = tab("second", "https://www.linkedin.com/jobs/2");
  expect(cardTab([job, login, second], "linkedin.com", "gone")).toEqual({ choices: [login, second] });
  expect(cardTab([], "linkedin.com", undefined)).toEqual({});
});

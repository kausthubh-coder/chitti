import { expect, test } from "bun:test";
import { applyEvent, emptyState } from "@chitti/core/state.logic";
import { ruleFromWords } from "./ruleWords.ts";

const state = applyEvent(emptyState(), {
  type: "bot.created",
  bot: { id: "jobs", color: "teal", blob: 0, job: "", task: "", apps: [], skills: [], createdAt: 0 },
  seq: 1,
  at: 0,
});
const read = (reply: unknown) =>
  ruleFromWords(async () => reply, state, { text: "you can…", botId: "jobs" }, new AbortController().signal);
const rule = { says: "does", botId: "jobs", kinds: ["submit"], where: { type: "domain", domain: "linkedin.com" } };

test("typed words become a rule he can look at before he saves it", async () => {
  expect(await read({ rule })).toEqual({ rule } as Awaited<ReturnType<typeof read>>);
  expect(await read({ problem: "Paying always asks." })).toEqual({ problem: "Paying always asks." });
});

test("a part the model fills in as not set is left out", async () => {
  const gmail = { type: "app", app: "gmail" };
  expect(await read({ rule: { ...rule, when: "", inRoutines: false, where: { ...gmail, account: null } } })).toEqual({
    rule: { ...rule, where: gmail },
  } as Awaited<ReturnType<typeof read>>);
});

test.each([
  ["no answer", null],
  ["a kind no rule can name", { rule: { ...rule, kinds: ["pay"] } }],
  ["a bot that isn't here", { rule: { ...rule, botId: "ghost" } }],
  ["an app that isn't here", { rule: { ...rule, where: { type: "app", app: "myspace" } } }],
])("%s is never shown as a rule", async (_, reply) => {
  expect(await read(reply)).toHaveProperty("problem");
});

test("a rule can name his own server or an app one of his bots uses, and nothing else", async () => {
  const bot = { ...state.bots.jobs!.bot, apps: ["mcp.notes", "todoist/main"] };
  const using = { ...state, bots: { jobs: { ...state.bots.jobs!, bot } } };
  const on = (app: string) => {
    const reply = { rule: { ...rule, kinds: ["edit"], where: { type: "app", app } } };
    return ruleFromWords(async () => reply, using, { text: "", botId: "jobs" }, new AbortController().signal);
  };
  expect(await on("mcp.notes")).toHaveProperty("rule");
  expect(await on("todoist")).toHaveProperty("rule");
  expect(await on("mcp.other")).toHaveProperty("problem");
});

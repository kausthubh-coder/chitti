import { afterAll, expect } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Bot, CardAnswer, RunOrigin } from "@chitti/core/protocol";
import type { AskQuick } from "../approvals/quick.ts";
import { testPermissions } from "../approvals/testPermissions.ts";
import { hisAnswer, runsApprovedCalls } from "../cards/approvedCalls.fixture.ts";
import { createCards } from "../cards/cards.ts";
import { closeCard } from "../cards/ledger.ts";
import { type EventLog, openEventLog } from "../events/eventLog.ts";
import { pluginGate } from "../plugins/plugins.ts";
import { createT3, type T3Options } from "./t3.ts";
import { type FakeT3, fakeT3Api } from "./t3Api.fixture.ts";
import { t3Tools } from "./t3Tools.ts";

const FAKE_T3 = `
import { appendFileSync } from "node:fs";
import { join } from "node:path";
const args = process.argv.slice(2);
appendFileSync(join(import.meta.dir, "calls.log"), JSON.stringify({ args }) + "\\n");
console.log("[01:49:24.532] WARN (#20): Database migration history diverges from this build {");
if (args.slice(0, 3).join(" ") !== "auth session issue") {
  console.error("[15:47:45.024] ERROR (#1): unknown command\\n    at file:///t3.mjs:3:9018");
  process.exit(1);
}
console.log("fake-token");
`;

export const cto: Bot = {
  id: "cto",
  color: "teal",
  blob: 0,
  job: "",
  task: "",
  apps: ["plugin.t3"],
  skills: [],
  createdAt: 0,
};

export type FakeThread = {
  status: string;
  runs: number;
  activeRunId: string | null;
  latestRunId: string;
  pendingRequestCount: number;
  pullRequests: { url: string; number: number; state: string }[];
  worktreePath: string | null;
  title?: string;
  projectId?: string;
  settledAt?: string;
  updatedAt?: string;
  error?: string;
};

const servers: (() => void)[] = [];
afterAll(() => {
  for (const stop of servers) stop();
});

export const answerCard = (log: EventLog, id: string, answer: CardAnswer) =>
  closeCard(log, id, { status: "answered", why: "answer", by: "you", via: "web", answer });

type More = { codingModel?: () => "opus" | "astra" | null; links?: FakeT3[]; judge?: AskQuick };

export function setup(overrides: Partial<T3Options> = {}, { codingModel, links = [], judge }: More = {}) {
  const dir = mkdtempSync(join(tmpdir(), "chitti-t3-"));
  const bin = join(dir, "t3");
  writeFileSync(join(dir, "fake.ts"), FAKE_T3);
  writeFileSync(bin, `#!/bin/sh\nexec "${process.execPath}" "${join(dir, "fake.ts")}" "$@"\n`);
  chmodSync(bin, 0o755);
  mkdirSync(join(dir, "dev", "kriyan"), { recursive: true });
  const kriyan = realpathSync(join(dir, "dev", "kriyan"));
  const log = openEventLog(join(dir, "e.sqlite"));
  log.append({ type: "bot.created", bot: cto });
  log.append({ type: "plugin.set", plugin: "t3", on: true });
  let n = 0;
  const newId = () => `id${++n}`;
  const cards = createCards(log, newId);
  const told: { botId: string; text: string }[] = [];
  const gh = join(dir, "gh");
  writeFileSync(
    gh,
    `#!/bin/sh\necho "$@" >> "${join(dir, "gh.log")}"\ncat "${join(dir, "pr.json")}" 2>/dev/null || exit 1\n`,
  );
  chmodSync(gh, 0o755);
  const api = fakeT3Api(dir, { id: "env", label: "Kausthubh’s Mac mini", machine: "mac-mini", links });
  servers.push(api.stop);
  const options: T3Options = {
    bin,
    gh,
    baseDir: null,
    dataDir: dir,
    machinesAt: join(dir, "machines.json"),
    projects: join(dir, "dev"),
    model: "auto",
    checkEveryMs: 20,
    ...overrides,
  };
  const boot = () =>
    createT3(options, {
      log,
      tell: (botId, text) => told.push({ botId, text }),
      ...(codingModel ? { codingModel } : {}),
    });
  const t3 = boot();
  const made = t3Tools({ log, gate: pluginGate(log, cards, testPermissions(log, judge), newId), t3: () => t3 });
  const approved = runsApprovedCalls(log, cards, made);
  servers.push(approved.close);
  const tools = Object.fromEntries(
    made.map((tool) => {
      const run: typeof tool.run = async (input, ctx) => {
        const reply = await tool.run(input, { ...ctx, call: { tool: tool.name, input } });
        return typeof reply === "string" ? (await hisAnswer(log, reply)).text : reply;
      };
      return [tool.name, { ...tool, run }];
    }),
  );
  const ctx: { botId: string; origin?: RunOrigin; signal: AbortSignal } = {
    botId: "cto",
    signal: new AbortController().signal,
  };
  const statePath = join(dir, "state.json");
  const state = () =>
    JSON.parse(readFileSync(statePath, "utf8")) as {
      projects: string[];
      failStart?: string;
      threads: Record<string, FakeThread>;
      messages: Record<string, { role: string; text: string; runId: string }[]>;
    };
  const setState = (s: unknown) => writeFileSync(statePath, JSON.stringify(s));
  const knowsKriyan = () => setState({ projects: [kriyan], threads: {}, messages: {} });
  const calls = () =>
    readFileSync(join(dir, "calls.log"), "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as { args: string[] });
  const finish = (id: string, text: string, change: Partial<FakeThread> = {}) => {
    const s = state();
    const thread = s.threads[id]!;
    const ended = thread.activeRunId!;
    s.messages[id]!.push({ role: "assistant", text, runId: ended });
    const ordinal = Number(ended.split(":").at(-1));
    const next = ordinal < thread.runs ? ended.replace(/\d+$/, String(ordinal + 1)) : null;
    Object.assign(thread, { activeRunId: next, status: next ? "running" : "completed" }, change);
    setState(s);
  };
  const until = async (done: () => boolean) => {
    for (let i = 0; i < 300 && !done(); i++) await Bun.sleep(10);
    expect(done()).toBe(true);
  };
  const settle = () => Bun.sleep(120);
  const cardsNow = () => log.state().bots.cto!.items.filter((i) => i.kind === "card");
  const cardAfter = async (seen: number) => {
    await until(() => cardsNow().length > seen);
    return cardsNow()[seen]!;
  };
  return {
    dir,
    api,
    kriyan,
    log,
    cards,
    told,
    t3,
    boot,
    tools,
    ctx,
    state,
    setState,
    knowsKriyan,
    calls,
    finish,
    until,
    settle,
    cardsNow,
    cardAfter,
  };
}

export const START = {
  project: "kriyan",
  title: "Fix the login bug",
  brief: "Fix the login bug. Done when the login test passes.",
};

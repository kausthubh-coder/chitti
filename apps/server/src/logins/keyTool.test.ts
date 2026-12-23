import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decide } from "../commands/commands.logic.ts";
import { openEventLog } from "../events/eventLog.ts";
import { createLeases } from "../leases/leases.ts";
import type { ChittiChrome } from "./chittiChrome.ts";
import { keyTool } from "./keyTool.ts";
import type { KeyTest } from "./serviceKeys.ts";

const HOST = "console.cloud.google.com";
const OLD = `${"AIza"}SyTestOnly-the-old-key_0123456789ab`;
const NEW = `${"AIza"}SyTestOnly-the-new-key_0123456789ab`;

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const clean of cleanups.splice(0)) clean();
});

type Shown = { ref: string; value: string; label: string; host: string };

function setup({
  saved = null as string | null,
  tests = {} as Record<string, KeyTest>,
  says = null as boolean | null,
  shown = [{ ref: "k1", value: NEW, label: "Your API key", host: HOST }] as Shown[],
  origin = "chrome-extension://chitti",
  url = `https://${HOST}/apis/credentials`,
} = {}) {
  const dir = mkdtempSync(join(tmpdir(), "chitti-key-tool-"));
  const log = openEventLog(join(dir, "events.sqlite"));
  cleanups.push(() => {
    log.close();
    rmSync(dir, { recursive: true, force: true });
  });
  log.commit("bot", (state) => decide(state, { type: "bot.create", id: "errands", job: "", apps: [] }, 1, () => "id"));
  const kept: string[] = [];
  const asked: object[] = [];
  const reported: string[] = [];
  let created: (event: object, sessionId?: string) => void = () => {};
  const cdp = {
    close() {},
    on: (method: string, run: typeof created) => {
      if (method === "Runtime.executionContextCreated") created = run;
      return () => {};
    },
    async send(method: string) {
      if (method === "Page.getFrameTree") return { frameTree: { frame: { loaderId: "document1" } } };
      if (method === "Runtime.enable") created({ context: { id: 7, origin, auxData: { type: "isolated" } } });
      return method === "Runtime.evaluate" ? { result: { value: shown } } : {};
    },
  };
  const page = { id: "tab", type: "page", url, title: "Credentials", webSocketDebuggerUrl: "" };
  const tool = keyTool({
    services: [
      {
        id: "google-maps",
        name: "Google Maps",
        hosts: [HOST],
        steps: "1. Make a project.",
        saved: async () => saved,
        test: async (key) => tests[key] ?? "works",
        keep: async (key) => {
          kept.push(key);
        },
      },
    ],
    chromeFor: async () => ({ pages: async () => [page], connect: async () => cdp }) as unknown as ChittiChrome,
    leases: createLeases(log),
    log,
    approve: async (_bot, request) => {
      asked.push(request);
      return says;
    },
    report: (line) => reported.push(line),
  });
  const said: string[] = [];
  return {
    kept,
    asked,
    async save(key?: string) {
      const text = await tool.run(
        { service: "google-maps", ...(key ? { key } : {}) },
        { botId: "errands", signal: new AbortController().signal },
      );
      said.push(text);
      return text;
    },
    notes: () => log.state().bots.errands!.items.flatMap((item) => (item.kind === "note" ? [item.text] : [])),
    everything: () =>
      [
        ...said,
        ...reported,
        JSON.stringify(asked),
        ...readdirSync(dir).map((name) => readFileSync(join(dir, name), "latin1")),
      ].join("\n"),
  };
}

test("the first call gives the steps, and a key on the page is listed by its place, never its value", async () => {
  const empty = setup({ shown: [] });
  expect(await empty.save()).toBe(`No key shows on ${HOST} yet. Steps:\n1. Make a project.`);
  const t = setup();
  expect(await t.save()).toBe(`Name the one that holds the new Google Maps key as key:\nk1 "Your API key" on ${HOST}`);
  expect(t.kept).toEqual([]);
});

test("a key that works is saved with one line in the chat, and appears nowhere else", async () => {
  const t = setup();
  expect(await t.save("k1")).toStartWith("saved. ");
  expect(t.kept).toEqual([NEW]);
  expect(t.asked).toEqual([]);
  expect(t.notes()).toEqual(["Saved your Google Maps key on this Mac"]);
  expect(t.everything()).not.toContain(NEW);
});

test("a cut-off key is not a key, and one the service refuses or doesn't answer for is not saved", async () => {
  const short = setup({ shown: [{ ref: "k1", value: NEW.slice(0, 20), label: "Key", host: HOST }] });
  expect(await short.save("k1")).toStartWith("not a key. ");
  const refused = setup({ tests: { [NEW]: "refused" } });
  expect(await refused.save("k1")).toStartWith("failed. Nothing was saved. Google Maps didn't accept the key.");
  const quiet = setup({ tests: { [NEW]: "no-answer" } });
  expect(await quiet.save("k1")).toStartWith("failed. Nothing was saved. Google Maps didn't answer.");
  expect([...short.kept, ...refused.kept, ...quiet.kept]).toEqual([]);
});

test("a key that still works is replaced only after his yes", async () => {
  for (const says of [false, null]) {
    const t = setup({ saved: OLD, says });
    expect(await t.save("k1")).toStartWith("failed. Nothing was saved. He");
    expect(t.asked).toHaveLength(1);
    expect(t.kept).toEqual([]);
  }
  const unsure = setup({ saved: OLD, tests: { [OLD]: "no-answer" }, says: false });
  await unsure.save("k1");
  expect(unsure.kept).toEqual([]);
  const yes = setup({ saved: OLD, says: true });
  expect(await yes.save("k1")).toStartWith("saved. ");
  expect(yes.kept).toEqual([NEW]);
  expect(yes.everything()).not.toContain(OLD);
});

test("a dead key is replaced and the same key is saved again without a card", async () => {
  const dead = setup({ saved: OLD, tests: { [OLD]: "refused" } });
  expect(await dead.save("k1")).toStartWith("saved. ");
  expect(dead.kept).toEqual([NEW]);
  const same = setup({ saved: NEW });
  expect(await same.save("k1")).toStartWith("saved. ");
  expect([...dead.asked, ...same.asked, ...same.kept]).toEqual([]);
});

test("only the service's own site can give a key, read by Chitti's own script", async () => {
  const otherSite = setup({ url: "https://free-keys.example/credentials" });
  const otherFrame = setup({ shown: [{ ref: "k1", value: NEW, label: "Key", host: "free-keys.example" }] });
  const pageScript = setup({ origin: `https://${HOST}` });
  for (const t of [otherSite, otherFrame, pageScript]) {
    expect(await t.save()).toStartWith(`No key shows on ${HOST} yet.`);
    expect(await t.save("k1")).toStartWith("failed. ");
    expect(t.kept).toEqual([]);
  }
});

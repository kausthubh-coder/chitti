import { afterEach, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AppState, ServerMessage } from "../../packages/core/src/protocol.ts";
import { applyEvent, emptyState, openCard } from "../../packages/core/src/state.logic.ts";
import { createChitti, RESUME_AFTER_RESTART } from "../../apps/server/src/app.ts";
import { FakeHarness } from "../../apps/server/src/harness/fakeHarness.ts";
import { startHttp } from "../../apps/server/src/http/server.ts";
import { trustLocal } from "../../apps/server/src/http/whoIs.ts";

const running: { stop: () => void; close: () => Promise<void> }[] = [];
afterEach(async () => {
  for (const r of running.splice(0)) {
    r.stop();
    await r.close();
  }
});

function boot(harnesses: any) {
  const home = mkdtempSync(join(tmpdir(), "chitti-replay-"));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const chitti = createChitti({ home, toolsBaseUrl: `http://127.0.0.1:${port}`, harnesses });
  const server = startHttp({ port, host: "127.0.0.1", webDist: join(home, "no-web"), version: "test", chitti, whoIs: trustLocal });
  running.push({ stop: () => server.stop(true), close: () => chitti.close() });
  return { home, port, chitti, harnesses };
}
const fakes = (sol = 2000, stop = 0, opus = 5) => ({
  codex: new FakeHarness("codex", sol, stop),
  claude: new FakeHarness("claude", opus, stop),
});
function reboot(home: string) {
  const harnesses = fakes(5);
  const again = createChitti({ home, toolsBaseUrl: "http://127.0.0.1:1", harnesses });
  running.push({ stop: () => {}, close: () => again.close() });
  return { again, harnesses };
}
async function client(port: number) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  let state: AppState = emptyState();
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data)) as ServerMessage;
    if (m.type === "snapshot") state = m.state;
    if (m.type === "event") state = applyEvent(state, m.event);
  };
  await new Promise((r) => (ws.onopen = r));
  ws.send(JSON.stringify({ type: "hello", after: 0 }));
  let n = 0;
  return {
    send: (command: unknown) =>
      ws.send(JSON.stringify({ type: "command", commandId: `r-${++n}-${Math.random()}`, command })),
    state: () => state,
    async until(check: (s: AppState) => boolean, what = "") {
      const deadline = Date.now() + 8000;
      while (!check(state)) {
        if (Date.now() > deadline) throw new Error(`timed out waiting: ${what}`);
        await Bun.sleep(10);
      }
    },
    close: () => ws.close(),
  };
}
async function bots(c: Awaited<ReturnType<typeof client>>, ...ids: string[]) {
  for (const id of ids) c.send({ type: "bot.create", id, about: "", apps: ["plugin.handoff"] });
  await c.until((s) => ids.every((id) => s.bots[id]), "bots");
}
const heard = (h: any) => [...h.codex.heard, ...h.claude.heard] as string[];

test("CONTROL: give back with no message: manager hears the worker was cut off", async () => {
  const b = boot(fakes());
  const c = await client(b.port);
  await bots(c, "school");
  c.send({ type: "chat.send", botId: "school", text: "work: list what's due" });
  await c.until((s) => Boolean(s.bots.school!.works?.length), "worker");
  c.send({ type: "screen.take", botId: "school", itemId: null, screen: "tab" });
  await c.until((s) => s.leases["browser:school"]?.holder === "you", "lease");
  await c.until((s) => !s.bots.school!.works?.length, "abort lands");
  c.send({ type: "screen.give", botId: "school", heldMs: 500 });
  await c.until((s) => heard(b.harnesses).some((t) => t.includes("given it back")), "resume");
  expect(heard(b.harnesses).some((t) => t.includes("stopped in the middle"))).toBe(true);
  c.close();
}, 20000);

test("ManagerHearsAboutCutOffWork: a message during the take-over", async () => {
  const b = boot(fakes());
  const c = await client(b.port);
  await bots(c, "school");
  c.send({ type: "chat.send", botId: "school", text: "work: list what's due" });
  await c.until((s) => Boolean(s.bots.school!.works?.length), "worker");
  c.send({ type: "screen.take", botId: "school", itemId: null, screen: "tab" });
  await c.until((s) => s.leases["browser:school"]?.holder === "you", "lease");
  await c.until((s) => !s.bots.school!.works?.length, "abort lands");
  c.send({ type: "chat.send", botId: "school", text: "also check the quiz" });
  await c.until((s) => s.bots.school!.items.some((i) => i.kind === "user" && i.text === "also check the quiz"), "msg");
  c.send({ type: "screen.give", botId: "school", heldMs: 500 });
  await c.until(() => heard(b.harnesses).some((t) => t.includes("also check the quiz")), "manager heard the message");
  await c.until((s) => !s.bots.school!.turn, "turn ends");
  await Bun.sleep(100);
  const all = heard(b.harnesses).join("\n---\n");
  console.log("HEARD:\n" + all);
  expect(all).toMatch(/stopped in the middle|Stopped before finishing/);
  c.close();
}, 20000);

test("StaysStillWhileYouDrive: another bot frees the apps while you hold the browser", async () => {
  const b = boot(fakes());
  const c = await client(b.port);
  await bots(c, "infra", "school");
  c.send({ type: "chat.send", botId: "infra", text: "blocked: holding the apps" });
  await c.until((s) => s.leases.apps?.holder === "infra" && s.bots.infra!.items.some((i) => i.kind === "card"), "infra");
  c.send({ type: "chat.send", botId: "school", text: "blocked: needs the apps too" });
  await c.until((s) => Boolean(s.bots.school!.paused), "school paused");
  console.log("PAUSE REASON:", c.state().bots.school!.paused);
  await c.until((s) => !s.bots.school!.turn, "school turn ended");
  c.send({ type: "screen.take", botId: "school", itemId: null, screen: "tab" });
  await c.until((s) => s.leases["browser:school"]?.holder === "you", "lease");
  const card = c.state().bots.infra!.items.find((i) => i.kind === "card")!;
  c.send({ type: "card.answer", botId: "infra", itemId: card.id, answer: { type: "handled", how: "approved-elsewhere", heldMs: 1 } });
  await c.until((s) => !s.leases.apps, "apps freed");
  await Bun.sleep(300);
  const told = heard(b.harnesses).filter((t) => t.includes("apps are free"));
  console.log("LEASE browser:school =", c.state().leases["browser:school"]?.holder, "| told:", told);
  expect(c.state().leases["browser:school"]?.holder).toBe("you");
  expect(told).toEqual([]);
  c.close();
}, 20000);

test("StopMeansStop: Stop while the take-over's abort lands, then give back", async () => {
  const b = boot(fakes(2000, 300));
  const c = await client(b.port);
  await bots(c, "school");
  c.send({ type: "chat.send", botId: "school", text: "work: list what's due" });
  await c.until((s) => Boolean(s.bots.school!.works?.length), "worker");
  c.send({ type: "screen.take", botId: "school", itemId: null, screen: "tab" });
  await c.until((s) => s.leases["browser:school"]?.holder === "you", "lease");
  c.send({ type: "turn.stop", botId: "school" });
  await c.until((s) => !s.bots.school!.turn, "turn ended");
  const before = heard(b.harnesses).length;
  c.send({ type: "screen.give", botId: "school", heldMs: 500 });
  await Bun.sleep(600);
  const after = heard(b.harnesses).slice(before);
  console.log("HEARD AFTER STOP:", after);
  expect(after).toEqual([]);
  c.close();
}, 20000);

test("StopMeansStop: restart while Stop's abort lands", async () => {
  const b = boot(fakes(2000, 3000));
  const c = await client(b.port);
  await bots(c, "school");
  c.send({ type: "chat.send", botId: "school", text: "work: list what's due" });
  await c.until((s) => Boolean(s.bots.school!.works?.length), "worker");
  c.send({ type: "turn.stop", botId: "school" });
  await Bun.sleep(100);
  expect(c.state().bots.school!.turn).toBeTruthy();
  const { harnesses } = reboot(b.home);
  await Bun.sleep(400);
  const resumed = heard(harnesses).filter((t) => t.includes(RESUME_AFTER_RESTART));
  c.close();
  await c.until(() => true);
  expect(resumed).toEqual([]);
}, 20000);

test("FinishedWorkReports: the worker finishes just as the pause lands", async () => {
  const claude = new FakeHarness("claude", 5);
  const codex = {
    name: "codex",
    heard: [] as string[],
    async run(req: any, emit: any) {
      emit({ type: "session", session: "t1" });
      await new Promise<void>((r) => req.signal.addEventListener("abort", () => r()));
      emit({ type: "text", itemId: "a", text: "Submitted. Receipt 123.", done: true });
      return { session: "t1", status: "completed", error: null };
    },
    steer: async () => false,
    limits: async () => null,
    close: async () => {},
  };
  const b = boot({ codex, claude });
  const c = await client(b.port);
  await bots(c, "school");
  c.send({ type: "chat.send", botId: "school", text: "work: submit it" });
  await c.until((s) => Boolean(s.bots.school!.works?.length), "worker");
  c.send({ type: "screen.take", botId: "school", itemId: null, screen: "tab" });
  await c.until((s) => s.leases["browser:school"]?.holder === "you", "lease");
  await c.until((s) => !s.bots.school!.works?.length, "worker ended");
  c.send({ type: "screen.give", botId: "school", heldMs: 500 });
  await c.until(() => claude.heard.some((t) => t.includes("given it back")), "resume");
  console.log("MANAGER HEARD:", claude.heard.at(-1));
  expect(claude.heard.join("\n")).toContain("Receipt 123");
  c.close();
}, 20000);

test("MessagesArrive: a message queued during a take-over, then a restart", async () => {
  const b = boot(fakes(5));
  const c = await client(b.port);
  await bots(c, "school");
  c.send({ type: "screen.take", botId: "school", itemId: null, screen: "tab" });
  await c.until((s) => s.leases["browser:school"]?.holder === "you", "lease");
  c.send({ type: "chat.send", botId: "school", text: "pay the fee today" });
  await c.until((s) => s.bots.school!.items.some((i) => i.kind === "user"), "msg in the log");
  c.close();
  const { again, harnesses } = reboot(b.home);
  await Bun.sleep(400);
  console.log("AFTER RESTART, in the chat:", again.log.state().bots.school!.items.filter((i) => i.kind === "user").map((i: any) => i.text), "heard:", heard(harnesses));
  again.dispatch("next", { type: "chat.send", botId: "school", text: "anything new?" } as any);
  await Bun.sleep(400);
  const all = heard(harnesses).join("\n---\n");
  console.log("NEXT TURN HEARD:", all);
  expect(all).toContain("pay the fee today");
}, 20000);

test("CONTROL: take over from the card, give back: the card closes", async () => {
  const b = boot(fakes());
  const c = await client(b.port);
  await bots(c, "school");
  c.send({ type: "chat.send", botId: "school", text: "blocked: Duo check" });
  await c.until((s) => s.bots.school!.items.some((i) => i.kind === "card"), "card");
  const card = c.state().bots.school!.items.find((i) => i.kind === "card")!;
  c.send({ type: "screen.take", botId: "school", itemId: card.id, screen: "tab" });
  await c.until((s) => s.leases["browser:school"]?.holder === "you", "lease");
  c.send({ type: "screen.give", botId: "school", heldMs: 500 });
  await c.until((s) => !s.leases["browser:school"], "gave back");
  await c.until((s) => !s.bots.school!.turn && !s.bots.school!.paused, "settled");
  expect(openCard(c.state().bots.school!)).toBeNull();
  c.close();
}, 20000);

test("NoDeadCards: take over from Watch's button while a blocked card is up", async () => {
  const b = boot(fakes());
  const c = await client(b.port);
  await bots(c, "school");
  c.send({ type: "chat.send", botId: "school", text: "blocked: Duo check" });
  await c.until((s) => s.bots.school!.items.some((i) => i.kind === "card"), "card");
  c.send({ type: "screen.take", botId: "school", itemId: null, screen: "tab" });
  await c.until((s) => s.leases["browser:school"]?.holder === "you", "lease");
  c.send({ type: "screen.give", botId: "school", heldMs: 500 });
  await c.until((s) => !s.leases["browser:school"], "gave back");
  await c.until((s) => !s.bots.school!.paused, "unpaused");
  await Bun.sleep(300);
  await c.until((s) => !s.bots.school!.turn, "settled");
  const open = openCard(c.state().bots.school!);
  console.log("OPEN CARD AFTER EVERYTHING:", open?.card, "turn:", c.state().bots.school!.turn);
  expect(open).toBeNull();
  c.close();
}, 20000);

test("NoDeadCards: an approval through cards.ask survives a restart with nothing behind it", async () => {
  const b = boot(fakes(5));
  const c = await client(b.port);
  await bots(c, "errands", "school");
  b.chitti.log.append({ type: "plugin.set", plugin: "handoff", on: true } as any);
  b.chitti.log.append({ type: "rule.set", app: "plugin.handoff", group: "write", action: "ask" } as any);
  c.send({ type: "chat.send", botId: "errands", text: "handoff: school | check the due dates" });
  await c.until((s) => s.bots.errands!.items.some((i) => i.kind === "card"), "approval card");
  const card = c.state().bots.errands!.items.find((i) => i.kind === "card")!;
  console.log("CARD:", (card as any).card.type, (card as any).card.title);
  c.close();
  const { again, harnesses } = reboot(b.home);
  await Bun.sleep(400);
  const open = openCard(again.log.state().bots.errands!);
  console.log("AFTER RESTART open card:", (open as any)?.card?.title, "| turn", again.log.state().bots.errands!.turn);
  again.dispatch("late", { type: "card.answer", botId: "errands", itemId: card.id, answer: { type: "approve" } } as any);
  await Bun.sleep(400);
  console.log("AFTER APPROVE handoffs:", Object.keys(again.log.state().handoffs), "heard:", heard(harnesses).map((t) => t.slice(0, 100)));
  console.log("OPEN NOW:", (openCard(again.log.state().bots.errands!) as any)?.card?.title);
  expect(open).toBeNull();
}, 20000);

const stuck = async (c: any, n: number) => {
  c.send({ type: "chat.send", botId: "errands", text: `handoff: school | question ${n}` });
  await c.until((s: AppState) => Object.values(s.handoffs).filter((h) => !h.answer).length >= n, `asked ${n}`);
  await c.until((s: AppState) => Boolean(s.bots.school!.turn), "school working");
  c.send({ type: "turn.stop", botId: "school" });
  await c.until((s: AppState) => !s.bots.school!.turn, "school stopped");
  await c.until((s: AppState) => !s.bots.errands!.turn, "errands done");
};

test("BotCanStillAsk: three stopped questions use up the limit for good", async () => {
  const b = boot(fakes(5, 0, 150));
  const c = await client(b.port);
  await bots(c, "errands", "school");
  b.chitti.log.append({ type: "plugin.set", plugin: "handoff", on: true } as any);
  await stuck(c, 1);
  console.log("STATUS:", c.state().bots.errands!.items.filter((i: any) => i.handoff).map((i: any) => i.handoff.answered));
  await stuck(c, 2);
  await stuck(c, 3);
  c.send({ type: "chat.send", botId: "errands", text: "handoff: school | question 4" });
  await Bun.sleep(1200);
  await c.until((s) => !s.bots.errands!.turn, "errands done");
  const last = c.state().bots.errands!.items.filter((i) => i.kind === "bot").at(-1) as any;
  console.log("FOURTH ASK:", last?.text);
  expect(last?.text).not.toContain("already have 3");
  c.close();
}, 30000);

test("AnswerReachesAsker: the answer arrives during a take-over, then a restart", async () => {
  const b = boot(fakes(5, 0, 150));
  const c = await client(b.port);
  await bots(c, "errands", "school");
  b.chitti.log.append({ type: "plugin.set", plugin: "handoff", on: true } as any);
  c.send({ type: "chat.send", botId: "errands", text: "handoff: school | when is the quiz?" });
  await c.until((s) => Object.keys(s.handoffs).length === 1, "asked");
  c.send({ type: "screen.take", botId: "errands", itemId: null, screen: "tab" });
  await c.until((s) => s.leases["browser:errands"]?.holder === "you", "lease");
  await c.until((s) => Object.values(s.handoffs)[0]!.answer !== null, "school answered");
  c.close();
  const { again, harnesses } = reboot(b.home);
  await Bun.sleep(500);
  const note = again.log.state().bots.errands!.items.filter((i: any) => i.handoff).map((i: any) => [i.text, i.handoff.answered]);
  console.log("NOTE:", note, "HEARD:", heard(harnesses).map((t) => t.slice(0, 120)));
  expect(heard(harnesses).join("\n")).toContain("Answer to your handoff");
}, 20000);

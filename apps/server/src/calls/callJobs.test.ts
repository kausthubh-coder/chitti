import { afterEach, expect, test } from "bun:test";
import type { FakeHarness } from "../harness/fakeHarness.ts";
import {
  boot,
  calling,
  callOf,
  closeAll,
  extensionEmail,
  post,
  says,
  settle,
  solAsks,
  until,
  withBot,
} from "./callAppFixture.ts";
import { phoneOn } from "./callFixture.ts";
import type { FakeVoice } from "./fakeVoice.ts";
import type { JobKind } from "./jobs.logic.ts";

const releases: (() => void)[] = [];
afterEach(async () => {
  for (const release of releases.splice(0)) release();
  await closeAll();
});

function slowHelpers(harness: FakeHarness) {
  const gates = new Map<string, ReturnType<typeof Promise.withResolvers<void>>>();
  let open = false;
  releases.push(() => {
    open = true;
    for (const gate of gates.values()) gate.resolve();
  });
  const gateFor = (task: string) => {
    if (!gates.has(task)) gates.set(task, Promise.withResolvers<void>());
    if (open) gates.get(task)!.resolve();
    return gates.get(task)!;
  };
  const run = harness.run.bind(harness);
  harness.run = async (request, emit) => {
    const stopped = new Promise<void>((done) => request.signal.addEventListener("abort", () => done()));
    await Promise.race([gateFor(request.text).promise, stopped]);
    return run(request, emit);
  };
  return {
    finish: (task: string) => {
      gateFor(task).resolve();
      for (const [text, gate] of gates) if (text.includes(task)) gate.resolve();
    },
  };
}

async function twoJobs() {
  const app = boot();
  const helpers = slowHelpers(app.harnesses.codex);
  const c = await withBot(app.port);
  const { callId, phone } = await calling(app.port, app.voice);
  const asks = async (words: string, jobs: string[], kind: JobKind) => {
    await says(app.voice, phone, words);
    app.voice.emit({ type: "handoff", request: words, jobs, kind });
  };
  await asks("split: check the lab report | book the airport taxi", ["lab report", "airport taxi"], "new");
  await c.until((s) => s.bots.school!.works?.length === 2);
  const working = () => (c.state().bots.school!.works ?? []).map(({ task }) => task);
  const board = () => app.voice.notes.findLast((note) => note.startsWith("Your work right now")) ?? "";
  return { ...app, c, callId, phone, helpers, asks, working, board };
}

const saidAbout = (voice: FakeVoice, words: string) => voice.said.filter((line) => line.includes(words));

test("two jobs run at once, and the voice always has a true line for each", async () => {
  const { voice, helpers, board, c } = await twoJobs();
  await until(() => board().match(/you're working on it, no result yet/g)?.length === 2, "both jobs on the board");
  expect(board()).not.toMatch(/helper|worker|manager|handed off/i);
  helpers.finish("check the lab report");
  await until(() => saidAbout(voice, "Got it: check the lab report").length === 1, "the first result");
  await until(() => !board().includes("lab report:") && board().includes("airport taxi"), "the other job alone");
  helpers.finish("book the airport taxi");
  await until(() => saidAbout(voice, "Got it: book the airport taxi").length === 1, "the second result");
  await c.until((s) => !s.bots.school!.turn);
  await until(() => voice.notes.at(-1) === "Nothing you started on this call is running now.", "an empty board");
}, 15_000);

test("a job he calls off is stopped, the voice says so only once it has, and the other job goes on", async () => {
  const { voice, helpers, asks, working, c, harnesses } = await twoJobs();
  const before = harnesses.claude.heard.length;
  await asks("Never mind the taxi.", ["airport taxi"], "stop");
  expect(saidAbout(voice, "Stopped")).toEqual([]);
  await c.until(() => working().join() === "check the lab report");
  await until(() => saidAbout(voice, "Stopped").length === 1, "the word that it stopped");
  expect(saidAbout(voice, "Stopped")).toEqual(["Stopped. No more work on airport taxi."]);
  helpers.finish("check the lab report");
  await until(() => saidAbout(voice, "Got it: check the lab report").length === 1, "the other result");
  expect(saidAbout(voice, "Got it: book the airport taxi")).toEqual([]);
  expect(harnesses.claude.heard.slice(before).filter((text) => text.includes("Never mind"))).toEqual([]);
  expect(
    c
      .state()
      .bots.school!.items.filter((i) => i.kind === "user")
      .at(-1),
  ).toMatchObject({
    text: "Never mind the taxi.",
  });
}, 15_000);

test("a stop by voice never answers a card", async () => {
  const { port, chitti, asks, working, c } = await twoJobs();
  void solAsks(port, chitti, "school", {
    action: "send",
    title: "Send the email?",
    details: [{ label: "To", value: "Lee" }],
    site: "https://mail.example.test",
  });
  await c.until((s) => Object.values(s.cards).some((card) => card.status === "open"));
  await asks("Stop the taxi.", ["airport taxi"], "stop");
  await c.until(() => working().join() === "check the lab report");
  await settle(300);
  expect(Object.values(c.state().cards).map(({ status }) => status)).toEqual(["open"]);
}, 15_000);

test("a stop that could mean either job goes to the manager in his own words", async () => {
  const { asks, working, harnesses } = await twoJobs();
  await asks("Stop that one.", ["errand"], "stop");
  await until(() => harnesses.claude.heard.some((text) => text.includes("Stop that one.")), "the manager to read it");
  expect(working()).toHaveLength(2);
}, 15_000);

test("work still running when he hangs up finishes, and its result lands in chat", async () => {
  const { voice, phone, callId, helpers, c } = await twoJobs();
  c.send({ type: "call.end", botId: "school", callId });
  await phone.closed;
  const said = voice.said.length;
  helpers.finish("check the lab report");
  helpers.finish("book the airport taxi");
  await c.until((s) => !s.bots.school!.turn && !s.bots.school!.works?.length);
  const chat = c
    .state()
    .bots.school!.items.flatMap((i) => (i.kind === "bot" ? [i.text] : []))
    .join("\n");
  expect(chat).toContain("Got it: check the lab report");
  expect(chat).toContain("Got it: book the airport taxi");
  expect(voice.said).toHaveLength(said);
  expect(callOf(c.state(), "school").status).toBe("ended");
}, 15_000);

test("after an update the call still knows its jobs, and one can be called off by voice", async () => {
  const before = await twoJobs();
  let helpers = before.helpers;
  const next = await before.restart({
    forAnUpdate: true,
    prepare: ({ codex }) => {
      helpers = slowHelpers(codex);
    },
  });
  const { voice, chitti } = next;
  const phone = await phoneOn(next.port, before.callId);
  await until(() => voice.said.length > 0 && phone.state() === "thinking", "the voice after the update");
  const works = () => (chitti.log.state().bots.school!.works ?? []).map(({ task }) => task);
  expect(works()).toHaveLength(2);
  const prompt = voice.briefs.at(-1)!.prompt;
  expect(prompt).toContain("check the lab report: you're working on it, no result yet.");
  expect(prompt).toContain("book the airport taxi: you're working on it, no result yet.");
  await says(voice, phone, "Cancel the taxi.");
  voice.emit({ type: "handoff", request: "Cancel the taxi.", jobs: ["airport taxi"], kind: "stop" });
  await until(() => saidAbout(voice, "Stopped. No more work on").length === 1, "the word that it stopped");
  expect(works()).toEqual(["check the lab report"]);
  helpers.finish("check the lab report");
  await until(() => saidAbout(voice, "check the lab report").length === 1, "the other result");
}, 20_000);

test("a voice that says its own opening line is heard once, even when his device joins after it started", async () => {
  const { port, voice } = boot();
  voice.saysOpener = true;
  await withBot(port);
  const { body } = await post(port, "/api/calls", { botId: "school" });
  await settle(150);
  const phone = await phoneOn(port, String(body.callId));
  await until(() => phone.audio > 0, "the greeting");
  await until(() => phone.state() === "listening", "the end of the greeting");
  expect(voice.briefs[0]!.opener).toBe("Hey, it's school.");
  expect(voice.said).toEqual([]);
});

test("how far a long job is reaches the voice as it changes, from the same count his bot answers with", async () => {
  const { port, chitti, voice } = boot();
  await withBot(port);
  const tool = (name: string, args: object) => solAsks(port, chitti, "school", args, name, "manager");
  const count = async () => {
    const { result } = await tool("work_status", {});
    const [{ title, standing }] = JSON.parse(result.content[0].text).lists;
    return `${title}: ${standing}`;
  };
  const items = ["Serval", "Goaly", "Ibotta", "FUTO", "Kira"];
  await tool("job_list", { title: "Applications", verb: "sent", items, now: "Serval" });
  await calling(port, voice);
  const told = () => voice.notes.at(-1)?.replace(/^.*how it's going: /, "");
  await until(() => told()?.includes("0 of 5 sent. On Serval now."), "the count when the call starts");
  expect(told()).toBe(await count());

  await tool("job_list", { done: { item: "Serval", proof: "Thanks page" }, now: "Goaly" });
  await until(() => told()?.includes("1 of 5 sent. On Goaly now."), "the new count");
  expect(told()).toBe(await count());

  void solAsks(port, chitti, "school", extensionEmail("Send to Goaly?"), "confirm_action", "manager");
  await until(() => told()?.includes("Waiting for him: Goaly."), "the item that waits for him");
  expect(told()).toBe(await count());
}, 15_000);

async function onACall(before: [title: string, brief: string][] = []) {
  const app = boot();
  const { claude, codex } = app.harnesses;
  slowHelpers(codex);
  const heard: string[] = [];
  claude.run = async ({ text }, emit) => {
    heard.push(text);
    emit({ type: "session", session: "quiet-manager" });
    emit({ type: "accepted" });
    return { session: "quiet-manager", status: "completed", error: null };
  };
  const c = await withBot(app.port);
  const starts = async (label: string, brief: string) => {
    await solAsks(app.port, app.chitti, "school", { label, brief }, "work", "manager");
    await c.until((s) => Boolean(s.bots.school!.works?.some((work) => work.label === label)));
  };
  for (const [title, brief] of before) await starts(title, brief);
  const { phone } = await calling(app.port, app.voice);
  const asks = async (words: string, jobs: string[], kind: JobKind) => {
    await says(app.voice, phone, words);
    app.voice.emit({ type: "handoff", request: words, jobs, kind });
  };
  const managerHears = (words: string) =>
    until(() => heard.some((text) => text.includes(words)), `the manager to hear "${words}"`);
  const running = () => (c.state().bots.school!.works ?? []).map(({ label }) => label);
  return { ...app, c, starts, asks, managerHears, running };
}

const TAXI = "Book a taxi to the airport for 9, after his lab ends.";

test("a stop ends the helper on that job, not another whose brief shares a word with it", async () => {
  const { voice, c, starts, asks, managerHears, running } = await onACall();
  await asks("Look at my lab report and get me a taxi.", ["lab report", "airport taxi"], "new");
  await managerHears("Look at my lab report");
  await starts("Taxi ride", TAXI);
  await starts("Report date", "Check the date of the lab report.");
  await asks("Stop the lab report.", ["lab report"], "stop");
  await until(() => saidAbout(voice, "Stopped").length === 1, "the word that it stopped");
  expect(saidAbout(voice, "Stopped")).toEqual(["Stopped. No more work on lab report."]);
  await c.until(() => running().length === 1);
  expect(running()).toEqual(["Taxi ride"]);
}, 15_000);

test("a stop never ends a helper that was already on something like it before the call", async () => {
  const { voice, c, starts, asks, managerHears, running } = await onACall([["Serval application", "Apply to Serval"]]);
  await asks("Apply to Goaly too.", ["Goaly application"], "new");
  await managerHears("Apply to Goaly too.");
  await starts("Goaly application", "Apply to Goaly");
  await asks("Stop the Goaly one.", ["Goaly application"], "stop");
  await until(() => saidAbout(voice, "Stopped").length === 1, "the word that it stopped");
  await c.until(() => running().length === 1);
  expect(running()).toEqual(["Serval application"]);
}, 15_000);

test("a job with no helper yet is stopped by the manager, though another helper's brief mentions it", async () => {
  const { voice, starts, asks, managerHears, running } = await onACall();
  await asks("Look at my lab report and get me a taxi.", ["lab report", "airport taxi"], "new");
  await managerHears("Look at my lab report");
  await starts("Taxi ride", "Book a taxi to the airport for when the lab report is in.");
  await asks("Stop the lab report.", ["lab report"], "stop");
  await managerHears("Stop the lab report.");
  expect(running()).toEqual(["Taxi ride"]);
  expect(saidAbout(voice, "Stopped")).toEqual([]);
}, 15_000);

test("two jobs whose names share a word stay two jobs", async () => {
  const { voice, starts, asks, managerHears, running } = await onACall();
  await asks("Apply to Serval.", ["Serval application"], "new");
  await managerHears("Apply to Serval.");
  await starts("Serval application", "Apply to Serval");
  await asks("Apply to Goaly too.", ["Goaly application"], "new");
  await managerHears("Apply to Goaly too.");
  await asks("Stop the Goaly one.", ["Goaly application"], "stop");
  await managerHears("Stop the Goaly one.");
  expect(running()).toEqual(["Serval application"]);
  expect(saidAbout(voice, "Stopped")).toEqual([]);
}, 15_000);

async function crossedByAResult(saidTo: "assistant" | "other") {
  const app = await twoJobs();
  const { voice, phone, helpers, harnesses } = app;
  harnesses.claude.quickAnswer = harnesses.codex.quickAnswer = () =>
    JSON.stringify({ answersQuestion: false, saidTo, kind: "work", done: false });
  voice.soundMs = 1_000;
  helpers.finish("check the lab report");
  await until(
    () => saidAbout(voice, "Got it: check the lab report").length && phone.state() === "speaking",
    "the result",
  );
  await says(voice, phone, "Move my dentist visit to Friday.");
  const reached = () => harnesses.claude.heard.filter((text) => text.includes("\n\nMove my dentist visit to Friday."));
  return { ...app, reached };
}

test("a request he makes while a result is being said reaches the bot once, and he hears that it did", async () => {
  const { voice, reached, c, callId, phone } = await crossedByAResult("assistant");
  await until(() => reached().length === 1, "his request");
  expect(voice.said.filter((line) => line === "I got that, I'm on it.")).toHaveLength(1);
  c.send({ type: "call.end", botId: "school", callId });
  await phone.closed;
  await settle(300);
  expect(reached()).toHaveLength(1);
}, 20_000);

test("talk with someone near him while a result is being said starts nothing", async () => {
  const { voice, reached } = await crossedByAResult("other");
  await settle(5_000);
  expect(reached()).toEqual([]);
  expect(voice.said).not.toContain("I got that, I'm on it.");
}, 20_000);

test("a request he makes while a result is being said is kept when he hangs up at once", async () => {
  const { reached, c, callId, phone } = await crossedByAResult("assistant");
  c.send({ type: "call.end", botId: "school", callId });
  await phone.closed;
  await until(() => reached().length === 1, "his request after the call");
  expect(reached()[0]).toContain("He hung up right after these words");
}, 20_000);

test("a request still being judged when Chitti restarts reaches the bot once", async () => {
  const { reached, harnesses, restart } = await crossedByAResult("assistant");
  let judging = false;
  harnesses.claude.quick = harnesses.codex.quick = () => {
    judging = true;
    return new Promise(() => {});
  };
  await until(() => judging, "the small model to be asked");
  const next = await restart();
  const after = () =>
    next.harnesses.claude.heard.filter((text) => text.includes("\n\nMove my dentist visit to Friday."));
  await until(() => after().length + reached().length === 1, "his request after the restart");
  await settle(300);
  expect(after().length + reached().length).toBe(1);
}, 20_000);

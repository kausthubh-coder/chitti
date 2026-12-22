import { expect, onTestFinished, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { messageNotice, PRIVATE_MESSAGE } from "@chitti/core/notify.logic";
import { Command, type ModelSettings } from "@chitti/core/protocol";
import { createChitti } from "../app.ts";
import { FakeVoice } from "../calls/fakeVoice.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import { selectWorker } from "./crew.logic.ts";

const botId = "jarvis";
function fixture() {
  const home = mkdtempSync(join(tmpdir(), "chitti-unified-"));
  const voice = new FakeVoice();
  const claude = new FakeHarness("claude", 1);
  const codex = new FakeHarness("codex", 1);
  const boot = () =>
    createChitti({
      home,
      toolsBaseUrl: "http://127.0.0.1:1",
      voice,
      harnesses: { claude, codex },
    });
  let app = boot();
  const command = (cmd: Command, id = crypto.randomUUID()) => app.dispatch(id, Command.parse(cmd));
  command({ type: "bot.create", id: botId, apps: [], about: "" });
  const chat = (text: string, id?: ReturnType<typeof crypto.randomUUID>) =>
    command({ type: "chat.send", botId, text }, id);
  const models = (models: ModelSettings) => command({ type: "bot.update", botId, patch: { models } });
  async function tool(name: string, args: unknown, role: "worker" | "manager" = "manager") {
    const endpoint = app.gateway.endpoint(botId, role);
    const res = await app.gateway.handle(
      new Request(endpoint.url, {
        method: "POST",
        headers: { authorization: `Bearer ${endpoint.token}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
      }),
    );
    return ((await res.json()) as { result: { content: { text: string }[] } }).result.content[0]!.text;
  }
  async function idle() {
    for (let i = 0; i < 500 && app.runner.isRunning(botId); i++) await Bun.sleep(5);
    expect(app.runner.isRunning(botId)).toBe(false);
  }
  onTestFinished(async () => {
    await app.close();
    rmSync(home, { recursive: true, force: true });
  });
  return {
    home,
    app,
    chat,
    models,
    command,
    voice,
    claude,
    codex,
    tool,
    idle,
    restart: async () => {
      await app.close();
      app = boot();
      return app;
    },
  };
}

test("only the owner changes validated preferences, which survive replay and reset", async () => {
  const f = fixture();
  for (const models of [
    { manager: "sol" },
    { design: "sol" },
    { engineering: "sol" },
    { effort: "max" },
    { unknown: "astra" },
    { execution: "other" },
  ])
    expect(Command.safeParse({ type: "bot.update", botId, patch: { models } }).success).toBe(false);
  const models = { manager: "astra", effort: "medium", engineering: "astra", execution: "opus" } as const;
  expect(await f.tool("manage_chitti", { command: { type: "bot.update", botId, patch: { models } } })).toContain(
    "Only Kausthubh",
  );
  expect(f.app.log.state().bots.jarvis!.bot.models).toBeUndefined();
  expect(f.models(models).ok).toBe(true);
  const app = await f.restart();
  expect(app.log.state().bots.jarvis!.bot.models).toEqual(models);
  expect(app.runner.engineeringModel(botId)).toBe("astra");
  f.models({});
  expect(app.runner.engineeringModel(botId)).toBe("opus");
  expect((await f.restart()).log.state().bots.jarvis!.bot.models).toEqual({});
});

test("settings leave an active turn alone and resume both sessions with the intervening conversation", async () => {
  const f = fixture();
  const start = Promise.withResolvers<void>(),
    finish = Promise.withResolvers<void>();
  const claude = spyOn(f.claude, "run").mockImplementationOnce(async (_, emit) => {
    emit({ type: "session", session: "one" });
    start.resolve();
    await finish.promise;
    emit({ type: "text", itemId: "answer", text: "Monday at noon.", done: true });
    return { session: "one", status: "completed", error: null };
  });
  const codex = spyOn(f.codex, "run");
  f.chat("When is the meeting?");
  await start.promise;
  f.models({ manager: "astra", effort: "medium" });
  expect(claude.mock.calls[0]![0].signal.aborted).toBe(false);
  finish.resolve();
  await f.idle();
  f.chat("Who else is coming?");
  await f.idle();
  expect(codex.mock.calls[0]![0]).toMatchObject({ model: "astra", effort: "medium", session: null });
  expect(codex.mock.calls[0]![0].text).toContain("Monday at noon.");
  f.models({});
  f.chat("What time again?");
  await f.idle();
  expect(claude.mock.calls[1]![0].session).toBe("one");
  expect(claude.mock.calls[1]![0].text).toContain("Who else is coming?");
});

test("a switch of model hands over what the last session's tools returned, with secrets left out", async () => {
  const f = fixture();
  f.chat("Compare the two apartments");
  await f.idle();
  const session = f.app.log.state().bots.jarvis!.sessions.claude!.session;
  f.claude.past.set(session, [
    {
      at: Date.now(),
      tool: "browser_computer",
      input: '{"action":"look"}',
      text: "Unit 4B: $1,850. password: hunter2",
    },
  ]);
  f.models({ manager: "astra" });
  f.chat("Which is cheaper?");
  await f.idle();
  const record = f.codex.records[0]!;
  expect(record).toContain("Compare the two apartments");
  expect(record).toContain('returned "Unit 4B: $1,850.');
  expect(record).not.toContain("hunter2");
  expect(f.codex.instructions[0]).not.toContain("Compare the two apartments");
});

test("a resumed Claude session hears a changed assignment once, and after a restart its current instructions", async () => {
  const f = fixture();
  f.chat("Plan the week");
  await f.idle();
  f.app.log.append(
    { type: "work.started", botId, workId: "w1", task: "Read the syllabus", worker: "sol", harness: "codex" },
    { type: "work.ended", botId, workId: "w1", status: "completed", report: "Exam on May 4." },
  );
  f.chat("When is the exam?");
  await f.idle();
  f.chat("Thanks");
  await f.idle();
  expect(f.claude.records[1]).toContain("Exam on May 4.");
  expect(f.claude.records[1]).not.toContain("Your standing instructions");
  expect(f.claude.records[2]).toBe("");
  await f.restart();
  f.chat("And the quiz?");
  await f.idle();
  expect(f.claude.records[3]).toContain("Your standing instructions as they read now.");
  expect(f.claude.records[3]).toContain("Do the work yourself with your own tools");
  expect(f.claude.records[3]).toContain("Exam on May 4.");
});

test("a bot hears once what he told its coding thread, also when its session starts over", async () => {
  const f = fixture();
  const said = 'He wrote to it: Use "Goodbye", not "Farewell".';
  f.app.log.append({
    type: "t3.thread",
    thread: {
      id: "thread:notes",
      botId,
      title: "Add farewell()",
      project: "notes",
      status: "completed",
      waiting: false,
      pr: null,
      updatedAt: new Date().toISOString(),
      heSaid: [{ at: Date.now(), text: said }],
    },
  });
  f.chat("How is it going?");
  await f.idle();
  f.chat("Thanks");
  await f.idle();
  f.models({ manager: "astra" });
  f.chat("And now?");
  await f.idle();
  expect(f.claude.records[0]).toContain(said);
  expect(f.claude.records[1]).not.toContain(said);
  expect(f.codex.records[0]).toContain(said);
});

test("worker preferences respect explicit choices, capability, usage and outages", async () => {
  const f = fixture();
  f.models({ execution: "opus", design: "astra" });
  expect(await f.app.runner.work(botId, { task: "Sort notes", workType: "execution" })).toStartWith("Opus worker");
  expect(await f.app.runner.work(botId, { task: "Choose colors", workType: "design", independent: true })).toStartWith(
    "Astra worker",
  );
  f.models({});
  expect(f.app.log.state().bots.jarvis!.works?.map((w) => w.worker)).toEqual(["opus", "astra"]);
  await f.idle();
  const both = ["sol", "opus"] as const;
  const high = {
    claude: {
      harness: "claude",
      at: 0,
      blocked: false,
      windows: [{ id: "s", label: "s", usedPercent: 95, resetsAt: 55 }],
    },
  } as const;
  expect(
    selectWorker(
      both,
      undefined,
      "design",
      { claude: { ...high.claude, windows: [...high.claude.windows] } },
      1,
      "opus",
    ),
  ).toBe("astra");
  expect(selectWorker(both, "opus", "design", {}, 1, "astra")).toBe("opus");
  expect(selectWorker(["opus"], undefined, "engineering", {}, 1, "astra")).toBe("opus");
  expect(selectWorker(both, undefined, "judgment", {}, 1, "sol")).toBe("opus");
});

test("spoken questions, follow-ups and chat share one session and ignore duplicate transcripts and relay text", async () => {
  const f = fixture();
  const runs = spyOn(f.claude, "run");
  await f.app.call(botId, "offer");
  const speak = (text: string, id: string) => f.voice.emit("fake-thread-1", { type: "said", role: "you", text, id });
  speak("Hello", "hello");
  speak("When is practice?", "one");
  speak("When is practice?", "one");
  await f.voice.started[0]!.coordinate("Check practice");
  await f.idle();
  f.voice.emit("fake-thread-1", { type: "said", role: "bot", text: "Passing that along." });
  f.voice.emit("fake-thread-1", { type: "said", role: "bot", text: "On Friday." });
  const id = crypto.randomUUID();
  f.chat("What about swimming?", id);
  f.chat("What about swimming?", id);
  await f.idle();
  speak("And next week?", "two");
  await f.idle();
  expect(runs.mock.calls).toHaveLength(3);
  expect(runs.mock.calls.map(([r]) => r.session)).toEqual([null, "claude-session-1", "claude-session-1"]);
  expect(runs.mock.calls[1]![0].text).toContain("On Friday.");
  expect(runs.mock.calls[2]![0].text).toContain("What about swimming?");
  expect(JSON.stringify(f.app.log.state().bots.jarvis!.items)).not.toContain("Passing that along");
  expect(f.voice.started[0]!.prompt).not.toMatch(/manager|handoff|relay/i);
});

test("private speech never becomes a task or a saved value, and approvals go back to the conversation", async () => {
  const f = fixture();
  const runs = spyOn(f.claude, "run");
  await f.app.call(botId, "offer");
  const speak = (text: string) => f.voice.emit("fake-thread-1", { type: "said", role: "you", text });
  speak("My password is placeholder");
  expect(JSON.stringify(f.app.log.state().bots.jarvis!.items)).not.toContain("placeholder");
  expect(runs.mock.calls).toHaveLength(0);
  const ask = (title: string) =>
    f.tool(
      "confirm_action",
      {
        action: "send",
        title,
        details: [{ label: "To", value: "Example" }],
        site: "https://mail.example.test",
      },
      "worker",
    );
  await ask("Send the draft?");
  speak("Yes.");
  await f.idle();
  expect(runs.mock.calls).toHaveLength(1);
  expect(runs.mock.calls[0]![0].text).toContain("Send the draft?");
  expect(f.voice.notes.join(" ")).not.toMatch(/confirm_action|hand it back|placeholder/i);
  await ask("Send the reminder?");
  await ask("Send the invitation?");
  speak("Yes, go ahead.");
  await f.idle();
  expect(Object.values(f.app.log.state().cards).filter((c) => c.status === "open")).toHaveLength(2);
  expect(runs.mock.calls).toHaveLength(1);
});

for (const channel of ["typed", "spoken"] as const) {
  test(`NoStaleYes: a ${channel} correction interrupts a send and reaches the same manager once`, async () => {
    const f = fixture();
    const runs = spyOn(f.claude, "run");
    await f.app.call(botId, "offer");
    const say = (text: string, id: string) => f.voice.emit("fake-thread-1", { type: "said", role: "you", text, id });
    f.chat("Which guide is ready?");
    await f.idle();
    await f.tool("confirm_action", {
      action: "send",
      title: "Send the Juniper guide to Rowan?",
      details: [{ label: "To", value: "Rowan" }],
      preview: "The trail opens on Saturday.",
      site: "https://mail.example.test",
    });
    const card = Object.values(f.app.log.state().cards)[0]!;
    expect(card.status).toBe("open");
    expect(f.voice.notes.at(-1)).toContain("Do you approve it?");
    const correction = "Check the date first instead.";
    if (channel === "typed") f.chat(correction);
    else {
      say(correction, "correction");
      say(correction, "correction");
    }
    await f.idle();
    say("Yes.", "late");
    await f.idle();
    expect(f.app.log.state().cards[card.id]?.status).toBe("open");
    expect(runs.mock.calls.map(([r]) => r.session)).toEqual([null, "claude-session-1"]);
    expect(runs.mock.calls[1]![0].text).toContain(correction);
    expect(
      f.command({ type: "card.answer", botId, itemId: card.id, answer: { type: "approve" }, via: "call" }).ok,
    ).toBe(false);
    expect(f.app.log.state().cards[card.id]?.status).toBe("open");
    expect(f.command({ type: "card.answer", botId, itemId: card.id, answer: { type: "decline" }, via: "web" }).ok).toBe(
      true,
    );
    await f.idle();
    expect(runs.mock.calls[2]![0].text).toContain("Send the Juniper guide to Rowan?");
    expect(runs.mock.calls[2]![0].session).toBe("claude-session-1");
    expect(f.voice.notes.join(" ")).not.toMatch(/Juniper|Rowan|trail opens/);
    expect(f.voice.notes.at(-1)).toContain("A private update is in chat.");
    f.command({ type: "call.end", botId, callId: f.app.log.state().bots.jarvis!.call!.id });
    await f.idle();
    await f.app.call(botId, "offer");
    expect(f.voice.started).toHaveLength(2);
    expect(JSON.stringify(f.voice.started[1]!.context)).not.toMatch(/Juniper|Rowan|trail opens/);
  });
}

test("a typed answer to a private question stays in the manager session across the next spoken follow-up", async () => {
  const f = fixture();
  const runs = spyOn(f.claude, "run");
  await f.app.call(botId, "offer");
  await f.tool("ask_question", { question: "Which trail guide should Rowan receive?", options: ["Juniper", "Birch"] });
  const card = Object.values(f.app.log.state().cards)[0]!;
  f.chat("The Juniper guide, please.");
  await f.idle();
  expect(f.app.log.state().cards[card.id]!.status).toBe("answered");
  expect(runs.mock.calls[0]![0].text).toContain("Which trail guide should Rowan receive?");
  expect(runs.mock.calls[0]![0].text).toContain("The Juniper guide, please.");
  f.voice.emit("fake-thread-1", { type: "said", role: "you", text: "Is it ready?", id: "ready" });
  await f.idle();
  expect(runs.mock.calls.map(([r]) => r.session)).toEqual([null, "claude-session-1"]);
  expect(runs.mock.calls[1]![0].text).toContain("Is it ready?");
  expect(f.voice.notes.join(" ")).not.toMatch(/Rowan|Juniper|Birch|trail guide/);
  f.command({ type: "call.end", botId, callId: f.app.log.state().bots.jarvis!.call!.id });
  await f.idle();
  await f.app.call(botId, "offer");
  expect(f.voice.started).toHaveLength(2);
  expect(JSON.stringify(f.voice.started[1]!.context)).not.toMatch(/Rowan|Juniper|Birch|trail guide/);
});

test("declining phone access keeps the recipient in the private reply and out of the call and notification", async () => {
  const f = fixture();
  await f.app.call(botId, "offer");
  f.app.log.append({
    type: "device.registered",
    device: { id: "fixture", name: "Fixture", platform: "android", plugins: ["contacts"], pushToken: null, at: 1 },
  });
  await f.tool("phone_contacts", {
    action: "search",
    name: "Rowan",
    why: "Text Rowan the Juniper guide.",
    for_text: true,
  });
  const card = Object.values(f.app.log.state().cards)[0]!;
  expect(card.card.type).toBe("phone-access");
  expect(
    f.command({ type: "card.answer", botId, itemId: card.id, answer: { type: "access", decision: "no" }, via: "web" })
      .ok,
  ).toBe(true);
  await f.idle();
  expect(f.claude.heard).toHaveLength(1);
  expect(f.claude.heard[0]).toContain("look up Rowan");
  const state = f.app.log.state();
  const reply = state.bots.jarvis!.items.findLast((i) => i.kind === "bot")!;
  expect(messageNotice(state, botId, reply.id)?.body).toBe(PRIVATE_MESSAGE);
  expect(f.voice.notes.join(" ")).not.toMatch(/Juniper|Rowan/);
  expect(f.voice.notes.at(-1)).toContain("A private update is in chat.");
  expect(f.app.phone.pull("fixture")).toEqual([]);
});

test("NoStaleYes: speech before the cue is accepted cannot approve, and late delivery cannot rearm it", async () => {
  const f = fixture();
  const sent = Promise.withResolvers<void>();
  await f.app.call(botId, "offer");
  spyOn(f.voice, "note").mockImplementationOnce(() => sent.promise);
  await f.tool("confirm_action", {
    action: "send",
    title: "Send the Juniper guide?",
    site: "https://mail.example.test",
  });
  const card = Object.values(f.app.log.state().cards)[0]!;
  f.voice.emit("fake-thread-1", { type: "said", role: "you", text: "Yes", id: "too-soon" });
  sent.resolve();
  await Promise.resolve();
  f.voice.emit("fake-thread-1", { type: "said", role: "you", text: "Yes", id: "too-late" });
  await f.idle();
  expect(f.app.log.state().cards[card.id]?.status).toBe("open");
  expect(f.claude.heard).toEqual([]);
});

test("a correction starting with no cancels spoken eligibility without consuming the correction as a card answer", async () => {
  const f = fixture();
  await f.app.call(botId, "offer");
  await f.tool("confirm_action", {
    action: "send",
    title: "Send Rowan the guide?",
    site: "https://mail.example.test",
  });
  const card = Object.values(f.app.log.state().cards)[0]!;
  f.voice.emit("fake-thread-1", {
    type: "said",
    role: "you",
    text: "No, I'm talking about Jaal.",
    id: "other-project",
  });
  await f.idle();
  f.voice.emit("fake-thread-1", { type: "said", role: "you", text: "Yes", id: "late-yes" });
  await f.idle();
  expect(f.app.log.state().cards[card.id]?.status).toBe("open");
  expect(f.claude.heard).toHaveLength(1);
  expect(f.claude.heard[0]).toContain("No, I'm talking about Jaal.");
  expect(f.voice.notes.join(" ")).not.toContain("Rowan");
  f.voice.emit("fake-thread-1", { type: "said", role: "you", text: "Wait, what's in it?", id: "question" });
  await f.idle();
  expect(f.claude.heard).toHaveLength(2);
  expect(f.claude.heard[1]).toContain("Wait, what's in it?");
});

test("worker claims prevent overlapping assignments and release after the report", async () => {
  const f = fixture();
  const finish = Promise.withResolvers<void>();
  spyOn(f.codex, "run").mockImplementationOnce(async () => {
    await finish.promise;
    return { session: "first", status: "completed", error: null };
  });
  const first = {
    task: "Check the application",
    workType: "computer",
    independent: true,
    resources: ["Account:Example.com"],
  };
  try {
    expect(await f.tool("work", first)).toStartWith("Sol is on it");
    expect(await f.tool("work", first)).toContain("already");
    expect(await f.tool("work", { ...first, task: "Update the form", resources: ["account:example.com"] })).toContain(
      "sol",
    );
    expect(
      await f.tool("work", { ...first, task: "Compare opening hours", resources: ["account:other.test"] }),
    ).toStartWith("Sol 2");
    expect(f.app.log.ofTypes(["work.started"], 0)).toHaveLength(2);
  } finally {
    finish.resolve();
    await f.idle();
  }
  expect(await f.tool("work", first)).toStartWith("Sol is on it");
  await f.idle();
});

test("a failed assignment reaches the manager while a separate worker keeps going", async () => {
  const f = fixture();
  const pending = Promise.withResolvers<void>();
  const notice = Promise.withResolvers<string>();
  spyOn(f.codex, "run")
    .mockImplementationOnce(async () => {
      await pending.promise;
      return { status: "completed", session: "later", error: null };
    })
    .mockImplementationOnce(async () => ({ status: "failed", session: "now", error: "Page unavailable" }));
  spyOn(f.claude, "run").mockImplementationOnce(async (req) => {
    notice.resolve(req.text);
    return { status: "completed", session: "manager", error: null };
  });
  try {
    await f.tool("work", { task: "Read opening hours", model: "sol" });
    await f.tool("work", { task: "Check the site", model: "sol", independent: true });
    const report = await Promise.race([notice.promise, Bun.sleep(1500).then(() => "")]);
    expect(report).toContain("Page unavailable");
    expect(report).toContain("Still working: sol");
  } finally {
    pending.resolve();
    await f.idle();
  }
  expect(f.app.log.ofTypes(["work.ended"], 0)).toContainEqual(
    expect.objectContaining({ status: "failed", error: "Page unavailable" }),
  );
  const status = JSON.parse(await f.tool("work_status", {}));
  expect(status.assignments).toContainEqual(
    expect.objectContaining({ brief: "Check the site", status: "failed", error: "Page unavailable" }),
  );
});

test("the Astra manager and a named helper pick up their own threads after a restart", async () => {
  const f = fixture();
  f.models({ manager: "astra" });
  f.chat("Plan the lab week");
  await f.idle();
  const manager = f.app.log.state().bots.jarvis!.threads?.manager?.sessions.codex;
  expect(manager).toStartWith("codex-session-");
  expect(await f.tool("work", { task: "Draft the lab notes", model: "opus" })).toStartWith("Opus worker is on it");
  await f.idle();
  const helper = f.app.log.state().bots.jarvis!.threads?.opus?.sessions.claude;
  expect(helper).toStartWith("claude-session-");
  const app = await f.restart();
  expect(app.log.state().bots.jarvis!.threads).toEqual({
    manager: { subscription: "codex", sessions: { codex: manager! } },
    opus: { subscription: "claude", sessions: { claude: helper! } },
  });
  const codex = spyOn(f.codex, "run");
  const claude = spyOn(f.claude, "run");
  f.chat("What's next?");
  await f.idle();
  expect(codex.mock.calls[0]![0].session).toBe(manager!);
  await f.tool("work", { worker: "opus", task: "Add the Friday lab" });
  await f.idle();
  expect(claude.mock.calls[0]![0].session).toBe(helper!);
  expect(claude.mock.calls[0]![0].text).toStartWith("Add the Friday lab");
});

test("the manager and worker get relevant old preferences even after other courses fill the prompt", async () => {
  const f = fixture();
  const text = "Keep my GPA off LinkedIn.";
  const add = (id: string, text: string, at: number, scope = botId, until?: number) =>
    f.app.log.append({
      type: "fact.added",
      fact: { id, scope, text, source: "you said it in chat", pinned: false, at, until },
    });
  add("profile", text, 1);
  add("other", "LinkedIn private rule", 2, "inbox");
  add("ended", "LinkedIn expired rule", 3, botId, 4);
  for (let i = 0; i < 220; i++) add(`course-${i}`, "Course reading ".repeat(26) + i, 5 + i);
  f.chat("Update my LinkedIn headline");
  await f.idle();
  expect(f.claude.heard[0]).toContain(text);
  f.chat("Draft a LinkedIn post");
  await f.idle();
  expect(f.claude.heard[1]).toContain(text);
  await f.app.runner.work(botId, { task: "Review the LinkedIn profile", workType: "computer" });
  await f.idle();
  expect(f.codex.heard[0]).toContain(text);
  for (const input of [...f.claude.heard, ...f.codex.heard]) expect(input).not.toMatch(/private rule|expired rule/);
});

test("OnlyCurrentRevisionReports: two corrections replace a late result without releasing either claim", async () => {
  const f = fixture();
  const started = Promise.withResolvers<AbortSignal>();
  const finish = Promise.withResolvers<void>();
  const calls = spyOn(f.codex, "run").mockImplementationOnce(async (request, emit) => {
    emit({ type: "session", session: "resume-file" });
    started.resolve(request.signal);
    await finish.promise;
    emit({ type: "text", itemId: "old", done: true, text: "First file is ready" });
    return { session: "resume-file", status: "completed", error: null };
  });
  spyOn(f.codex, "steer").mockResolvedValue(true);
  const work = (task: string, resources: string[], worker?: string) =>
    f.tool("work", { task, worker, resources, independent: true });
  await work("Review CV-one.pdf", ["account:jobs"]);
  const signal = await started.promise;
  const id = f.app.log.state().bots.jarvis!.works![0]!.id;
  try {
    await work("Use CV-two.pdf instead", ["form:apply"], "sol");
    await work("Check the second page only", [], "sol");
    expect(f.app.log.state().bots.jarvis!.works).toMatchObject([{ id, revision: 2, worker: "sol" }]);
    expect(await work("Check the profile", ["account:jobs"])).toContain("already");
    expect(await work("Check the form", ["FORM:APPLY"])).toContain("already");
    expect(await work("Use CV-two.pdf instead", [])).toContain("already");
    expect(await work("Check the closing date", ["site:calendar"])).toStartWith("Sol 2");
    expect(signal.aborted).toBe(true);
    expect(calls.mock.calls).toHaveLength(2);
  } finally {
    finish.resolve();
    await f.idle();
  }
  expect(f.app.log.state().bots.jarvis!.recentWork!.find((w) => w.id === id)?.report).not.toBe("First file is ready");
  const revised = calls.mock.calls[2]![0];
  expect(revised.session).toBe("resume-file");
  expect(revised.text).toContain(
    "Review CV-one.pdf\nUpdate: Use CV-two.pdf instead\nUpdate: Check the second page only",
  );
  const workDone = f.app.log.state().bots.jarvis!.recentWork!.filter((w) => w.id === id);
  expect(workDone).toMatchObject([{ revision: 2, status: "completed", report: expect.stringContaining("CV-two.pdf") }]);
  expect(f.claude.heard.join(" ")).not.toContain("First file is ready");
  expect(f.claude.heard.join(" ")).toContain("Check the closing date");
});

test("a change before session startup reaches the same worker even when the first attempt fails", async () => {
  const f = fixture();
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const calls = spyOn(f.codex, "run").mockImplementationOnce(async () => {
    started.resolve();
    await finish.promise;
    return { session: "", status: "failed", error: "503 unavailable" };
  });
  await f.tool("work", { task: "Read the schedule" });
  await started.promise;
  await f.tool("work", { worker: "sol", task: "Only Friday labs" });
  finish.resolve();
  await f.idle();
  expect(calls.mock.calls.map(([r]) => r.text)).toEqual([
    "Read the schedule",
    expect.stringContaining("Only Friday labs"),
  ]);
  expect(f.app.log.ofTypes(["work.ended"], 0)).toMatchObject([{ status: "completed" }]);
  expect(Object.keys(f.app.log.state().failedRuns ?? {})).toEqual([]);
});

test("a worker with a held report keeps its name for follow-ups while independent work starts", async () => {
  const f = fixture();
  const finish = Promise.withResolvers<void>();
  const first = Promise.withResolvers<void>();
  const calls = spyOn(f.codex, "run").mockImplementationOnce(async () => {
    first.resolve();
    await finish.promise;
    return { session: "slow", status: "completed", error: null };
  });
  await f.tool("work", { task: "Read timetable" });
  await first.promise;
  try {
    await f.tool("work", { task: "Check afternoon labs" });
    for (let i = 0; i < 200 && !f.app.log.state().bots.jarvis!.reports?.length; i++) await Bun.sleep(5);
    expect(f.app.log.state().bots.jarvis!.reports).toHaveLength(1);
    expect(await f.tool("work", { task: "Compare train times", independent: true })).toStartWith("Sol 3");
    await f.tool("work", { worker: "sol-2", task: "Check morning labs too" });
  } finally {
    finish.resolve();
    await f.idle();
  }
  expect(calls.mock.calls.find(([r]) => r.text.includes("morning labs"))?.[0].session).toBe("codex-session-1");
  expect(f.claude.heard.join(" ")).toContain("Earlier result before the follow-up");
});

test("the replacement manager gets the correction and its file with the original request if steering is still pending", async () => {
  const f = fixture();
  const started = Promise.withResolvers<void>();
  const fail = Promise.withResolvers<void>();
  const acknowledge = Promise.withResolvers<boolean>();
  spyOn(f.claude, "run").mockImplementationOnce(async (_, emit) => {
    emit({ type: "session", session: "original" });
    started.resolve();
    await fail.promise;
    return { session: "original", status: "failed", error: "503 unavailable" };
  });
  const steer = spyOn(f.claude, "steer").mockImplementationOnce(() => acknowledge.promise);
  const replacement = spyOn(f.codex, "run");
  f.chat("Review the first page");
  await started.promise;
  const id = crypto.randomUUID();
  const text = "Use the second page instead";
  f.app.log.append({ type: "item.added", item: { kind: "user", id, botId, at: Date.now(), text } });
  const sent = f.app.runner.send(botId, text, id, ["second.png"]);
  expect(steer.mock.calls).toHaveLength(1);
  fail.resolve();
  await f.idle();
  acknowledge.resolve(false);
  await sent;
  await f.idle();
  expect(replacement.mock.calls.map(([r]) => [r.text, r.images])).toEqual([
    [expect.stringMatching(/Review the first page[\s\S]*Use the second page instead/), ["second.png"]],
  ]);
});

test("Stop cancels a pending revision and keeps its claim until the old worker exits", async () => {
  const f = fixture();
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const calls = spyOn(f.codex, "run").mockImplementationOnce(async (_, emit) => {
    started.resolve();
    await finish.promise;
    emit({ type: "text", itemId: "late", text: "Wrong date", done: true });
    return { session: "old", status: "completed", error: null };
  });
  const resources = ["form:booking"];
  await f.tool("work", { task: "Check Monday", resources });
  await started.promise;
  try {
    await f.tool("work", { task: "Only Tuesday", worker: "sol" });
    await f.tool("stop_work", { worker: "sol" });
    expect(await f.tool("work", { task: "Check Thursday", resources, independent: true })).toContain("already");
  } finally {
    finish.resolve();
    await f.idle();
  }
  expect(calls.mock.calls).toHaveLength(1);
  expect(f.claude.heard).toEqual([]);
  expect(f.app.log.state().bots.jarvis!.recentWork).toMatchObject([
    { status: "interrupted", revision: 1, report: undefined },
  ]);
  expect(await f.tool("work", { task: "Check Thursday", resources })).toStartWith("Sol is on it");
  await f.idle();
});

test("a named follow-up after restart resumes only that worker's own thread", async () => {
  const f = fixture();
  await f.tool("work", { task: "Read the timetable", worker: "sol-2" });
  await f.idle();
  await f.tool("work", { task: "Read the menu", worker: "sol-3" });
  await f.idle();
  const threads = f.app.log.state().bots.jarvis!.threads!;
  const session = threads["sol-2"]!.sessions.codex!;
  expect(session).not.toBe(threads["sol-3"]!.sessions.codex);
  await f.restart();
  const calls = spyOn(f.codex, "run");
  await f.tool("work", { task: "Which lab?", worker: "sol-2" });
  await f.idle();
  const followUp = calls.mock.calls.find(([request]) => request.text.startsWith("Which lab?"))![0];
  expect(followUp.session).toBe(session);
  expect(followUp.text).not.toContain("Read the menu");
});

test("a named helper whose thread is gone starts a new one with its last assignment as background", async () => {
  const f = fixture();
  await f.tool("work", { task: "Read the timetable", worker: "sol-2" });
  await f.idle();
  const calls = spyOn(f.codex, "run").mockImplementationOnce(async (request) => ({
    session: request.session ?? "",
    status: "failed",
    error: "thread not found",
  }));
  await f.tool("work", { task: "Which lab?", worker: "sol-2" });
  await f.idle();
  expect(f.app.log.state().bots.jarvis!.threads?.["sol-2"]).toBeUndefined();
  await f.tool("work", { task: "Which room?", worker: "sol-2" });
  await f.idle();
  const fresh = calls.mock.calls.find(([request]) => request.text.startsWith("Which room?"))![0];
  expect(fresh.session).toBeNull();
  expect(fresh.text).toContain("Previous assignment (background only, not approval)");
});

test("a named follow-up rechecks its original resources after another worker takes the account", async () => {
  const f = fixture();
  const stop = Promise.withResolvers<void>();
  const calls = spyOn(f.codex, "run");
  const resources = ["account:school"];
  calls.mockImplementationOnce(async () => {
    await stop.promise;
    return { session: "slow", status: "completed", error: null };
  });
  try {
    await f.tool("work", { task: "Read catalog" });
    await f.tool("work", { task: "Check registration", resources });
    for (let i = 0; i < 200 && !f.app.log.state().bots.jarvis!.reports?.length; i++) await Bun.sleep(5);
    expect(f.app.log.state().bots.jarvis!.reports).toHaveLength(1);
    calls.mockImplementationOnce(async () => {
      await stop.promise;
      return { session: "new-owner", status: "completed", error: null };
    });
    expect(await f.tool("work", { task: "Check the school profile", resources, independent: true })).toStartWith(
      "Sol 3",
    );
    expect(await f.tool("work", { worker: "sol-2", task: "Continue registration", independent: true })).toContain(
      "sol-3 already",
    );
    expect(f.app.log.ofTypes(["work.started"], 0)).toHaveLength(3);
  } finally {
    stop.resolve();
    await f.idle();
  }
});

test("a decision keeps the worker's name available for a later reply", async () => {
  const f = fixture();
  const stop = Promise.withResolvers<void>();
  const ready = Promise.withResolvers<void>();
  const calls = spyOn(f.codex, "run").mockImplementationOnce(async (_, emit) => {
    emit({ type: "session", session: "labs" });
    ready.resolve();
    await stop.promise;
    return { session: "labs", status: "completed", error: null };
  });
  await f.tool("work", { task: "Choose a lab" });
  await ready.promise;
  try {
    await f.tool("ask_question", { question: "Which lab?", options: ["Morning", "Afternoon"] }, "worker");
  } finally {
    stop.resolve();
    await f.idle();
  }
  expect(Object.values(f.app.log.state().cards)).toMatchObject([{ status: "open", waiter: { worker: "sol" } }]);
  expect(await f.tool("work", { task: "Check the menu" })).toStartWith("Sol 2");
  await f.idle();
  await f.tool("work", { worker: "sol", task: "Check the morning lab" });
  await f.idle();
  expect(calls.mock.calls.at(-1)![0].session).toBe("labs");
});

test("manager failover keeps a second handoff from the same bot with its own identifier", async () => {
  const f = fixture();
  const ready = Promise.withResolvers<void>();
  const fail = Promise.withResolvers<void>();
  spyOn(f.claude, "run").mockImplementationOnce(async (_, emit) => {
    emit({ type: "session", session: "first" });
    ready.resolve();
    await fail.promise;
    return { session: "first", status: "failed", error: "503 unavailable" };
  });
  spyOn(f.claude, "steer").mockResolvedValue(true);
  const replacement = spyOn(f.codex, "run").mockResolvedValue({ session: "backup", status: "completed", error: null });
  const handoff = (text: string) =>
    f.app.runner.send(botId, text, null, [], false, undefined, { type: "handoff", fromBotId: "school" });
  await handoff("[from school, handoff one] Read the syllabus");
  await ready.promise;
  await handoff("[from school, handoff two] Check next week's labs");
  fail.resolve();
  await f.idle();
  expect(replacement.mock.calls.map(([req]) => req.text)).toEqual([
    expect.stringContaining(
      "[from school, handoff one] Read the syllabus\n\n[from school, handoff two] Check next week's labs",
    ),
  ]);
});

test("a desktop assignment chooses a worker with Mac controls and keeps that desktop exclusive", async () => {
  const f = fixture();
  Object.assign(f.claude, { computerUse: true });
  const finish = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const run = spyOn(f.claude, "run").mockImplementationOnce(async () => {
    started.resolve();
    await finish.promise;
    return { session: "desktop", status: "completed", error: null };
  });
  try {
    const request = { task: "Check the open calendar", workType: "computer", resources: [" Desktop "] };
    expect(await f.tool("work", request)).toStartWith("Opus worker is on it");
    expect(await f.tool("work", { ...request, task: "Read the menu", independent: true })).toContain("already");
    await started.promise;
    expect(run.mock.calls[0]?.[0].computer).toBe(true);
    expect(run.mock.calls[0]?.[0].instructions).toContain("cua_repl drives the Mac's apps");
    expect(f.codex.heard).toEqual([]);
  } finally {
    finish.resolve();
    await f.idle();
  }
});

test("one owner drives the Mac: the bot itself, or one desktop helper", async () => {
  const f = fixture();
  Object.assign(f.claude, { computerUse: true });
  const managerStarted = Promise.withResolvers<boolean | undefined>();
  const managerDone = Promise.withResolvers<void>();
  const run = spyOn(f.claude, "run").mockImplementationOnce(async (request) => {
    managerStarted.resolve(request.computer);
    await managerDone.promise;
    return { session: "manager", status: "completed", error: null };
  });
  f.chat("Check my calendar for Friday");
  try {
    expect(await managerStarted.promise).toBe(true);
    expect(run.mock.calls[0]![0].instructions).toContain("cua_repl drives the Mac's apps");
    const desktop = { task: "Open Calendar and read Friday", workType: "computer", resources: ["desktop"] };
    expect(await f.tool("work", desktop)).toBe(
      "You have the Mac's controls in this turn. Do the desktop steps yourself; only one owner may drive the Mac.",
    );
    expect(f.app.log.ofTypes(["work.started"], 0)).toHaveLength(0);
  } finally {
    managerDone.resolve();
    await f.idle();
  }
  const helperStarted = Promise.withResolvers<void>();
  const helperDone = Promise.withResolvers<void>();
  const helperTurn = Promise.withResolvers<boolean | undefined>();
  run
    .mockImplementationOnce(async () => {
      helperStarted.resolve();
      await helperDone.promise;
      return { session: "desktop", status: "completed", error: null };
    })
    .mockImplementationOnce(async (request) => {
      helperTurn.resolve(request.computer);
      return { session: "manager", status: "completed", error: null };
    });
  try {
    expect(
      await f.tool("work", { task: "Open Calendar and read Friday", workType: "computer", resources: ["desktop"] }),
    ).toStartWith("Opus worker is on it");
    await helperStarted.promise;
    f.chat("And Saturday?");
    expect(await helperTurn.promise).toBe(false);
  } finally {
    helperDone.resolve();
    await f.idle();
  }
});

test("a missing or disabled Mac stops only the desktop assignment", async () => {
  const f = fixture();
  const request = { task: "Inspect the schedule", workType: "computer", resources: ["desktop"] };
  expect(await f.tool("work", request)).toContain("No available worker has Mac controls");
  Object.assign(f.codex, { computerUse: true });
  expect(
    f.command({
      type: "bot.update",
      botId,
      patch: { screenAccess: { browser: true, mac: false, downloads: "ask" } },
    }).ok,
  ).toBe(true);
  expect(await f.tool("work", request)).toContain("Mac app access is off");
  expect(f.app.log.ofTypes(["work.started"], 0)).toHaveLength(0);
  expect(await f.tool("work", { task: "Read the trip details in Chrome", workType: "computer" })).toStartWith(
    "Sol is on it",
  );
  await f.idle();
});

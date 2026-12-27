import { expect, jest, onTestFinished, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { noticesOf, PRIVATE_MESSAGE } from "@chitti/core/notices.logic";
import { Command, type ModelSettings } from "@chitti/core/protocol";
import { createChitti } from "../app.ts";
import { FakeVoice, tone } from "../calls/fakeVoice.ts";
import { createVoices } from "../calls/voices.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";

const botId = "jarvis";
const STEP_MS = 10;
async function passTime(ms: number) {
  for (let passed = 0; passed < ms; passed += STEP_MS) {
    jest.advanceTimersByTime(STEP_MS);
    await new Promise(setImmediate);
  }
}

function fixture() {
  const home = mkdtempSync(join(tmpdir(), "chitti-unified-"));
  const voice = new FakeVoice();
  const claude = new FakeHarness("claude", 1);
  const codex = new FakeHarness("codex", 1);
  const boot = () =>
    createChitti({
      home,
      toolsBaseUrl: "http://127.0.0.1:1",
      voices: createVoices(() => [voice]),
      callJoinMs: 0,
      harnesses: { claude, codex },
    });
  let app = boot();
  const command = (cmd: Command, id = crypto.randomUUID()) => app.dispatch(id, Command.parse(cmd));
  command({ type: "bot.create", id: botId, apps: [], job: "" });
  const chat = (text: string, id?: ReturnType<typeof crypto.randomUUID>) =>
    command({ type: "chat.send", botId, text }, id);
  const models = (models: ModelSettings) => command({ type: "bot.update", botId, patch: { models } });
  let phone: ReturnType<typeof app.joinCall> = null;
  let state = "";
  const wait = (ms: number) => (jest.isFakeTimers() ? passTime(ms) : Bun.sleep(ms));
  const call = async () => {
    jest.useFakeTimers();
    const reply = await app.call(botId);
    if (!reply.ok) throw new Error(reply.error);
    phone = app.joinCall(reply.callId, {
      audio: (_pcm, position) => phone?.played(position),
      event: (event) => {
        if (event.type === "state") state = event.state;
      },
    });
    await spoken();
  };
  const spoken = async () => {
    await wait(900);
    for (let i = 0; i < 500 && state !== "listening"; i++) await wait(10);
    expect(state).toBe("listening");
    return voice.said.join(" ");
  };
  const speak = (text: string) => {
    phone!.hear(tone(60));
    voice.hears(text);
    voice.emit({ type: "handoff", request: text });
    return wait(5);
  };
  async function tool(name: string, args: unknown, role: "worker" | "manager" = "manager", worker?: string) {
    const endpoint = app.gateway.endpoint(botId, role, worker);
    const res = await app.gateway.handle(
      new Request(endpoint.url, {
        method: "POST",
        headers: { authorization: `Bearer ${endpoint.token}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
      }),
    );
    return ((await res.json()) as { result: { content: { text: string }[] } }).result.content[0]!.text;
  }
  async function mac(worker?: string) {
    const { url, token } = app.gateway.endpoint(botId, worker ? "worker" : "manager", worker);
    const call = new AbortController();
    const res = await app.gateway.handle(
      new Request(url, {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "screen/guard", params: { surface: "computer" } }),
        signal: call.signal,
      }),
    );
    if (!res.headers.get("content-type")?.includes("ndjson")) return await res.text();
    const reader = res.body!.getReader();
    let text = "";
    while (!text.includes("\n")) text += new TextDecoder().decode((await reader.read()).value);
    call.abort();
    const event = JSON.parse(text.split("\n")[0]!) as { type: string; text?: string };
    return event.text ?? event.type;
  }
  async function idle() {
    for (let i = 0; i < 500 && app.runner.isRunning(botId); i++) await wait(5);
    expect(app.runner.isRunning(botId)).toBe(false);
  }
  onTestFinished(async () => {
    jest.useRealTimers();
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
    call,
    speak,
    spoken,
    claude,
    codex,
    tool,
    mac,
    idle,
    wait,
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
    { helpers: "gpt" },
    { engineering: "sol" },
    { effort: "max" },
    { unknown: "astra" },
    { execution: "opus" },
  ])
    expect(Command.safeParse({ type: "bot.update", botId, patch: { models } }).success).toBe(false);
  const models = { manager: "astra", effort: "medium", engineering: "astra", helpers: "opus" } as const;
  expect(await f.tool("manage_chitti", { command: { type: "bot.update", botId, patch: { models } } })).toContain(
    "Only Kausthubh",
  );
  expect(f.app.log.state().bots.jarvis!.bot.models).toBeUndefined();
  expect(f.models(models).ok).toBe(true);
  const app = await f.restart();
  expect(app.log.state().bots.jarvis!.bot.models).toEqual(models);
  expect(app.runner.codingModel(botId)).toBe("astra");
  f.models({});
  expect(app.runner.codingModel(botId)).toBe("opus");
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

test("a switch of model hands over what was asked and decided, without secrets or claims about what doesn't work", async () => {
  const f = fixture();
  f.chat("Compare the two apartments. My password: hunter2");
  await f.idle();
  f.app.log.append({
    type: "item.added",
    item: {
      kind: "bot",
      id: "claim",
      botId,
      at: Date.now(),
      harness: "claude",
      text: "Unit 4B is $1,850. I can't open the second listing.",
    },
  });
  f.models({ manager: "astra" });
  f.chat("Which is cheaper?");
  await f.idle();
  const record = f.codex.records[0]!;
  expect(record).toContain("Compare the two apartments");
  expect(record).toContain("Unit 4B is $1,850.");
  expect(record).not.toContain("can't open the second listing");
  expect(record).not.toContain("hunter2");
  expect(f.codex.instructions[0]).not.toContain("Compare the two apartments");
});

test("a resumed Claude session hears nothing old, also after a restart", async () => {
  const f = fixture();
  f.chat("Plan the week");
  await f.idle();
  f.chat("When is the exam?");
  await f.idle();
  expect(f.claude.records[1]).toBe("");
  await f.restart();
  f.chat("And the quiz?");
  await f.idle();
  expect(f.claude.records[2]).toBe("");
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

test("a helper runs on the model he chose, and on Sol when he chose none", async () => {
  const f = fixture();
  f.models({ helpers: "opus" });
  expect(await f.tool("work", { brief: "Sort notes" })).toStartWith("Opus worker is on it");
  f.models({ helpers: "astra" });
  expect(await f.tool("work", { brief: "Choose colors" })).toStartWith("Astra worker is on it");
  f.models({});
  expect(await f.tool("work", { brief: "Read the menu" })).toStartWith("Sol is on it");
  await f.idle();
});

test("spoken questions, follow-ups and chat share one manager session", async () => {
  const f = fixture();
  const runs = spyOn(f.claude, "run");
  await f.call();
  await f.speak("When is practice?");
  await f.idle();
  const id = crypto.randomUUID();
  f.chat("What about swimming?", id);
  f.chat("What about swimming?", id);
  await f.idle();
  await f.speak("And next week?");
  await f.idle();
  expect(runs.mock.calls).toHaveLength(3);
  expect(runs.mock.calls.map(([r]) => r.session)).toEqual([null, "claude-session-1", "claude-session-1"]);
  expect(runs.mock.calls[0]![0].text).toContain("When is practice?");
  expect(runs.mock.calls[1]![0].text).toContain("What about swimming?");
  expect(runs.mock.calls[2]![0].text).toContain("And next week?");
});

test("private speech never becomes a task or a saved value, and approvals go back to the conversation", async () => {
  const f = fixture();
  const runs = spyOn(f.claude, "run");
  await f.call();
  await f.speak("My password is placeholder");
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
  expect(await f.spoken()).toContain("Say yes or no.");
  await f.speak("Yes.");
  await f.idle();
  expect(runs.mock.calls).toHaveLength(1);
  expect(runs.mock.calls[0]![0].text).toContain("Send the draft?");
  expect(await f.spoken()).not.toMatch(/confirm_action|hand it back|placeholder/i);
  await ask("Send the reminder?");
  await ask("Send the invitation?");
  await f.spoken();
  await f.speak("Yes, go ahead.");
  await f.idle();
  expect(Object.values(f.app.log.state().cards).filter((c) => c.status === "open")).toHaveLength(2);
  expect(runs.mock.calls.at(-1)![0].text).toContain("Yes, go ahead.");
});

for (const channel of ["typed", "spoken"] as const) {
  test(`NoStaleYes: a ${channel} correction interrupts a send and reaches the same manager once`, async () => {
    const f = fixture();
    const runs = spyOn(f.claude, "run");
    await f.call();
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
    expect(await f.spoken()).toContain("Should I go ahead? Say yes or no.");
    const correction = "Check the date first instead.";
    if (channel === "typed") f.chat(correction);
    else await f.speak(correction);
    await f.idle();
    await f.speak("Yes.");
    await f.idle();
    expect(f.app.log.state().cards[card.id]?.status).toBe("open");
    expect(runs.mock.calls.map(([r]) => r.session)).toEqual([null, "claude-session-1", "claude-session-1"]);
    expect(runs.mock.calls[1]![0].text).toContain(correction);
    expect(runs.mock.calls[2]![0].text).toContain("Yes.");
    expect(
      f.command({ type: "card.answer", botId, itemId: card.id, answer: { type: "approve" }, via: "call" }).ok,
    ).toBe(false);
    expect(f.app.log.state().cards[card.id]?.status).toBe("open");
    expect(f.command({ type: "card.answer", botId, itemId: card.id, answer: { type: "decline" }, via: "web" }).ok).toBe(
      true,
    );
    await f.idle();
    expect(runs.mock.calls[3]![0].text).toContain("Send the Juniper guide to Rowan?");
    expect(runs.mock.calls[3]![0].session).toBe("claude-session-1");
    const said = await f.spoken();
    expect(said).not.toMatch(/Juniper|Rowan|trail opens/);
    expect(said).toEndWith("I put that in chat.");
  });
}

test("a typed answer to a private question stays in the manager session across the next spoken follow-up", async () => {
  const f = fixture();
  const runs = spyOn(f.claude, "run");
  await f.call();
  await f.tool("ask_question", { question: "Which trail guide should Rowan receive?", options: ["Juniper", "Birch"] });
  const card = Object.values(f.app.log.state().cards)[0]!;
  f.chat("The Juniper guide, please.");
  await f.idle();
  expect(f.app.log.state().cards[card.id]!.status).toBe("answered");
  expect(runs.mock.calls[0]![0].text).toContain("Which trail guide should Rowan receive?");
  expect(runs.mock.calls[0]![0].text).toContain("The Juniper guide, please.");
  await f.speak("Is it ready?");
  await f.idle();
  expect(runs.mock.calls.map(([r]) => r.session)).toEqual([null, "claude-session-1"]);
  expect(runs.mock.calls[1]![0].text).toContain("Is it ready?");
  expect(await f.spoken()).not.toMatch(/Rowan|Juniper|Birch|trail guide/);
});

test("declining phone access keeps the recipient in the private reply and out of the call and notification", async () => {
  const f = fixture();
  await f.call();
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
  expect(noticesOf(state, "ledger", Date.now(), 0).bots[0]?.lines).toContainEqual({
    from: "bot",
    text: PRIVATE_MESSAGE,
    at: reply.at,
  });
  const said = await f.spoken();
  expect(said).not.toMatch(/Juniper|Rowan/);
  expect(said).toEndWith("I put that in chat.");
  expect(f.app.phone.pull("fixture")).toEqual([]);
});

test("NoStaleYes: a yes before he could hear the question cannot approve, and the cut-off question is never armed", async () => {
  const f = fixture();
  f.voice.soundMs = 1_500;
  await f.call();
  await f.tool("confirm_action", {
    action: "send",
    title: "Send the Juniper guide?",
    site: "https://mail.example.test",
  });
  const card = Object.values(f.app.log.state().cards)[0]!;
  await f.wait(1_000);
  await f.speak("Yes");
  await f.idle();
  await f.spoken();
  await f.speak("Yes");
  await f.idle();
  expect(f.app.log.state().cards[card.id]?.status).toBe("open");
  expect(f.claude.heard.map((h) => h.endsWith("\n\nYes"))).toEqual([true, true]);
}, 15_000);

test("a correction starting with no cancels spoken eligibility without consuming the correction as a card answer", async () => {
  const f = fixture();
  await f.call();
  await f.tool("confirm_action", { action: "send", title: "Send Rowan the guide?", site: "https://mail.example.test" });
  const card = Object.values(f.app.log.state().cards)[0]!;
  await f.spoken();
  await f.speak("No, I'm talking about Jaal.");
  await f.idle();
  await f.speak("Yes");
  await f.idle();
  expect(f.app.log.state().cards[card.id]?.status).toBe("open");
  expect(f.claude.heard).toHaveLength(2);
  expect(f.claude.heard[0]).toContain("No, I'm talking about Jaal.");
  expect(await f.spoken()).not.toContain("Rowan");
});

test("two helpers never get the same job or the same page, until the first one reports", async () => {
  const f = fixture();
  const finish = Promise.withResolvers<void>();
  spyOn(f.codex, "run").mockImplementationOnce(async () => {
    await finish.promise;
    return { session: "first", status: "completed", error: null };
  });
  const first = { brief: "Fill in https://jobs.example.test/apply/42 with the new CV" };
  try {
    expect(await f.tool("work", first)).toStartWith("Sol is on it");
    expect(await f.tool("work", first)).toBe(
      'Sol is already on this. No new work started. Continue with helper "sol" or wait for its report.',
    );
    expect(await f.tool("work", { brief: "Add a cover letter at https://jobs.example.test/apply/42/." })).toStartWith(
      "Sol is already on this.",
    );
    expect(await f.tool("work", { brief: "Read https://jobs.example.test/apply/43" })).toStartWith("Sol 2 is on it");
    expect(f.app.log.ofTypes(["work.started"], 0)).toHaveLength(2);
  } finally {
    finish.resolve();
    await f.idle();
  }
  expect(await f.tool("work", first)).toStartWith("Sol is on it");
  await f.idle();
});

test("a helper can't ask to submit a form another helper is on, and he sees one card", async () => {
  const f = fixture();
  const finish = Promise.withResolvers<void>();
  spyOn(f.codex, "run").mockImplementation(async () => {
    await finish.promise;
    return { session: "one", status: "completed", error: null };
  });
  const submit = (worker?: string) =>
    f.tool(
      "confirm_action",
      { action: "submit", title: "Submit the application?", site: "https://jobs.example.test/apply/42" },
      worker ? "worker" : "manager",
      worker,
    );
  try {
    await f.tool("work", { brief: "Apply for the first job" });
    await f.tool("work", { brief: "Apply for the second job" });
    await submit("sol");
    expect(await submit("sol-2")).toBe(
      "Sol is already on this form. No card was shown. Leave it to them and report what you have.",
    );
    expect(await submit()).toStartWith("Sol is already on this form.");
    expect(Object.values(f.app.log.state().cards)).toHaveLength(1);
  } finally {
    finish.resolve();
    await f.idle();
  }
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
    await f.tool("work", { brief: "Read opening hours" });
    await f.tool("work", { brief: "Check the site" });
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
  expect(await f.tool("work", { brief: "Draft the lab notes", helper: "opus" })).toStartWith("Opus worker is on it");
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
  await f.tool("work", { helper: "opus", brief: "Add the Friday lab" });
  await f.idle();
  expect(claude.mock.calls[0]![0].session).toBe(helper!);
  expect(claude.mock.calls[0]![0].text).toStartWith("Add the Friday lab");
});

test("the bot and its helpers start with its own and shared memory, never another bot's or an ended fact", async () => {
  const f = fixture();
  const learn = (scope: string, id: string, text: string, until?: number) =>
    f.app.log.append({
      type: "memory.learned",
      scope,
      entry: { id, text, at: Date.now(), source: "he said", ...(until ? { until } : {}) },
    });
  learn(botId, "a", "Keep my GPA off LinkedIn.");
  learn("team", "b", "Uses his school email for jobs.");
  learn("inbox", "c", "LinkedIn private rule");
  learn(botId, "d", "LinkedIn ended rule", 4);
  f.chat("Update my LinkedIn headline");
  await f.idle();
  await f.app.runner.work(botId, { brief: "Review the LinkedIn profile" });
  await f.idle();
  for (const instructions of [f.claude.instructions[0]!, f.codex.instructions[0]!]) {
    expect(instructions).toContain("Keep my GPA off LinkedIn.");
    expect(instructions).toContain("Uses his school email for jobs.");
    expect(instructions).not.toMatch(/private rule|ended rule/);
  }
  expect(f.claude.heard[0]).toMatch(/^\[msg [^\]]+\] Update my LinkedIn headline$/);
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
  const work = (brief: string, helper?: string) => f.tool("work", { brief, helper });
  await work("Review CV-one.pdf for https://jobs.example.test/apply/1");
  const signal = await started.promise;
  const id = f.app.log.state().bots.jarvis!.works![0]!.id;
  try {
    await work("Use CV-two.pdf at https://jobs.example.test/apply/2 instead", "sol");
    await work("Check the second page only", "sol");
    expect(f.app.log.state().bots.jarvis!.works).toMatchObject([{ id, revision: 2, worker: "sol" }]);
    expect(await work("Check https://jobs.example.test/apply/1")).toContain("already");
    expect(await work("Check https://JOBS.example.test/apply/2")).toContain("already");
    expect(await work("Use CV-two.pdf at https://jobs.example.test/apply/2 instead")).toContain("already");
    expect(await work("Check the closing date")).toStartWith("Sol 2");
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
    "Review CV-one.pdf for https://jobs.example.test/apply/1\nUpdate: Use CV-two.pdf at https://jobs.example.test/apply/2 instead\nUpdate: Check the second page only",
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
  await f.tool("work", { brief: "Read the schedule" });
  await started.promise;
  await f.tool("work", { helper: "sol", brief: "Only Friday labs" });
  finish.resolve();
  await f.idle();
  expect(calls.mock.calls.map(([r]) => r.text)).toEqual([
    "Read the schedule",
    expect.stringContaining("Only Friday labs"),
  ]);
  expect(f.app.log.ofTypes(["work.ended"], 0)).toMatchObject([{ status: "completed" }]);
  expect(Object.keys(f.app.log.state().failedRuns ?? {})).toEqual([]);
});

function heldHelpers(f: ReturnType<typeof fixture>) {
  type End = "completed" | "failed" | "limit";
  const running = new Map<string, (end: End) => void>();
  spyOn(f.codex, "run").mockImplementation(async (request) => {
    const done = Promise.withResolvers<End | "interrupted">();
    const brief = request.text.split("\n")[0]!;
    running.set(brief, done.resolve);
    request.signal.addEventListener("abort", () => done.resolve("interrupted"));
    const end = await done.promise;
    running.delete(brief);
    const session = `session-${brief}`;
    if (end === "limit") return { session, status: "failed", error: "usage limit reached", failure: "limit" };
    return { session, status: end, error: end === "failed" ? "It broke" : null };
  });
  const until = async (check: () => boolean) => {
    for (let i = 0; i < 400 && !check(); i++) await Bun.sleep(5);
    expect(check()).toBe(true);
  };
  return {
    running,
    until,
    works: (id = botId) => f.app.log.state().bots[id]?.works?.map(({ worker }) => worker) ?? [],
    fill: async (id = botId, count = 4) => {
      const before = running.size;
      for (let n = 1; n <= count; n++)
        expect(await f.app.runner.work(id, { brief: `${id} job ${n}` })).toContain("is on it");
      await until(() => running.size === before + count);
    },
  };
}

test("ten jobs asked for together start four helpers, which can still be changed, and a finished one makes room", async () => {
  const f = fixture();
  const { running, until, works } = heldHelpers(f);
  const asked = await Promise.all(Array.from({ length: 10 }, (_, i) => f.tool("work", { brief: `Job ${i + 1}` })));
  expect(asked.map((reply) => reply.includes("is on it"))).toEqual([...Array(4).fill(true), ...Array(6).fill(false)]);
  expect(asked[4]).toContain("You already have 4 helpers running (sol, sol-2, sol-3 and sol-4)");
  await until(() => running.size === 4);
  expect(await f.tool("work", { brief: "Only the first page", helper: "sol-2" })).toStartWith("Updated Sol 2");
  expect(works()).toEqual(["sol", "sol-2", "sol-3", "sol-4"]);
  running.get("Job 1")!("completed");
  await until(() => works().length === 3);
  expect(await f.tool("work", { brief: "Job 5", helper: "sol" })).toStartWith("Sol is on it");
  expect(await f.tool("work", { brief: "Job 6" })).toStartWith("No new work started.");
  await f.tool("stop_work", {});
  await f.idle();
});

test("a helper frees its place when it fails, crashes, hits its limit, is stopped or its bot is paused or reset", async () => {
  const f = fixture();
  const { running, until, works, fill } = heldHelpers(f);
  const runner = f.app.runner;
  await fill();
  running.get("jarvis job 1")!("failed");
  await until(() => works().length === 3);
  expect(await runner.work(botId, { brief: "After a failure" })).toContain("is on it");
  expect(await runner.work(botId, { brief: "One too many" })).toStartWith("No new work started.");
  await f.tool("stop_work", { worker: "sol-2" });
  expect(await runner.work(botId, { brief: "After a stop" })).toContain("is on it");
  expect(await runner.work(botId, { brief: "One too many" })).toStartWith("No new work started.");
  f.command({ type: "chat.reset", botId });
  await f.idle();
  await fill();
  f.command({ type: "bot.update", botId, patch: { paused: true } });
  await f.idle();
  f.command({ type: "bot.update", botId, patch: { paused: false } });
  await f.idle();
  await fill();
  const save = spyOn(f.app.ledger, "saveAvailability").mockImplementation(() => {
    throw new Error("disk full");
  });
  running.get("jarvis job 1")!("limit");
  await until(() => works().length === 3);
  save.mockRestore();
  await f.tool("stop_work", {});
  await f.idle();
});

test("two bots share eight places, a third does its own work, and deleting a bot or restarting frees them", async () => {
  const f = fixture();
  const { fill, works } = heldHelpers(f);
  for (const id of ["school", "inbox"]) f.command({ type: "bot.create", id, apps: [], job: "" });
  await fill();
  await fill("school");
  const refused = await f.app.runner.work("inbox", { brief: "Sort the mail" });
  expect(refused).toContain("8 are running: 4 for jarvis and 4 for school. Do this job yourself.");
  expect(works("inbox")).toEqual([]);
  f.command({ type: "bot.delete", botId: "school" });
  expect(await f.app.runner.work("inbox", { brief: "Sort the mail" })).toContain("is on it");
  const app = await f.restart();
  for (let n = 1; n <= 4; n++) expect(await app.runner.work(botId, { brief: `Fresh job ${n}` })).toContain("is on it");
  expect(await app.runner.work(botId, { brief: "Fresh job 5" })).toStartWith("No new work started.");
  app.runner.stop(botId);
  app.runner.stop("inbox");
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
  await f.tool("work", { brief: "Read timetable" });
  await first.promise;
  try {
    await f.tool("work", { brief: "Check afternoon labs" });
    for (let i = 0; i < 200 && !f.app.log.state().bots.jarvis!.reports?.length; i++) await Bun.sleep(5);
    expect(f.app.log.state().bots.jarvis!.reports).toHaveLength(1);
    expect(await f.tool("work", { brief: "Compare train times" })).toStartWith("Sol 3");
    await f.tool("work", { helper: "sol-2", brief: "Check morning labs too" });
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
  await f.tool("work", { brief: "Check Monday on https://trips.example.test/book" });
  await started.promise;
  try {
    await f.tool("work", { brief: "Only Tuesday", helper: "sol" });
    await f.tool("stop_work", { worker: "sol" });
    expect(await f.tool("work", { brief: "Check Thursday on https://trips.example.test/book" })).toContain("already");
  } finally {
    finish.resolve();
    await f.idle();
  }
  expect(calls.mock.calls).toHaveLength(1);
  expect(f.claude.heard).toEqual([]);
  expect(f.app.log.state().bots.jarvis!.recentWork).toMatchObject([
    { status: "interrupted", revision: 1, report: undefined },
  ]);
  expect(await f.tool("work", { brief: "Check Thursday on https://trips.example.test/book" })).toStartWith(
    "Sol is on it",
  );
  await f.idle();
});

test("a named follow-up after restart resumes only that worker's own thread", async () => {
  const f = fixture();
  await f.tool("work", { brief: "Read the timetable", helper: "sol-2" });
  await f.idle();
  await f.tool("work", { brief: "Read the menu", helper: "sol-3" });
  await f.idle();
  const threads = f.app.log.state().bots.jarvis!.threads!;
  const session = threads["sol-2"]!.sessions.codex!;
  expect(session).not.toBe(threads["sol-3"]!.sessions.codex);
  await f.restart();
  const calls = spyOn(f.codex, "run");
  await f.tool("work", { brief: "Which lab?", helper: "sol-2" });
  await f.idle();
  const followUp = calls.mock.calls.find(([request]) => request.text.startsWith("Which lab?"))![0];
  expect(followUp.session).toBe(session);
  expect(followUp.text).not.toContain("Read the menu");
});

test("a named helper whose thread is gone starts a new one with its last assignment as background", async () => {
  const f = fixture();
  await f.tool("work", { brief: "Read the timetable", helper: "sol-2" });
  await f.idle();
  const calls = spyOn(f.codex, "run").mockImplementationOnce(async (request) => ({
    session: request.session ?? "",
    status: "failed",
    error: "thread not found",
  }));
  await f.tool("work", { brief: "Which lab?", helper: "sol-2" });
  await f.idle();
  expect(f.app.log.state().bots.jarvis!.threads?.["sol-2"]).toBeUndefined();
  await f.tool("work", { brief: "Which room?", helper: "sol-2" });
  await f.idle();
  const fresh = calls.mock.calls.find(([request]) => request.text.startsWith("Which room?"))![0];
  expect(fresh.session).toBeNull();
  expect(fresh.text).toContain("Previous assignment (background only, not approval)");
});

test("a named follow-up rechecks its own page after another helper takes it", async () => {
  const f = fixture();
  const stop = Promise.withResolvers<void>();
  const calls = spyOn(f.codex, "run");
  const page = "https://school.example.test/registration";
  calls.mockImplementationOnce(async () => {
    await stop.promise;
    return { session: "slow", status: "completed", error: null };
  });
  try {
    await f.tool("work", { brief: "Read catalog" });
    await f.tool("work", { brief: `Check ${page}` });
    for (let i = 0; i < 200 && !f.app.log.state().bots.jarvis!.reports?.length; i++) await Bun.sleep(5);
    expect(f.app.log.state().bots.jarvis!.reports).toHaveLength(1);
    calls.mockImplementationOnce(async () => {
      await stop.promise;
      return { session: "new-owner", status: "completed", error: null };
    });
    expect(await f.tool("work", { brief: `Read the dates on ${page}` })).toStartWith("Sol 3");
    expect(await f.tool("work", { helper: "sol-2", brief: "Continue registration" })).toContain(
      "Sol 3 is already on this",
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
  await f.tool("work", { brief: "Choose a lab" });
  await ready.promise;
  try {
    await f.tool("ask_question", { question: "Which lab?", options: ["Morning", "Afternoon"] }, "worker");
  } finally {
    stop.resolve();
    await f.idle();
  }
  expect(Object.values(f.app.log.state().cards)).toMatchObject([{ status: "open", waiter: { worker: "sol" } }]);
  expect(await f.tool("work", { brief: "Check the menu" })).toStartWith("Sol 2");
  await f.idle();
  await f.tool("work", { helper: "sol", brief: "Check the morning lab" });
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

test("one helper drives the Mac's apps at a time, and the bot gets them back when it reports", async () => {
  const f = fixture();
  Object.assign(f.codex, { computerUse: true });
  Object.assign(f.claude, { computerUse: true });
  const finish = Promise.withResolvers<void>();
  const run = spyOn(f.codex, "run").mockImplementation(async () => {
    await finish.promise;
    return { session: "one", status: "completed", error: null };
  });
  const managerDone = Promise.withResolvers<void>();
  try {
    await f.tool("work", { brief: "Read Friday in Calendar" });
    await f.tool("work", { brief: "Read the Notes list" });
    expect(run.mock.calls[0]![0].computer).toBe(true);
    expect(await f.mac("sol")).toBe("held");
    expect(await f.mac("sol")).toBe("held");
    expect(await f.mac("sol-2")).toBe(
      "Sol is using the Mac's apps for this bot, so this call did not run. Leave those steps to them, or wait for the report.",
    );
    expect(await f.mac()).toStartWith("Sol is using the Mac's apps");
  } finally {
    finish.resolve();
    await f.idle();
  }
  const started = Promise.withResolvers<void>();
  spyOn(f.claude, "run").mockImplementationOnce(async () => {
    started.resolve();
    await managerDone.promise;
    return { session: "manager", status: "completed", error: null };
  });
  f.chat("Check my calendar for Friday");
  try {
    await started.promise;
    expect(await f.mac()).toBe("held");
  } finally {
    managerDone.resolve();
    await f.idle();
  }
});

test("the bot keeps the Mac while it works there, and gives it up with the job it hands over", async () => {
  const f = fixture();
  Object.assign(f.claude, { computerUse: true });
  Object.assign(f.codex, { computerUse: true });
  const started = Promise.withResolvers<void>();
  const managerDone = Promise.withResolvers<void>();
  const helperDone = Promise.withResolvers<void>();
  spyOn(f.claude, "run").mockImplementationOnce(async () => {
    started.resolve();
    await managerDone.promise;
    return { session: "manager", status: "completed", error: null };
  });
  spyOn(f.codex, "run").mockImplementation(async () => {
    await helperDone.promise;
    return { session: "helper", status: "completed", error: null };
  });
  f.chat("Check my calendar for Friday");
  try {
    await started.promise;
    await f.tool("work", { brief: "Look up the train times" });
    expect(await f.mac()).toBe("held");
    expect(await f.mac("sol")).toStartWith("The manager is using the Mac's apps");
    await f.tool("work", { brief: "Read Saturday in Calendar" });
    expect(await f.mac("sol-2")).toBe("held");
    expect(await f.mac()).toStartWith("Sol 2 is using the Mac's apps");
  } finally {
    managerDone.resolve();
    helperDone.resolve();
    await f.idle();
  }
});

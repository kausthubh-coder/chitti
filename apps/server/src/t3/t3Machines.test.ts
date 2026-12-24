import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CHAT_ORIGIN, type RunOrigin } from "@chitti/core/protocol";
import { threadCard } from "@chitti/core/t3Card.logic";
import { hostedThreadLink } from "@chitti/core/t3Links.logic";
import { answerCard, cto, type FakeThread, START, setup } from "./t3.fixture.ts";
import { fakeT3Api } from "./t3Api.fixture.ts";

const HIS = "thread_65fe5557-6e2f-4d39-9279-e7acae28ee22";
const REF = "[Thread: Prompting vocabulary gaps; ref=thread_65fe5557-6e2f-4d39-9279-e7acae28ee22]";
const ID = HIS.replace("thread_", "");
const run = (n: number) => `run:thread:${ID}:ordinal:${n}`;
const STUDI = "C:\\Users\\kaust\\dev\\studi-2";
const HE_ASKED = {
  why: "",
  message: 1,
  quote: "Tell the vocabulary thread to use option B",
  told: "yes",
  who: "yes",
  says: "yes",
  nothing_more: "yes",
  where: "yes",
  not_done: "yes",
};

function twoMachines(judged: unknown = null) {
  const folder = mkdtempSync(join(tmpdir(), "chitti-t3-laptop-"));
  const laptop = fakeT3Api(folder, { id: "env-laptop", label: "kausthubh-g14", machine: "laptop" });
  const put = (change: Partial<FakeThread> = {}, said = "Which option do you want, A or B?") =>
    writeFileSync(
      join(folder, "state.json"),
      JSON.stringify({
        projects: [STUDI],
        threads: {
          [ID]: {
            title: "Prompting vocabulary gaps",
            projectId: `project:${STUDI}`,
            status: "completed",
            runs: 1,
            activeRunId: null,
            latestRunId: run(1),
            pendingRequestCount: 0,
            pullRequests: [],
            worktreePath: null,
            updatedAt: "2026-12-21T06:00:00.000Z",
            ...change,
          },
        },
        messages: {
          [ID]: [
            { role: "user", text: "Look at how I prompt.", runId: run(1) },
            { role: "assistant", text: said, runId: run(1) },
          ],
        },
      }),
    );
  put();
  const mac = setup({}, { links: [laptop], judge: async () => judged });
  mac.knowsKriyan();
  const says = (text: string) =>
    mac.log.append({ type: "item.added", item: { kind: "user", id: "asked", botId: "cto", at: Date.now(), text } });
  const chat = { ...mac.ctx, origin: CHAT_ORIGIN };
  const close = () => {
    mac.t3.close();
    mac.log.close();
    laptop.stop();
  };
  return { ...mac, laptop, put, says, chat, close };
}

test("what's running gets one answer for the Mac and the laptop", async () => {
  const { tools, ctx, put, state, close } = twoMachines();
  put({ status: "running", activeRunId: run(1) });
  await tools.t3_start!.run(START, ctx);
  const started = state().threads["mcp:t1"]!.updatedAt;
  expect(await tools.t3_threads!.run({}, ctx)).toBe(
    [
      "the Mac, 1 open:",
      `- kriyan · mcp:t1 "Fix the login bug": running, updated ${started} [you follow this one]`,
      "",
      "the laptop, 1 open:",
      `- studi-2 · ${ID} "Prompting vocabulary gaps": running, updated 2026-12-21T06:00:00.000Z — Which option do you want, A or B?`,
    ].join("\n"),
  );
  expect(await tools.t3_threads!.run({ machine: "my laptop" }, ctx)).toStartWith("the laptop, 1 open:");
  await expect(tools.t3_threads!.run({ machine: "ipad" }, ctx)).rejects.toThrow(
    "T3 Code has no computer called ipad. It has the Mac, the laptop.",
  );
  close();
});

test("a finished thread is found by its title or by words in it, on whichever computer it's on", async () => {
  const { tools, ctx, put, close } = twoMachines();
  put({ status: "completed", settledAt: "2026-12-21T07:00:00.000Z" });
  expect(await tools.t3_threads!.run({}, ctx)).toBe("the Mac: nothing open.\n\nthe laptop: nothing open.");
  for (const find of ["vocabulary gaps", "option do you want"])
    expect(await tools.t3_threads!.run({ find }, ctx)).toStartWith(
      `the Mac: no match.\n\nthe laptop, 1 found:\n- studi-2 · ${ID} "Prompting vocabulary gaps": completed`,
    );
  expect(await tools.t3_threads!.run({ find: "nothing like this" }, ctx)).toBe(
    "the Mac: no match.\n\nthe laptop: no match.",
  );
  close();
});

test("a pasted thread is read wherever it is, and reading it doesn't follow or change it", async () => {
  const { tools, ctx, log, laptop, close } = twoMachines();
  const whole = [
    `"Prompting vocabulary gaps" (${ID}) on the laptop: completed`,
    "model claudeAgent/claude-opus-5-5",
    "",
    "user: Look at how I prompt.",
    "",
    "assistant: Which option do you want, A or B?",
  ].join("\n");
  for (const thread of [
    REF,
    HIS,
    ID,
    hostedThreadLink("env-laptop", ID),
    `[Prompting vocabulary gaps](t3-thread://v2/env-laptop/${ID})`,
  ])
    expect(await tools.t3_thread!.run({ thread }, ctx)).toBe(whole);
  await expect(tools.t3_thread!.run({ thread: hostedThreadLink("env", ID) }, ctx)).rejects.toThrow(
    "No thread like that on the Mac.",
  );
  await expect(tools.t3_thread!.run({ thread: hostedThreadLink("env-other", ID) }, ctx)).rejects.toThrow(
    "That thread is on a computer T3 Code on the Mac isn't linked to.",
  );
  expect(log.state().t3Threads).toEqual({});
  expect([...laptop.commands(), ...laptop.messages()]).toEqual([]);
  close();
});

test("his message is the yes for his own thread: it goes out, shows as a card and its result comes back", async () => {
  const { tools, chat, log, says, put, told, until, laptop, cardsNow, close } = twoMachines(HE_ASKED);
  says("Tell the vocabulary thread to use option B");
  expect(await tools.t3_send!.run({ thread: REF, message: "Use option B." }, chat)).toBe(
    `Sent to ${ID}. The result will arrive as a [T3] message.`,
  );
  expect(laptop.messages()).toEqual([{ threadId: ID, text: "Use option B." }]);
  expect(cardsNow().map((c) => log.state().cards[c.id]?.status)).toEqual(["answered"]);
  const followed = log.state().t3Threads[ID]!;
  expect(followed).toMatchObject({
    botId: "cto",
    his: true,
    machine: { id: "env-laptop", name: "laptop" },
    project: "studi-2",
    status: "running",
    runId: run(2),
  });
  expect(threadCard(followed, Date.now())).toMatchObject({
    place: "Coding in studi-2 on the laptop",
    link: hostedThreadLink("env-laptop", ID),
    status: "Running",
  });
  put({ runs: 2, latestRunId: run(2), updatedAt: new Date().toISOString() }, "Done with option B.");
  await until(() => told.length > 0);
  expect(told[0]!.text).toBe(
    `[T3] T3 thread "Prompting vocabulary gaps" (${ID}) in studi-2 on the laptop finished.\nIts last message:\nDone with option B.`,
  );
  close();
});

test("a message or a stop he didn't ask for waits on a card, and no means nothing is sent", async () => {
  const { tools, chat, put, laptop, log, cardAfter, close } = twoMachines();
  put({ status: "running", activeRunId: run(1) });
  const sending = tools.t3_send!.run({ thread: ID, message: "Use option B." }, chat);
  const first = await cardAfter(0);
  expect(first.card).toMatchObject({
    title: "Message your coding thread?",
    rows: [
      ["To", "Prompting vocabulary gaps"],
      ["Where", "studi-2 on the laptop"],
    ],
    preview: "Use option B.",
    confirm: "Send",
  });
  answerCard(log, first.id, { type: "decline" });
  expect(await sending).toContain("Kausthubh said no");
  const stopping = tools.t3_stop!.run({ thread: ID }, chat);
  const second = await cardAfter(1);
  expect(second.card).toMatchObject({ title: "Stop your coding thread?", confirm: "Stop it" });
  expect([...laptop.messages(), ...laptop.commands()]).toEqual([]);
  expect(log.state().t3Threads).toEqual({});
  answerCard(log, second.id, { type: "approve" });
  expect(await stopping).toBe(`Stopped "Prompting vocabulary gaps" (${ID}).`);
  expect(laptop.commands()).toMatchObject([{ type: "thread.stop", threadId: ID }]);
  close();
});

test("a bot stops a thread it started without a card", async () => {
  const { tools, ctx, api, log, until, cardsNow, close } = twoMachines();
  await tools.t3_start!.run(START, ctx);
  expect(await tools.t3_stop!.run({ thread: "mcp:t1" }, ctx)).toBe('Stopped "Fix the login bug" (mcp:t1).');
  expect(api.commands()).toMatchObject([{ type: "thread.stop", threadId: "mcp:t1" }]);
  await until(() => log.state().t3Threads["mcp:t1"]?.status === "interrupted");
  expect(cardsNow()).toEqual([]);
  close();
});

test("work starts on the laptop, in a project T3 has there or in no project at all", async () => {
  const { tools, chat, laptop, log, close } = twoMachines();
  expect(await tools.t3_start!.run({ ...START, project: "studi-2", machine: "laptop" }, chat)).toStartWith(
    "Started T3 thread mcp:t2 in studi-2 on the laptop, using claude-opus-5-5.",
  );
  expect(
    await tools.t3_start!.run({ machine: "laptop", title: "Find the tax form", brief: "Find my W-2 PDF." }, chat),
  ).toStartWith("Started T3 thread mcp:t3 on the laptop, using claude-opus-5-5.");
  expect(laptop.launches()).toMatchObject([
    { projectId: `project:${STUDI}`, title: "Fix the login bug" },
    { projectId: "scratch", title: "Find the tax form", workspaceStrategy: { type: "root" } },
  ]);
  expect(threadCard(log.state().t3Threads["mcp:t3"]!, Date.now()).place).toBe("Working on the laptop");
  await expect(tools.t3_start!.run({ ...START, project: "bank", machine: "laptop" }, chat)).rejects.toThrow(
    "T3 Code on the laptop has no project called bank. It has studi-2.",
  );
  await expect(tools.t3_start!.run({ title: START.title, brief: START.brief }, chat)).rejects.toThrow(
    "Say which project the work is in.",
  );
  close();
});

test("a bot that starts on its own still asks before it uses the laptop when he didn't ask in chat", async () => {
  const { tools, ctx, laptop, log, cardAfter, close } = twoMachines();
  const origin: RunOrigin = { type: "handoff", fromBotId: "school" };
  const starting = tools.t3_start!.run({ ...START, project: "studi-2", machine: "laptop" }, { ...ctx, origin });
  const card = await cardAfter(0);
  expect(card.card).toMatchObject({ title: "Start coding work in studi-2 on the laptop?" });
  expect(laptop.launches()).toEqual([]);
  answerCard(log, card.id, { type: "approve" });
  expect(await starting).toStartWith("Started T3 thread mcp:t2 in studi-2 on the laptop");
  close();
});

test("the laptop sign-in is saved for him alone, reused after a restart and renewed when T3 drops it", async () => {
  const { dir, tools, ctx, t3, boot, laptop, close } = twoMachines();
  await tools.t3_thread!.run({ thread: ID }, ctx);
  expect(laptop.pairings()).toBe(1);
  const file = join(dir, "machines.json");
  expect(statSync(file).mode & 0o777).toBe(0o600);
  expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject([{ id: "env-laptop", name: "laptop" }]);
  t3.close();
  const again = boot();
  expect((await again.read(ID)).where).toBe("the laptop");
  expect(laptop.pairings()).toBe(1);
  laptop.signOut();
  expect((await again.read(ID)).where).toBe("the laptop");
  expect(laptop.pairings()).toBe(2);
  again.close();
  close();
});

test("a sleeping laptop is said once, keeps the last known state, and the card catches up when it wakes", async () => {
  const { tools, chat, laptop, log, told, put, until, settle, says, close } = twoMachines(HE_ASKED);
  says("Tell the vocabulary thread to use option B");
  await tools.t3_send!.run({ thread: ID, message: "Use option B." }, chat);
  laptop.sleep(true);
  await until(() => log.state().t3Threads[ID]?.away === true);
  await settle();
  const asleep = "T3 Code on the laptop isn't answering. It may be asleep, or T3 Code is closed there.";
  expect(told.map((t) => t.text)).toEqual([
    `[T3] Chitti can't read T3 thread "Prompting vocabulary gaps" (${ID}) right now. ${asleep} It keeps trying; the card shows the last known state.`,
  ]);
  expect(threadCard(log.state().t3Threads[ID]!, Date.now())).toMatchObject({
    status: "Running",
    ago: expect.stringMatching(/^T3 Code on the laptop isn't answering · /),
  });
  expect(await tools.t3_threads!.run({}, chat)).toStartWith(
    `the Mac: nothing open.\n\nthe laptop: ${asleep}\nLast known:\n- studi-2 · ${ID} "Prompting vocabulary gaps": running`,
  );
  await expect(tools.t3_thread!.run({ thread: "nope" }, chat)).rejects.toThrow(
    `Chitti couldn't look everywhere for that thread. ${asleep}`,
  );
  laptop.sleep(false);
  put({ runs: 2, latestRunId: run(2), updatedAt: new Date().toISOString() }, "Done with option B.");
  await until(() => told.length > 1);
  expect(told[1]!.text).toEndWith("finished.\nIts last message:\nDone with option B.");
  expect(log.state().t3Threads[ID]!.away).toBeUndefined();
  close();
});

test("he merges his own laptop thread's pull request through the same approval card", async () => {
  const { dir, tools, chat, laptop, log, put, cardAfter, close } = twoMachines(HE_ASKED);
  const url = "https://github.com/k/studi-2/pull/9";
  put({ pullRequests: [{ url, number: 9, state: "open" }] });
  const head = "a".repeat(40);
  writeFileSync(
    join(dir, "pr.json"),
    JSON.stringify({
      title: "Vocabulary",
      headRefName: "vocabulary",
      headRefOid: head,
      baseRefName: "main",
      additions: 1,
      deletions: 0,
      changedFiles: 1,
    }),
  );
  const merging = tools.t3_merge!.run({ thread: REF }, chat);
  const card = await cardAfter(0);
  expect(card.card).toMatchObject({ title: "Merge PR #9 into main?", about: { kind: "pr", pr: { headOid: head } } });
  expect(readFileSync(join(dir, "gh.log"), "utf8")).not.toContain("pr merge");
  answerCard(log, card.id, { type: "approve" });
  expect(await merging).toBe("Merged PR #9.");
  expect(laptop.messages()).toMatchObject([
    { threadId: ID, text: expect.stringMatching(/^Chitti merged PR #9 \(https/) },
  ]);
  close();
});

test("two bots can use his thread, and it stays with the bot that wrote to it last", async () => {
  const { tools, chat, log, says, close } = twoMachines(HE_ASKED);
  log.append({ type: "bot.created", bot: { ...cto, id: "school" } });
  says("Tell the vocabulary thread to use option B");
  await tools.t3_send!.run({ thread: ID, message: "Use option B." }, chat);
  log.append({
    type: "item.added",
    item: {
      kind: "user",
      id: "asked-school",
      botId: "school",
      at: Date.now(),
      text: "Tell the vocabulary thread to use option B",
    },
  });
  expect(await tools.t3_send!.run({ thread: ID, message: "Use option B." }, { ...chat, botId: "school" })).toStartWith(
    `Queued on ${ID}`,
  );
  expect(log.state().t3Threads[ID]).toMatchObject({ botId: "school", his: true });
  close();
});

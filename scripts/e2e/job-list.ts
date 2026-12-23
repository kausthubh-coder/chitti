import assert from "node:assert/strict";
import type { EventBody, JobMark } from "@chitti/core/protocol";
import { checkChat } from "./chat-fixture.ts";

const MINUTE = 60_000;
const history: { at: number; body: EventBody }[] = [];
const start = Date.now() - 30 * MINUTE;
const add = (minute: number, ...bodies: EventBody[]) =>
  history.push(...bodies.map((body) => ({ at: start + minute * MINUTE, body })));
const bot = (id: string, color: "blue" | "green", job: string): EventBody => ({
  type: "bot.created",
  bot: { id, color, blob: color === "blue" ? 1 : 2, job, task: "", apps: [], skills: [], createdAt: start },
});
const says = (botId: string, kind: "user" | "bot", minute: number, text: string): EventBody => ({
  type: "item.added",
  item: {
    id: `${botId}-${minute}`,
    botId,
    at: start + minute * MINUTE,
    text,
    ...(kind === "user" ? { kind } : { kind, harness: "claude" }),
  },
});
const mark = (botId: string, workId: string | undefined, ...marks: JobMark[]): EventBody => ({
  type: "list.marked",
  botId,
  listId: `list-${botId}`,
  ...(workId ? { workId } : {}),
  marks,
});
const done = (name: string): JobMark => ({ name, state: "done", note: "The site said thank you" });
const now = (name: string): JobMark => ({ name, state: "now" });

add(0, bot("career", "blue", "Applies to internships."), bot("reading", "green", "Reads papers."));

add(0.1, says("reading", "user", 0.1, "Read these five papers and tell me which one to cite."));
add(0.2, { type: "turn.started", botId: "reading", turnId: "read", harness: "claude" });
add(0.3, {
  type: "list.changed",
  botId: "reading",
  listId: "list-reading",
  title: "Papers",
  verb: "read",
  add: ["Attention", "ResNet", "Adam", "Dropout", "BatchNorm"],
});
add(1, mark("reading", undefined, now("Attention")));
add(3, mark("reading", undefined, done("Attention"), now("ResNet")));
add(5, mark("reading", undefined, done("ResNet"), now("Adam")));
add(7, mark("reading", undefined, done("Adam"), { name: "Dropout", state: "not-done", note: "behind a paywall" }));
add(8, mark("reading", undefined, now("BatchNorm")));
add(9, mark("reading", undefined, done("BatchNorm")));
add(9.5, says("reading", "bot", 9.5, "Cite ResNet. It has the result your section leans on."));
add(9.6, { type: "turn.ended", botId: "reading", turnId: "read", status: "completed" });

add(10, says("career", "user", 10, "Apply to the internships on my list. Start with the highest scores."));
add(10.1, { type: "turn.started", botId: "career", turnId: "apply", harness: "claude" });
add(10.2, {
  type: "list.changed",
  botId: "career",
  listId: "list-career",
  title: "Applications",
  verb: "sent",
  add: [
    "Goaly",
    "HP IQ",
    "Serval",
    "Samsung",
    "Gritt",
    "OpenMind",
    "Astera",
    "Kira",
    "Whisker",
    "Ibotta",
    "FUTO",
    "Firework",
  ],
});
add(10.3, {
  type: "work.started",
  botId: "career",
  workId: "helper",
  worker: "opus",
  task: "Half of the list",
  label: "Internship applications",
});
add(10.4, says("career", "bot", 10.4, "I'm on it. There are 12 on the list, and I've split them with a helper."));
add(12, mark("career", undefined, now("Goaly")));
add(15, mark("career", undefined, done("Goaly"), now("HP IQ")));
add(18, mark("career", undefined, done("HP IQ"), now("Serval")));
add(18.1, mark("career", "helper", now("Samsung")));
add(19, {
  type: "item.added",
  item: {
    kind: "card",
    id: "samsung",
    botId: "career",
    at: start + 19 * MINUTE,
    answer: null,
    waiter: { kind: "message", worker: "opus", workId: "helper", revision: 0 },
    card: {
      type: "approval",
      action: "submit",
      title: "Submit your application to Samsung for Software Intern?",
      rows: [["Role", "Software Intern"]],
      confirm: "Submit",
      decline: "Not now",
    },
  },
});
add(20, mark("career", "helper", now("Gritt")));
add(21, mark("career", undefined, done("Serval"), now("OpenMind")));
add(23, mark("career", "helper", done("Gritt"), { name: "Astera", state: "not-done", note: "they need a transcript" }));
add(25, mark("career", undefined, done("OpenMind")));
add(28, mark("career", "helper", now("Kira")));
add(29, mark("career", undefined, now("Whisker")));

await checkChat(
  "job-list",
  async ({ chitti, page, base, shot }) => {
    chitti.log.importHistory(history);
    const fits = async (where: string) =>
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
        0,
        `${where} is wider than the screen`,
      );
    await page.goto(`${base}/b/career`);
    const line = page.locator(".live-line");
    await line.getByText("5 of 12 sent, 1 waiting for you").waitFor();
    assert.match(await line.innerText(), /On Kira and Whisker now\. About \d+ min left\./);
    const rows = await line.locator("b, small").evaluateAll((parts) =>
      parts.map((part) => {
        const { top, bottom } = part.getBoundingClientRect();
        return { top, bottom, ground: getComputedStyle(part.parentElement!).backgroundColor };
      }),
    );
    assert.ok(rows[0]!.bottom <= rows[1]!.top + 1, "the two rows overlap");
    assert.equal(rows[0]!.ground, "rgba(0, 0, 0, 0)", "the work line has a badge behind it");
    await shot("working");
    await fits("the work line");
    await line.click();
    await page.getByText("Kira, with a helper").waitFor();
    await page.getByText("Waiting for you", { exact: true }).waitFor();
    await page.getByRole("button", { name: "3 left" }).waitFor();
    await page.getByRole("button", { name: "5 sent" }).waitFor();
    await page.getByRole("button", { name: "1 not sent: they need a transcript" }).click();
    await page.getByText("Astera", { exact: true }).waitFor();
    await shot("open");
    await fits("the open list");
    await page.goto(`${base}/b/reading`);
    const result = page.getByRole("button", { name: "Papers 4 of 5 read, 1 not read" });
    await result.waitFor();
    await shot("finished");
    await result.click();
    await page.getByRole("button", { name: "1 not read: behind a paywall" }).waitFor();
    await shot("finished-open");
    await fits("the finished list");
  },
  { empty: true },
);

import { expect, onTestFinished, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { activity } from "@chitti/core/chat.logic";
import { fileUrl } from "@chitti/core/files.logic";
import { browserResource, type Command } from "@chitti/core/protocol";
import { parseHTML } from "linkedom";
import { createChitti } from "../app.ts";
import type { Harness, TurnRequest } from "../harness/harness.ts";
import { startHttp } from "../http/server.ts";
import { trustLocal } from "../http/whoIs.ts";
import { readMeet } from "./meetPage.ts";

const url = "https://meet.google.com/abc-defg-hij";
const botId = "writer";
const fixture = (name: string) => readFileSync(join(import.meta.dir, "fixtures", `${name}.html`), "utf8");
const transcript = "Priya Shah: Ship on Friday.\nDev Patel: I'll send the checklist.\n";

async function until(assertion: () => void) {
  const deadline = performance.now() + 2500;
  for (;;) {
    try {
      return assertion();
    } catch (error) {
      if (performance.now() >= deadline) throw error;
      await Bun.sleep(5);
    }
  }
}

function boot() {
  const home = mkdtempSync(join(tmpdir(), "chitti-meet-"));
  const { document } = parseHTML(fixture("lobby"));
  const clicks: string[] = [];
  let joinedAs: string | undefined;
  let now = 0;
  let opened = 0;
  let closed = 0;
  let ticks = 0;
  const location = new URL(url);
  const step = new Function("document", "location", `return (${readMeet.toString()});`)(
    document,
    location,
  ) as typeof readMeet;
  document.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    const label = target.getAttribute("aria-label") ?? target.textContent?.trim() ?? "";
    clicks.push(label);
    if (label.startsWith("Turn off")) target.setAttribute("aria-label", label.replace("off", "on"));
    if (label === "Ask to join") {
      joinedAs = document.querySelector("input")?.value;
      document.body.innerHTML = "<main><p>Asking to join…</p></main>";
    }
    if (label === "Turn on captions") {
      target.setAttribute("aria-label", "Turn off captions");
      document.querySelector('[aria-label="Captions"]')?.removeAttribute("hidden");
    }
  });
  document.defaultView!.getComputedStyle = (element: Element) => (element as HTMLElement).style;
  const manager: Harness = {
    name: "claude",
    async run(request, emit) {
      const id = request.text.match(/\[Meeting ([\w-]+)\]/)?.[1];
      if (id) {
        const result = await call("read_meeting_transcript", { meetingId: id }, request);
        const data = JSON.parse(result.content[0].text) as { text: string; next: number | null };
        expect(data).toEqual({ text: transcript, next: null });
        emit({
          type: "text",
          itemId: "notes",
          text: `Priya said to ship Friday. Dev will send the checklist. [Transcript](page:meetings/${id}.txt)`,
          done: true,
        });
      } else if (request.text.includes(url)) {
        const result = await call("take_meeting_notes", { url }, request);
        expect(result.isError).toBe(false);
      }
      return { session: "notes", status: "completed", error: null };
    },
    steer: async () => false,
    account: async () => null,
    signIn: () => Promise.reject(new Error("no sign-in here")),
    limits: async () => null,
    close: async () => {},
  };
  const app = createChitti({
    home,
    toolsBaseUrl: "http://localhost",
    harnesses: { claude: manager },
    meeting: {
      async open(_botId, requestedUrl) {
        expect(requestedUrl).toBe(`${url}?hl=en`);
        opened++;
        return {
          async step(phase) {
            ticks++;
            return step(location.origin, location.pathname, phase, "Kausthubh's notes");
          },
          async close() {
            closed++;
          },
        };
      },
      now: () => now,
      pollMs: 1,
    },
  });
  onTestFinished(async () => {
    await app.close();
    rmSync(home, { recursive: true, force: true });
  });
  const send = (command: Command) => app.dispatch(crypto.randomUUID(), command);
  send({ type: "bot.create", id: botId, job: "Takes notes", apps: [] });
  async function call(name: string, args: unknown, request?: TurnRequest) {
    const tools = request?.tools ?? app.gateway.endpoint(botId);
    const response = await app.gateway.handle(
      new Request(tools.url, {
        method: "POST",
        headers: { authorization: `Bearer ${tools.token}`, "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
      }),
    );
    const body = (await response.json()) as { result: { content: [{ type: "text"; text: string }]; isError: boolean } };
    return body.result;
  }
  return {
    app,
    send,
    call,
    clicks,
    document,
    bot: () => app.log.state().bots[botId]!,
    card: () => Object.values(app.log.state().cards).findLast((card) => card.status === "open"),
    lease: () => app.log.state().leases[browserResource(botId)],
    opened: () => opened,
    closed: () => closed,
    joinedAs: () => joinedAs,
    async advance(ms: number) {
      now += ms;
      const next = ticks + 1;
      await until(() => expect(ticks).toBeGreaterThanOrEqual(next));
    },
  };
}

type MeetingTest = ReturnType<typeof boot>;

async function request(c: MeetingTest) {
  c.send({ type: "chat.send", botId, text: `Take notes in this meeting ${url}` });
  await until(() =>
    expect(c.card()?.card).toMatchObject({ type: "approval", action: "submit", confirm: "Ask to join" }),
  );
}

function answer(c: MeetingTest, type: "approve" | "decline", via: "call" | "notification" | "web" = "web") {
  return c.send({ type: "card.answer", botId, itemId: c.card()!.id, answer: { type }, via });
}

async function admit(c: MeetingTest) {
  await until(() => expect(c.joinedAs()).toBe("Kausthubh's notes"));
  c.document.body.innerHTML = fixture("admitted");
  await until(() => expect(activity(c.bot(), false)).toBe("In meeting"));
}

test("a chat request waits for card approval, then the manager posts notes and links the transcript", async () => {
  const c = boot();
  await request(c);
  expect(c.opened()).toBe(0);
  expect(c.lease()).toBeUndefined();
  expect(answer(c, "approve", "call").ok).toBe(false);
  expect(answer(c, "approve", "notification").ok).toBe(false);
  expect(c.opened()).toBe(0);
  const approved = c.card()!.id;
  expect(answer(c, "approve").ok).toBe(true);
  await admit(c);
  expect(c.bot().meeting?.approvalId).toBe(approved);
  expect(c.lease()?.holder).toBeDefined();
  expect(c.clicks).toEqual(["Turn off microphone", "Turn off camera", "Ask to join", "Turn on captions"]);
  const region = c.document.querySelector('[aria-label="Captions"]')!;
  region.innerHTML = fixture("captions");
  await c.advance(600);
  region.querySelector(".ygicle")!.textContent = "Ship on Friday.";
  await c.advance(600);
  c.document.body.innerHTML = fixture("ended");
  const text = () => c.bot().items.findLast((item) => item.kind === "bot")?.text;
  await until(() =>
    expect(text()).toMatch(/^Priya said to ship Friday\. Dev will send the checklist\. \[Transcript\]/),
  );
  const file = text()?.match(/page:(meetings\/[\w-]+\.txt)/)?.[1];
  expect(file).toBeDefined();
  const server = startHttp({
    port: 0,
    host: "127.0.0.1",
    webDist: "",
    version: "test",
    chitti: c.app,
    whoIs: trustLocal,
  });
  onTestFinished(() => server.stop(true));
  const response = await fetch(new URL(fileUrl(botId, file!), server.url));
  expect(response.status).toBe(200);
  expect(await response.text()).toBe(transcript);
  expect(c.closed()).toBe(1);
  expect(activity(c.bot(), false)).not.toBe("In meeting");
  expect(c.lease()).toBeUndefined();
});

test("a declined card never opens the meeting", async () => {
  const c = boot();
  await request(c);
  expect(answer(c, "decline").ok).toBe(true);
  await until(() => expect(c.card()).toBeUndefined());
  expect(c.opened()).toBe(0);
  expect(c.lease()).toBeUndefined();
});

test("a routine requests the same approval and leaves after ten minutes without admission", async () => {
  const c = boot();
  expect(
    c.send({
      type: "routine.add",
      botId,
      title: "Notes",
      prompt: `Take notes in ${url}`,
      schedule: { kind: "weekly", days: [1], time: "09:00" },
    }).ok,
  ).toBe(true);
  const routineId = Object.keys(c.app.log.state().routines)[0]!;
  c.send({ type: "routine.run", routineId });
  await until(() => expect(c.card()?.card).toMatchObject({ type: "approval", action: "submit" }));
  expect(c.opened()).toBe(0);
  answer(c, "approve");
  await until(() => expect(c.joinedAs()).toBe("Kausthubh's notes"));
  await c.advance(599_999);
  expect(c.closed()).toBe(0);
  await c.advance(1);
  await until(() =>
    expect(c.bot().items.at(-1)).toMatchObject({
      kind: "bot",
      text: "I wasn't let into the meeting within 10 minutes, so I left.",
    }),
  );
  expect(c.closed()).toBe(1);
  expect(c.lease()).toBeUndefined();
});

test("absence must be continuous for two minutes before leaving", async () => {
  const c = boot();
  await request(c);
  answer(c, "approve");
  await admit(c);
  const count = c.document.querySelector('[aria-label="Show everyone"] span')!;
  count.textContent = "1";
  await c.advance(1);
  await c.advance(119_999);
  expect(c.closed()).toBe(0);
  count.textContent = "2";
  await c.advance(1);
  count.textContent = "1";
  await c.advance(1);
  await c.advance(119_999);
  expect(c.closed()).toBe(0);
  await c.advance(1);
  await until(() => expect(c.closed()).toBe(1));
  expect(c.clicks.at(-1)).toBe("Leave call");
  expect(c.lease()).toBeUndefined();
});

test("stop in chat leaves the meeting and gives Chrome back", async () => {
  const c = boot();
  await request(c);
  answer(c, "approve");
  await admit(c);
  c.send({ type: "chat.send", botId, text: "stop taking notes" });
  await until(() => expect(c.lease()).toBeUndefined());
  expect(c.clicks.at(-1)).toBe("Leave call");
  expect(c.closed()).toBe(1);
});

test("the Stop button also cancels a pending meeting approval", async () => {
  const c = boot();
  await request(c);
  c.send({ type: "turn.stop", botId });
  await until(() => expect(c.card()).toBeUndefined());
  expect(c.opened()).toBe(0);
  expect(c.lease()).toBeUndefined();
});

test("a link pointing anywhere except to a standard Meet room cannot create an approval", async () => {
  const c = boot();
  for (const bad of [`${url}.evil.example`, url.replace("meet.google.com", "meet.google.com@evil.example")]) {
    expect(await c.call("take_meeting_notes", { url: bad })).toEqual({
      content: [{ type: "text", text: "Use a Google Meet room link like https://meet.google.com/abc-defg-hij." }],
      isError: true,
    });
  }
  expect(c.card()).toBeUndefined();
  expect(c.opened()).toBe(0);
});

test("a human Chrome takeover ends the meeting without giving their lease back", async () => {
  const c = boot();
  await request(c);
  answer(c, "approve");
  await admit(c);
  expect(c.send({ type: "screen.take", botId, screen: "tab", itemId: null }).ok).toBe(true);
  await until(() => expect(c.closed()).toBe(1));
  expect(c.lease()?.holder).toBe("you");
  expect(c.clicks).not.toContain("Leave call");
});

test("an unanswered join card closes when the meeting ends, and a late yes joins nothing", async () => {
  const c = boot();
  const ends_at = new Date(Date.now() + 200).toISOString();
  expect((await c.call("take_meeting_notes", { url, ends_at })).isError).toBe(false);
  const card = c.card()!;
  expect(structuredClone(card.card)).toMatchObject({ rows: expect.arrayContaining([["Ends", expect.any(String)]]) });
  await until(() => expect(c.app.log.state().cards[card.id]?.status).toBe("expired"));
  expect(c.send({ type: "card.answer", botId, itemId: card.id, answer: { type: "approve" } }).ok).toBe(false);
  expect(c.app.log.waitingCalls()).toEqual([]);
  expect(c.opened()).toBe(0);
  expect((await c.call("take_meeting_notes", { url, ends_at })).content[0].text).toBe("That meeting is already over.");
});

test("a join card with no known end time closes after an hour", async () => {
  const c = boot();
  const asked = Date.now();
  await c.call("take_meeting_notes", { url });
  const { card } = c.card()!;
  const left = (card.type === "approval" ? card.execution!.expiresAt : 0) - asked;
  expect(left).toBeGreaterThanOrEqual(60 * 60_000);
  expect(left).toBeLessThan(61 * 60_000);
});

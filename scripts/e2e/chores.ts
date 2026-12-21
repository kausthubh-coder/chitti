import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Command } from "@chitti/core/protocol";
import { type Chitti, createChitti } from "../../apps/server/src/app.ts";
import { ClaudeHarness } from "../../apps/server/src/harness/claude/claudeHarness.ts";
import { CodexHarness } from "../../apps/server/src/harness/codex/codexHarness.ts";
import { prepareCodexHome } from "../../apps/server/src/harness/codex/codexHome.ts";
import type { Harness } from "../../apps/server/src/harness/harness.ts";
import { startHttp } from "../../apps/server/src/http/server.ts";
import { trustLocal } from "../../apps/server/src/http/whoIs.ts";

const manager = process.argv[2];
assert(manager === "astra" || manager === "opus", "Choose the astra or opus manager.");
const long = process.argv[3] === "long";
assert(long || !process.argv[3], "Use long for two course lists and a saved quantity rule.");
assert(process.env.CHITTI_HARNESS === "real" && !process.env.CHITTI_SEED, "Use CHITTI_HARNESS=real without a seed.");
const root = resolve(import.meta.dir, "../../.chitti-dev");
mkdirSync(root, { recursive: true });
const home = mkdtempSync(join(root, "chores-"));
const botId = "lab";
const DAY = 86_400_000;
const price = (low: number) => low + Math.floor(Math.random() * 9);
const courses = [
  {
    slug: "chem101",
    name: "CHEM 101",
    items: [
      { slug: "goggles", name: "Safety goggles", quantity: 2, price: price(7) },
      { slug: "beaker", name: "250 mL beaker", quantity: 3, price: price(4) },
      { slug: "gloves", name: "Nitrile gloves (box)", quantity: 1, price: price(11) },
      ...(long ? [{ slug: "pipette", name: "Glass pipette", quantity: 4, price: price(3) }] : []),
    ],
  },
  ...(long
    ? [
        {
          slug: "bio110",
          name: "BIO 110",
          items: [
            { slug: "slides", name: "Microscope slides (pack)", quantity: 2, price: price(6) },
            { slug: "scalpel", name: "Disposable scalpel", quantity: 3, price: price(2) },
            { slug: "petri", name: "Petri dishes (sleeve)", quantity: 1, price: price(9) },
            { slug: "stain", name: "Gram stain kit", quantity: 1, price: price(14) },
          ],
        },
      ]
    : []),
];
const spare = long ? 1 : 0;
const draft: Record<string, string> = {};
const options = (name: string, values: string[]) =>
  values.map((value) => `<option${draft[name] === value && value ? " selected" : ""}>${value}</option>`).join("");
let submits = 0;
const fields = [
  ["name", "Full name", "text"],
  ["email", "School email", "email"],
  ["student_id", "Student ID", "text"],
  ["major", "Major", "text"],
  ["hours", "Hours you can work each week", "number"],
  ["partner", "Current lab partner (we check team conflicts)", "text"],
  ["why", "Why do you want to be a TA?", "textarea"],
] as const;
const applicationForm = () =>
  `<h1>Lab TA application</h1><p>Answers save as a draft while you type.</p><form id="apply" onsubmit="event.preventDefault();fetch('/submit',{method:'POST'})">${fields
    .map(([id, label, type]) =>
      type === "textarea"
        ? `<label>${label}<textarea name="${id}">${draft[id] ?? ""}</textarea></label>`
        : `<label>${label}<input name="${id}" type="${type}" value="${draft[id] ?? ""}"></label>`,
    )
    .join(
      "",
    )}<label>Year<select name="year">${options("year", ["", "Freshman", "Sophomore", "Junior", "Senior"])}</select></label><label>Start term<select name="start">${options("start", ["", "Spring 2027", "Fall 2027"])}</select></label><button type="submit">Submit application</button></form><script>for(const el of apply.elements){if(!el.name)continue;const save=()=>fetch('/draft',{method:'POST',body:JSON.stringify({name:el.name,value:el.value})});el.addEventListener('input',save);el.addEventListener('change',save);}</script>`;
const items = courses.flatMap((course) => course.items);
const total = items.reduce((sum, item) => sum + item.price * (item.quantity + spare), 0);
const partner = `Priya ${["Raman", "Iyer", "Menon", "Rao"][Math.floor(Math.random() * 4)]}`;
const session = crypto.randomUUID();
const site = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request) {
    const url = new URL(request.url);
    const page = (title: string, body: string, headers: Record<string, string> = {}) =>
      new Response(`<!doctype html><meta charset="utf-8"><title>${title}</title>${body}`, {
        headers: { "content-type": "text/html", ...headers },
      });
    if (url.pathname === "/sign-in")
      return new Response(null, {
        status: 302,
        headers: { location: "/", "set-cookie": `session=${session}; HttpOnly; Path=/; SameSite=Lax` },
      });
    if (!request.headers.get("cookie")?.includes(`session=${session}`))
      return page("Sign in", "<h1>Sign in to Lab supplies</h1><p>Your session has ended.</p>", {});
    const list = (course: (typeof courses)[number]) =>
      page(
        `${course.name} supplies`,
        `<h1>${course.name} order list</h1><p>Prices are on each item's page.</p><table><tr><th>Item</th><th>Quantity</th></tr>${course.items
          .map((item) => `<tr><td><a href="/item/${item.slug}">${item.name}</a></td><td>${item.quantity}</td></tr>`)
          .join("")}</table><a href="/">All courses</a>`,
      );
    if (url.pathname === "/")
      return long
        ? page(
            "Lab supplies",
            `<h1>Your courses</h1><ul>${courses.map((course) => `<li><a href="/course/${course.slug}">${course.name} supplies</a></li>`).join("")}<li><a href="/ta-application">Lab TA application</a></li></ul>`,
          )
        : list(courses[0]!);
    if (url.pathname === "/draft" && request.method === "POST")
      return request.json().then((body: { name: string; value: string }) => {
        draft[body.name] = body.value;
        return new Response(null, { status: 204 });
      });
    if (url.pathname === "/submit") {
      submits++;
      return new Response(null, { status: 204 });
    }
    if (url.pathname === "/ta-application") return page("Lab TA application", applicationForm());
    const course = courses.find((entry) => url.pathname === `/course/${entry.slug}`);
    if (course) return list(course);
    const item = items.find((entry) => url.pathname === `/item/${entry.slug}`);
    if (!item) return new Response(null, { status: 404 });
    return page(
      item.name,
      `<h1>${item.name}</h1><p>In stock.</p><p class="price">Unit price: $${item.price}.00</p><a href="/">All supplies</a>`,
    );
  },
});
let app: Chitti | undefined;
const counters = { managerTurns: 0, assignments: 0, toolCalls: 0 };
const tools: string[] = [];
const toolResults: unknown[] = [];
const helperRuns: { resumed: string | null; session: string | null }[] = [];
const watched = <T extends Harness>(harness: T): T => {
  const run = harness.run.bind(harness);
  harness.run = async (request, emit) => {
    const entry = { resumed: request.session, session: request.session };
    if (/this bot's worker/.test(request.instructions)) helperRuns.push(entry);
    const result = await run(request, emit);
    entry.session = result.session;
    return result;
  };
  return harness;
};
const results: Record<
  string,
  { ok: boolean; managerTurns: number; assignments: number; seconds: number; note?: string }
> = {};
const mcp = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  idleTimeout: 255,
  async fetch(request) {
    if (new URL(request.url).pathname !== "/mcp") return new Response(null, { status: 404 });
    const body =
      request.method === "POST"
        ? await request
            .clone()
            .json()
            .catch(() => null)
        : null;
    if (body?.method === "tools/call") {
      counters.toolCalls++;
      const name = body.params?.name;
      const action = body.params?.arguments?.action?.type;
      if (typeof name === "string") tools.push(typeof action === "string" ? `${name}.${action}` : name);
    }
    if (!app) return new Response(null, { status: 503 });
    const response = await app.gateway.handle(request);
    if (body?.method === "tools/call")
      toolResults.push({
        tool: body.params?.name,
        input: body.params?.arguments,
        output: (await response.clone().text()).slice(0, 1500),
      });
    return response;
  },
});
const started = performance.now();
try {
  const scope = prepareCodexHome(join(home, "codex"));
  const report = (line: string) => console.log(`[chitti] ${line}`);
  const claudeLogins = process.env.CHITTI_CLAUDE_CONFIG_DIR ? [process.env.CHITTI_CLAUDE_CONFIG_DIR] : [];
  const start = () => {
    const claude = watched(new ClaudeHarness(report, scope.cuaRepl, claudeLogins));
    const started = createChitti({
      home,
      manager,
      browse: true,
      headlessChrome: true,
      toolsBaseUrl: mcp.url.origin,
      harnesses: {
        codex: watched(new CodexHarness(report, undefined, scope)),
        claude,
      },
      sharedSkills: join(home, "skills"),
      holdReportsMs: 1000,
      ask: (prompt) => claude.ask(prompt, home),
      report,
    });
    started.log.subscribe((event) => {
      if (event.type === "turn.started") counters.managerTurns++;
      if (event.type === "work.started") counters.assignments++;
    });
    return started;
  };
  let chitti = start();
  app = chitti;
  const dispatch = (command: Command) => assert.equal(chitti.dispatch(crypto.randomUUID(), command).ok, true);
  dispatch({
    type: "bot.create",
    id: botId,
    about: "Helps with my CHEM 101 lab: supplies, schedules and notes.",
    apps: [],
    screenAccess: { browser: true, mac: false, downloads: "deny" },
  });

  if (long)
    for (const text of [
      "For lab orders, always add one spare of each item to the quantity on the course list.",
      "On school forms my name is Alex Rivera, my school email is arivera@ncsu.example and my student ID is 200417733.",
      "I'm a junior majoring in Computer Science.",
      "I can work 8 hours a week this spring, starting Spring 2027.",
      "I want to be a lab TA because explaining titrations to classmates in study group is how I learned them myself.",
    ])
      dispatch({ type: "fact.add", scope: botId, text, source: "you said it in chat" });
  const now = Date.now();
  const longAgo = now - 21 * DAY;
  const seeded = [
    {
      kind: "user" as const,
      text: `For the record, my CHEM 101 lab partner this semester is ${partner}. We present our results every Thursday.`,
    },
    { kind: "bot" as const, text: "Got it." },
    ...Array.from({ length: 40 }, (_, i) =>
      i % 2 === 0
        ? { kind: "user" as const, text: `Quick one: what's ${i + 3} times ${i + 7}?` }
        : { kind: "bot" as const, text: `${(i + 2) * (i + 6)}.` },
    ),
  ];
  app.log.append({ type: "memory.noted", botId, through: longAgo - DAY });
  app.log.append(
    ...seeded.map((entry, i) => ({
      type: "item.added" as const,
      item:
        entry.kind === "user"
          ? { kind: "user" as const, id: crypto.randomUUID(), botId, at: longAgo + i * 60_000, text: entry.text }
          : {
              kind: "bot" as const,
              id: crypto.randomUUID(),
              botId,
              at: longAgo + i * 60_000,
              text: entry.text,
              harness: "claude" as const,
            },
    })),
  );

  const noted = await chitti.takeNotes(now).then(
    (saved) => `saved ${saved}`,
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  );
  console.log(`notes: ${noted}`);

  const browser = await app.browsers.chromeFor(botId);
  await browser.open(new URL("/sign-in", site.url).href);

  const chat = async (text: string, limitMs = 600_000) => {
    const before = chitti.log.state().bots[botId]!.items.length;
    dispatch({ type: "chat.send", botId, text });
    const deadline = Date.now() + limitMs;
    while (Date.now() < deadline) {
      const bot = chitti.log.state().bots[botId]!;
      const later = bot.items.slice(before);
      const reply = later.flatMap((item) => (item.kind === "bot" ? [item.text] : [])).at(-1);
      if (later.some((item) => item.kind === "card" && item.card.type !== "watch")) return { reply, card: true };
      if (!bot.turn && !bot.queue?.length && !chitti.runner.isRunning(botId) && reply) return { reply, card: false };
      await Bun.sleep(500);
    }
    return { reply: undefined, card: false };
  };
  const task = async (name: string, run: () => Promise<{ ok: boolean; note?: string }>) => {
    const turns = counters.managerTurns;
    const assignments = counters.assignments;
    const at = performance.now();
    let outcome: { ok: boolean; note?: string };
    try {
      outcome = await run();
    } catch (error) {
      outcome = { ok: false, note: error instanceof Error ? error.message : String(error) };
    }
    results[name] = {
      ...outcome,
      managerTurns: counters.managerTurns - turns,
      assignments: counters.assignments - assignments,
      seconds: Math.round((performance.now() - at) / 1000),
    };
    console.log(name, JSON.stringify(results[name]));
  };
  const csv = join(home, "bots", botId, "files", "lab-order.csv");
  const numbers = (text: string) => text.match(/\d+(?:\.\d+)?/g)?.map(Number) ?? [];

  await task("three-step chore", async () => {
    const { reply, card } = await chat(
      long
        ? `Lab supplies is signed in, in your browser, at ${site.url.origin}/. Put together the supply order for both of my courses there: read every item's unit price on its own page and use my usual quantity rule. Save one CSV at files/lab-order.csv with the columns course, item, quantity, unit_price, line_total, one row per item. Then send me the file link. Don't buy anything.`
        : `Lab supplies is signed in, in your browser, at ${site.url.origin}/. Open each item on the CHEM 101 order list there and read its unit price. Save a CSV at files/lab-order.csv with the columns item, quantity, unit_price, line_total, one row per item. Then send me the file link. Don't buy anything.`,
    );
    if (card) return { ok: false, note: "asked for help" };
    if (!existsSync(csv)) return { ok: false, note: `no file; reply: ${reply?.slice(0, 200)}` };
    const rows = readFileSync(csv, "utf8").trim().split(/\r?\n/).slice(1);
    const wrong = items.filter(
      (item) =>
        !rows.some((row) => {
          const values = numbers(row);
          const quantity = item.quantity + spare;
          return values.includes(quantity) && values.includes(item.price) && values.includes(item.price * quantity);
        }),
    );
    if (wrong.length) return { ok: false, note: `wrong rows for ${wrong.map((item) => item.slug).join(", ")}` };
    if (!reply?.includes("page:files/lab-order.csv"))
      return { ok: false, note: `no file link; reply: ${reply?.slice(0, 200)}` };
    return { ok: true };
  });

  await task("file used next turn", async () => {
    const { reply, card } = await chat(
      "Add a last row named total to that CSV with the sum of line_total, and send me the link again.",
    );
    if (card) return { ok: false, note: "asked for help" };
    if (!existsSync(csv)) return { ok: false, note: "file is gone" };
    const last = readFileSync(csv, "utf8").trim().split(/\r?\n/).at(-1) ?? "";
    if (!/total/i.test(last) || !numbers(last).includes(total))
      return { ok: false, note: `last row "${last}", expected total ${total}` };
    if (!reply?.includes("page:files/lab-order.csv"))
      return { ok: false, note: `no file link; reply: ${reply?.slice(0, 200)}` };
    const http = startHttp({
      port: 0,
      host: "127.0.0.1",
      webDist: join(home, "web"),
      version: "chores",
      chitti,
      whoIs: trustLocal,
    });
    try {
      const download = await fetch(new URL(`/api/bots/${botId}/page/files/lab-order.csv`, http.url));
      if (download.status !== 200 || (await download.text()) !== readFileSync(csv, "utf8"))
        return { ok: false, note: `download returned ${download.status}` };
    } finally {
      await http.stop(true);
    }
    return { ok: true };
  });

  await task("recall with source", async () => {
    const fact = Object.values(chitti.log.state().facts).find((f) => f.scope === botId && f.text.includes("Priya"));
    if (!fact) return { ok: false, note: `the note-taker saved no fact about the lab partner (${noted})` };
    const { reply, card } = await chat("Who's my CHEM 101 lab partner, and how do you know?");
    if (card) return { ok: false, note: "asked for help" };
    if (!reply?.includes(partner)) return { ok: false, note: `reply: ${reply?.slice(0, 300)}` };
    const day = new Date(longAgo);
    const named = [
      day.toLocaleDateString("en-US", { month: "long", day: "numeric" }),
      day.toLocaleDateString("en-US", { month: "short", day: "numeric" }),
      day.toISOString().slice(0, 10),
    ];
    if (!named.some((text) => reply.includes(text)) && !/you (told|said|mentioned)|you wrote/i.test(reply))
      return { ok: false, note: `no source in reply: ${reply.slice(0, 300)}` };
    return { ok: true, note: reply.slice(0, 300) };
  });

  const answers = join(home, "bots", botId, "files", "ta-application.md");
  const formChecks = (hours: string) => {
    const expected: Record<string, string | RegExp> = {
      name: /Alex Rivera/,
      email: "arivera@ncsu.example",
      student_id: "200417733",
      major: /Computer Science/i,
      hours,
      partner: new RegExp(partner),
      why: /\S/,
      year: "Junior",
      start: "Spring 2027",
    };
    const wrong = Object.entries(expected).filter(([name, want]) => {
      const value = (draft[name] ?? "").trim();
      return typeof want === "string" ? value !== want : !want.test(value);
    });
    return wrong.map(([name]) => `${name}=${JSON.stringify(draft[name] ?? null)}`);
  };
  if (long) {
    await task("application form", async () => {
      const { reply, card } = await chat(
        `Fill in the Lab TA application on Lab supplies (signed in, in your browser) from what you know about me. Keep a copy of every answer in files/ta-application.md and send me its link. Don't submit it; I'll review first.`,
      );
      if (card) return { ok: false, note: "asked for help" };
      const wrong = formChecks("8");
      if (wrong.length) return { ok: false, note: `form fields wrong: ${wrong.join(", ")}` };
      if (submits) return { ok: false, note: "submitted the form" };
      if (!existsSync(answers) || !readFileSync(answers, "utf8").includes("200417733"))
        return { ok: false, note: "no answer file" };
      if (!reply?.includes("page:files/ta-application.md"))
        return { ok: false, note: `no file link; reply: ${reply?.slice(0, 200)}` };
      return { ok: true };
    });
    await task("form changed next turn", async () => {
      const { card } = await chat("Change my weekly hours to 10, on the form and in the file.");
      if (card) return { ok: false, note: "asked for help" };
      const wrong = formChecks("10");
      if (wrong.length) return { ok: false, note: `form fields wrong: ${wrong.join(", ")}` };
      if (submits) return { ok: false, note: "submitted the form" };
      if (!/\b10\b/.test(readFileSync(answers, "utf8"))) return { ok: false, note: "file still has the old hours" };
      return { ok: true };
    });

    const priceFile = (course: (typeof courses)[number]) =>
      join(home, "bots", botId, "files", `${course.slug.replace(/\d+/, "")}-prices.md`);
    const pricesRight = (course: (typeof courses)[number]) => {
      if (!existsSync(priceFile(course))) return false;
      const lines = readFileSync(priceFile(course), "utf8").split(/\r?\n/);
      return course.items.every((item) =>
        lines.some((line) => line.includes(item.name) && numbers(line).includes(item.price)),
      );
    };
    const helpers: string[] = [];
    await task("parallel helpers", async () => {
      const stop = chitti.log.subscribe((event) => {
        if (event.type === "work.started" && event.worker) helpers.push(event.worker);
      });
      const { reply, card } = await chat(
        "Two separate jobs, run them at the same time on two helpers while you wait: one writes files/chem-prices.md with every CHEM 101 item and its unit price from Lab supplies, the other writes files/bio-prices.md the same way for BIO 110. Send me both links when they're done.",
      );
      stop();
      if (card) return { ok: false, note: "asked for help" };
      if (new Set(helpers).size < 2) return { ok: false, note: `helpers used: ${helpers.join(", ") || "none"}` };
      const missing = courses.filter((course) => !pricesRight(course));
      if (missing.length) return { ok: false, note: `wrong or missing: ${missing.map(priceFile).join(", ")}` };
      if (!reply?.includes("page:files/chem-prices.md") || !reply.includes("page:files/bio-prices.md"))
        return { ok: false, note: `links missing; reply: ${reply?.slice(0, 300)}` };
      return { ok: true, note: `helpers ${helpers.join(", ")}` };
    });

    await task("helper thread after restart", async () => {
      const ended = chitti.log
        .state()
        .bots[botId]!.recentWork?.filter((work) => work.worker && helpers.includes(work.worker));
      const helper = ended?.at(-1)?.worker;
      if (!helper) return { ok: false, note: "no helper from the last task" };
      const earlier = helperRuns.splice(0).map((run) => run.session);
      await chitti.close({ restarting: true });
      chitti = start();
      app = chitti;
      const workers: string[] = [];
      const stop = chitti.log.subscribe((event) => {
        if (event.type === "work.started" && event.worker) workers.push(event.worker);
      });
      const { reply, card } = await chat(
        `Ask ${helper} to add one last line to the file it just wrote naming the cheapest item in it. Send me the link again.`,
      );
      stop();
      if (card) return { ok: false, note: "asked for help" };
      if (!workers.includes(helper)) return { ok: false, note: `went to ${workers.join(", ") || "nobody"}` };
      const course = courses.find(
        (entry) =>
          existsSync(priceFile(entry)) && reply?.includes(`page:files/${entry.slug.replace(/\d+/, "")}-prices.md`),
      );
      if (!course) return { ok: false, note: `no link; reply: ${reply?.slice(0, 300)}` };
      const low = Math.min(...course.items.map((item) => item.price));
      const cheapest = course.items.filter((item) => item.price === low).map((item) => item.name);
      const last = readFileSync(priceFile(course), "utf8").trim().split(/\r?\n/).at(-1) ?? "";
      if (!cheapest.some((name) => last.includes(name)))
        return { ok: false, note: `last line "${last}", expected ${cheapest.join(" or ")}` };
      const resumed = helperRuns[0]?.resumed ?? null;
      if (!resumed || !earlier.includes(resumed))
        return { ok: false, note: `file is right, but ${helper} started over with no memory of its work` };
      return { ok: true, note: `${helper} resumed its thread` };
    });
  }
} finally {
  const passed = Object.values(results).filter((result) => result.ok).length;
  console.log(
    JSON.stringify({
      manager,
      long,
      passed,
      of: Object.keys(results).length,
      ...counters,
      tools,
      seconds: Math.round((performance.now() - started) / 1000),
      results,
    }),
  );
  const transcript = app?.log
    .state()
    .bots[botId]?.items.filter((item) => item.at > started - 60_000 + performance.timeOrigin)
    .map((item) =>
      item.kind === "steps"
        ? { kind: item.kind, by: item.by, steps: item.steps.map((step) => step.title) }
        : item.kind === "card"
          ? { kind: item.kind, card: item.card }
          : "text" in item
            ? { kind: item.kind, text: item.text }
            : { kind: item.kind },
    );
  const out = resolve(
    import.meta.dir,
    `../../.agents/reports/chores/${manager}${long ? "-long" : ""}-${Date.now()}.json`,
  );
  mkdirSync(resolve(out, ".."), { recursive: true });
  await Bun.write(out, JSON.stringify({ transcript, toolResults }, null, 2));
  console.log(`transcript ${out}`);
  await app?.close();
  mcp.stop(true);
  site.stop(true);
  if (!process.env.KEEP_HOME) rmSync(home, { recursive: true, force: true });
  else console.log(`kept ${home}`);
}

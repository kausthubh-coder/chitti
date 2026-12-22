import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { toolFor } from "@chitti/core/cards.logic";
import type { Card, Command } from "@chitti/core/protocol";
import { chromium, firefox } from "playwright-core";
import { createChitti } from "../../apps/server/src/app.ts";
import { FakeHarness } from "../../apps/server/src/harness/fakeHarness.ts";
import { startHttp } from "../../apps/server/src/http/server.ts";
import { trustLocal } from "../../apps/server/src/http/whoIs.ts";

const engine = process.argv[2] === "firefox" ? "firefox" : "chrome";
const before = process.argv[3] === "before";
const out = resolve(".agents/reports/readable-cards", before ? "before" : "after");
mkdirSync(out, { recursive: true });

const JOB = `You find people worth writing to and draft the first note.

**Who counts**

- Founders and early engineers at robotics companies
- Alumni who answered a student in the last year
- Nobody he already wrote to this month

**How you write**

1. Read what they made and name one thing you liked
2. Ask one question they can answer in a minute
3. Never offer money. The travel budget is $120 a month

${"Keep each note short and plain, and show it to him before anything goes out. ".repeat(9)}`;
const LETTER = `Dear Acme team,

I have built line-following robots since school, and last summer I wrote the firmware for a two-wheeled balancer that ran for six hours on one charge.

${"I like problems where the software has to respect the hardware, and your team ships both. ".repeat(7)}

Thank you for reading,
Sam Rivera`;
const asked = { type: "approval", action: "submit", confirm: "Submit", decline: "Not now" } as const;
const FORM: [string, string][] = [
  ["Full name", "Sam Rivera"],
  ["Email", "sam@example.com"],
  ["Phone", "555 0142"],
  ["City", "Raleigh"],
  ["School", "Example State University"],
  ["Degree", "BS Computer Engineering"],
  ["Graduation", "May 2028"],
  ["GPA", "3.7"],
  ["Work permit", "Yes"],
  ["Needs sponsorship later", "Yes"],
  ["Start date", "May 17, 2027"],
  ["Hours a week", "40"],
  ["Relocate", "Yes"],
  ["Expected pay", "$38 an hour"],
  ["How did you hear about us", "A friend"],
  ["Languages", "C, C++, Python, TypeScript"],
  ["GitHub", "https://github.com/example/balancer"],
  ["Profile visibility", "Public to every recruiter on the site"],
];
const cards: Record<string, Card> = {
  "form-26": {
    ...asked,
    title: "Submit your application to Acme Robotics?",
    goal: "It's the firmware internship you starred on Monday.",
    site: "https://jobs.example.test",
    rows: [...FORM, ...Array.from({ length: 8 }, (_, i): [string, string] => [`Course ${i + 1}`, "Finished"])],
    written: [{ question: "Why do you want to work here?", text: LETTER }],
  },
  "form-5": { ...asked, title: "Submit the lab signup?", site: "https://lab.example.test", rows: FORM.slice(0, 5) },
  email: {
    ...asked,
    action: "send",
    title: "Send this to Dana?",
    confirm: "Send",
    rows: [["Account", "gmail/school (sam@example.com)"]],
    about: {
      kind: "email",
      email: { from: "sam@example.com", to: ["dana@example.com"], cc: [], subject: "Internship", body: LETTER },
    },
  },
  post: {
    ...asked,
    action: "post",
    title: "Post this to your profile?",
    confirm: "Post",
    site: "https://social.example.test",
    rows: [["Audience", "Public"]],
    preview: LETTER,
  },
  file: {
    ...asked,
    title: "Share your resume with Acme?",
    site: "https://drive.example.test",
    rows: [
      ["Shared with", "recruiting@acme.example"],
      ["Can", "View and download"],
    ],
    file: { name: "sam-rivera-resume.pdf", size: 184_320 },
  },
  delete: {
    ...asked,
    action: "delete",
    title: "Delete 7 old calendar events?",
    confirm: "Delete",
    rows: [
      ["Account", "cal/school (sam@example.com)"],
      ...Array.from({ length: 7 }, (_, i): [string, string] => [`Event ${i + 1}`, `Lab section, October ${i + 3}`]),
    ],
  },
  pay: {
    ...asked,
    action: "pay",
    title: "Pay $48.20 to renew sam.example?",
    confirm: "Pay",
    site: "https://names.example.test",
    rows: [["For", "1 year"]],
    payment: { amount: "$48.20", card: "Visa ending 4242" },
  },
  account: before
    ? {
        ...asked,
        action: "other",
        title: "Let travel use calendar/school/GOOGLECALENDAR_CREATE_EVENT?",
        confirm: "Allow",
        rows: [
          ["Account", "cal/school (sam@example.com)"],
          ["Tool", "GOOGLECALENDAR_CREATE_EVENT"],
        ],
        preview:
          '```json\n{\n  "calendar_id": "primary",\n  "summary": "Interview with Acme",\n  "start": {\n    "dateTime": "2027-01-12T10:00"\n  },\n  "attendees": [\n    "dana@example.com"\n  ],\n  "description": ""\n}\n```',
      }
    : {
        ...asked,
        action: "other",
        title: "Let Travel use Google Calendar?",
        confirm: "Allow",
        rows: [
          ["Account", "cal/school (sam@example.com)"],
          ["Does", "Create event"],
          ["Calendar", "primary"],
          ["Summary", "Interview with Acme"],
          ["Start", "2027-01-12T10:00"],
          ["Attendees", "dana@example.com"],
        ],
      },
  question: {
    type: "question",
    prompt: "Send this cover letter to Acme?",
    body: LETTER,
    options: [
      { key: "A", label: "Send it as written" },
      { key: "B", label: "Make it shorter" },
      { key: "C", label: "Don't apply" },
    ],
  },
  blocked: {
    type: "blocked",
    reason: "Acme wants a code from your phone",
    goal: "I need it to finish your application.",
    screen: "tab",
    target: null,
  },
  login: {
    type: "login-permission",
    host: "jobs.example.test",
    site: "Acme Careers",
    owner: null,
    reason: "To finish your application.",
  },
  phone: {
    type: "phone-access",
    plugin: "messages",
    action: "read your texts with Dana",
    reason: "To find the address.",
  },
  connect: {
    type: "connect",
    target: { kind: "app", app: "notion", name: "Notion", about: null },
    why: "So I can keep your application list there.",
  } as unknown as Card,
  dynamic: {
    type: "dynamic",
    title: "Three internships fit. Which should I apply to?",
    blocks: [
      {
        type: "facts",
        rows: [
          { label: "Closest", value: "Acme Robotics, 12 minutes by bus" },
          {
            label: "Why these three",
            value: "They hire second-year students, pay for the summer and work on real hardware.",
          },
        ],
      },
      {
        type: "choice",
        id: "pick",
        label: "Apply to",
        multiple: true,
        options: [{ label: "Acme Robotics" }, { label: "Birch Labs" }, { label: "Cedar Motors" }],
      },
    ],
    submit: "Apply",
    dismiss: "Not now",
  } as unknown as Card,
};
const settings: Record<string, Command> = {
  "settings-empty-job": { type: "bot.update", botId: "outreach", patch: { job: JOB } },
  "settings-replaces-job": { type: "bot.update", botId: "school", patch: { job: JOB } },
  "settings-apps": { type: "bot.update", botId: "school", patch: { apps: ["gmail/school", "notion"] } },
  "settings-delete-bot": { type: "bot.delete", botId: "school" },
};

const browser = await (engine === "chrome"
  ? chromium.launch({ channel: "chrome", headless: true })
  : firefox.launch({ headless: true }));
const problems: string[] = [];
async function run(theme: "light" | "dark", width: number) {
  const home = mkdtempSync(join(tmpdir(), "chitti-cards-"));
  const reservation = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  const { port } = reservation;
  const chitti = createChitti({
    home,
    toolsBaseUrl: `http://127.0.0.1:${port}`,
    harnesses: { codex: new FakeHarness("codex", 1), claude: new FakeHarness("claude", 1) },
    sharedSkills: join(home, "skills"),
  });
  reservation.stop();
  const server = startHttp({
    port,
    host: "127.0.0.1",
    webDist: resolve("apps/web/dist"),
    version: "test",
    chitti,
    whoIs: trustLocal,
  });
  const ctx = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, colorScheme: theme });
  try {
    const page = await ctx.newPage();
    page.on("pageerror", (error) => problems.push(`${theme} ${width}: ${error.message}`));
    page.setDefaultTimeout(10_000);
    await ctx.addInitScript((value) => localStorage.setItem("chitti-theme", value), theme);
    const bot = (id: string, name: string, job: string, apps: string[] = []) =>
      assert(chitti.dispatch(crypto.randomUUID(), { type: "bot.create", id, name, job, apps }).ok);
    bot("travel", "Travel", "Make travel plans");
    bot("outreach", "Outreach", "");
    bot("school", "School", "Track classes, due dates and exams.", ["gmail/school", "github"]);
    assert(
      chitti.dispatch(crypto.randomUUID(), {
        type: "routine.add",
        botId: "school",
        title: "Monday sweep",
        prompt: "List what is due this week.",
        schedule: { kind: "weekly", time: "07:00", days: [1] },
      }).ok,
    );
    await page.goto(`http://127.0.0.1:${port}/b/travel`);
    const open = () =>
      chitti.log.state().bots.travel!.items.findLast((item) => item.kind === "card" && !item.answer)?.id;
    const look = async (name: string, id: string) => {
      const card = page.locator(`#request-${id}`);
      await card.waitFor();
      await page.waitForTimeout(200);
      await page.screenshot({ path: join(out, `${engine}-${theme}-${width}-${name}.png`) });
      if (before) return;
      const at = `${engine} ${theme} ${width} ${name}`;
      const text = await card.innerText();
      if (/[{}]|\bbotId\b|GOOGLECALENDAR|[a-f0-9]{16}/.test(text)) problems.push(`${at}: raw values on the card`);
      if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1))
        problems.push(`${at}: too wide`);
      const spills = await page.evaluate(() =>
        [...document.querySelectorAll(".acard")].some((node) => {
          const edge = node.getBoundingClientRect().right;
          return [...node.querySelectorAll("b, small, dd, dt, p, span")].some(
            (part) => part.getBoundingClientRect().right > edge + 1,
          );
        }),
      );
      if (spills) problems.push(`${at}: text runs off a card`);
      const buttons = card.locator(".cbtns, .cops").last();
      if (await buttons.count()) {
        const seen = async (where: string) => {
          const box = await buttons.boundingBox();
          const composer = await page.locator(".comp").first().boundingBox();
          const covered = await buttons.evaluate((node) =>
            [...node.querySelectorAll("button")].some((button) => {
              const { left, top, width: wide, height } = button.getBoundingClientRect();
              return !button.contains(document.elementFromPoint(left + wide / 2, top + height / 2));
            }),
          );
          if (covered) problems.push(`${at}: something covers a button ${where}`);
          if (!box || !composer || box.y < 0 || box.y + box.height > composer.y + 1)
            problems.push(`${at}: buttons out of view ${where}`);
        };
        await seen("folded");
        for (const more of await card.locator(".cshowall, .cfolded summary").all()) await more.click();
        await card.evaluate((node) => node.scrollIntoView({ block: "start" }));
        await page.waitForTimeout(150);
        await seen("unfolded");
        await page.screenshot({ path: join(out, `${engine}-${theme}-${width}-${name}-open.png`) });
      }
    };
    const close = (id: string) =>
      chitti.dispatch(crypto.randomUUID(), {
        type: "card.answer",
        botId: "travel",
        itemId: id,
        answer: { type: "dismissed" },
      });
    for (const [name, card] of Object.entries(cards)) {
      chitti.log.append({
        type: "item.added",
        item: {
          kind: "card",
          answer: null,
          id: name,
          botId: "travel",
          at: Date.now(),
          waiter: { kind: "tool", turnId: null, tool: toolFor(card) },
          card,
        },
      });
      await look(name, name);
      if (!close(name).ok)
        chitti.dispatch(crypto.randomUUID(), {
          type: "card.answer",
          botId: "travel",
          itemId: name,
          answer: { type: "decline" },
        });
      await page
        .locator(`section#request-${name}:has(.cbtns, .cops)`)
        .waitFor({ state: "detached" })
        .catch(() => {
          problems.push(`${name} did not close`);
        });
    }
    for (const [name, command] of Object.entries(settings)) {
      const said = chitti.dispatch(crypto.randomUUID(), {
        type: "chat.send",
        botId: "travel",
        text: `manage_chitti: ${JSON.stringify({ command })}`,
      });
      assert(said.ok);
      const deadline = Date.now() + 8_000;
      while (!open() && Date.now() < deadline) await Bun.sleep(50);
      const id = open();
      assert(id, `${name} showed no card`);
      await look(name, id);
      assert(
        chitti.dispatch(crypto.randomUUID(), {
          type: "card.answer",
          botId: "travel",
          itemId: id,
          answer: { type: "decline" },
        }).ok,
      );
      while (chitti.log.state().bots.travel!.turn && Date.now() < deadline) await Bun.sleep(50);
    }
    console.log(`done ${engine}-${theme}-${width}`);
  } finally {
    await ctx.close();
    server.stop(true);
    await chitti.close();
    rmSync(home, { recursive: true, force: true });
  }
}
try {
  await Promise.all((["light", "dark"] as const).flatMap((theme) => [390, 1440].map((width) => run(theme, width))));
} finally {
  await browser.close();
}
for (const problem of problems) console.error(problem);
process.exit(problems.length ? 1 : 0);

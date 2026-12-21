import { expect, onTestFinished, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HarnessName } from "@chitti/core/protocol";
import { answerForModel } from "../cards/answers.logic.ts";
import { createCards } from "../cards/cards.ts";
import { decide } from "../commands/commands.logic.ts";
import { openEventLog } from "../events/eventLog.ts";
import { screenInstructions } from "./instructions.logic.ts";
import { newScriptFolderProblem, resolveScriptFolder, SCRIPT_ACCESS_ASKED, scriptAccessTool } from "./scriptAccess.ts";

function fakeHome() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "chitti-home-")));
  onTestFinished(() => rmSync(home, { recursive: true, force: true }));
  for (const dir of ["dev/career-ops", "dev/notes", ".chitti/secrets", ".ssh", "Library/Keychains"])
    mkdirSync(join(home, dir), { recursive: true });
  writeFileSync(join(home, "dev", "cv.md"), "cv");
  symlinkSync(join(home, ".ssh"), join(home, "dev", "keys"));
  symlinkSync(join(home, "dev", "career-ops"), join(home, "career"));
  return home;
}

test("a script folder must be a real project folder inside his home, never home itself, a dot folder or Library", () => {
  const home = fakeHome();
  const project = join(home, "dev", "career-ops");
  expect(resolveScriptFolder("~/dev/career-ops", home)).toEqual({ folder: project });
  expect(resolveScriptFolder(` ${project} `, home)).toEqual({ folder: project });
  expect(resolveScriptFolder("~/career", home)).toEqual({ folder: project });
  const spelling = { problem: "Give the folder as a full path, like ~/dev/career-ops." };
  expect(resolveScriptFolder("dev/career-ops", home)).toEqual(spelling);
  expect(resolveScriptFolder("~", home)).toEqual(spelling);
  const notHome = { problem: "Pick a folder inside his home folder, not the home folder itself." };
  expect(resolveScriptFolder(home, home)).toEqual(notHome);
  expect(resolveScriptFolder("~/", home)).toEqual(notHome);
  expect(resolveScriptFolder("~/dev/..", home)).toEqual(notHome);
  expect(resolveScriptFolder(tmpdir(), home)).toEqual(notHome);
  const appData = { problem: "That folder holds app data, settings or secrets. Pick a project folder instead." };
  expect(resolveScriptFolder("~/.chitti/secrets", home)).toEqual(appData);
  expect(resolveScriptFolder("~/.ssh", home)).toEqual(appData);
  expect(resolveScriptFolder("~/dev/keys", home)).toEqual(appData);
  expect(resolveScriptFolder("~/Library/Keychains", home)).toEqual(appData);
  expect(resolveScriptFolder("~/dev/missing", home)).toEqual({ problem: "There's no folder at ~/dev/missing." });
  expect(resolveScriptFolder("~/dev/cv.md", home)).toEqual({ problem: "~/dev/cv.md is a file, not a folder." });
});

function setup(manager: HarnessName = "claude") {
  const home = fakeHome();
  const log = openEventLog(join(home, "events.sqlite"));
  log.append({
    type: "bot.created",
    bot: {
      id: "jobs",
      name: "Jobs",
      color: "blue",
      blob: 0,
      about: "",
      task: "",
      apps: [],
      skills: [],
      createdAt: 0,
      screenAccess: { browser: true, mac: true, downloads: "ask" },
    },
  });
  let n = 0;
  const newId = () => `id-${++n}`;
  const cards = createCards(log, newId);
  const tool = scriptAccessTool({ log, home, managerHarness: () => manager, show: cards.show });
  const ask = (input: Record<string, unknown>) =>
    tool.run(tool.input.parse(input), { botId: "jobs", signal: new AbortController().signal });
  const cardsOf = () => log.state().bots.jobs!.items.filter((item) => item.kind === "card");
  const answer = (itemId: string, type: "approve" | "decline") =>
    log.commit(newId(), (state) =>
      decide(state, { type: "card.answer", botId: "jobs", itemId, answer: { type } }, Date.now(), newId),
    );
  return { home, log, ask, cardsOf, answer, newId };
}

test("request_script_access shows one Allow card, and his Allow gives the bot exactly that grant", async () => {
  const { home, log, ask, cardsOf, answer } = setup();
  const project = join(home, "dev", "career-ops");
  const why = "Record the Forward Networks application in the tracker";
  expect(await ask({ folder: "~/dev/career-ops", internet: true, why })).toBe(SCRIPT_ACCESS_ASKED);
  const [posted] = cardsOf();
  expect(posted?.kind === "card" && posted.card).toEqual({
    type: "approval",
    action: "other",
    title: `Let Jobs's scripts reach the internet and write in ${project}?`,
    rows: [
      ["Folder", project],
      ["Internet", "Its scripts can reach any site"],
      ["Why", why],
    ],
    reviewInChat: true,
    scriptAccess: { internet: true, folder: project },
    confirm: "Allow",
    decline: "Not now",
  });
  expect(log.state().cards[posted!.id]?.waiter).toEqual({ kind: "message" });

  expect(await ask({ folder: project, internet: true, why })).toBe(SCRIPT_ACCESS_ASKED);
  expect(cardsOf()).toHaveLength(1);

  expect(answer(posted!.id, "approve")).toMatchObject({ ok: true });
  expect(log.state().bots.jobs!.bot.screenAccess).toEqual({
    browser: true,
    mac: true,
    downloads: "ask",
    scripts: { internet: true, folders: [project] },
  });
  expect(await ask({ folder: "~/career", why })).toBe(`You already have that: your scripts can write in ${project}.`);
  expect(await ask({ internet: true, why })).toBe("You already have that: your scripts can reach the internet.");
  expect(cardsOf()).toHaveLength(1);
});

test("a declined script access card is not asked again until he writes, and bad asks get a plain answer", async () => {
  const { home, log, ask, cardsOf, answer, newId } = setup();
  const why = "Save scan results";
  await ask({ folder: "~/dev/notes", why });
  const [first] = cardsOf();
  answer(first!.id, "decline");
  expect(log.state().bots.jobs!.bot.screenAccess?.scripts).toBeUndefined();
  expect(await ask({ folder: "~/dev/notes", why })).toBe(
    "He said no to this. Don't ask again unless he brings it up; tell him briefly what you'll do instead.",
  );
  expect(cardsOf()).toHaveLength(1);
  log.commit(newId(), (state) =>
    decide(state, { type: "chat.send", botId: "jobs", text: "ok try the notes folder again" }, Date.now(), newId),
  );
  expect(await ask({ folder: "~/dev/notes", why })).toBe(SCRIPT_ACCESS_ASKED);
  expect(cardsOf()).toHaveLength(2);

  expect(await ask({ folder: "~/.ssh", why })).toBe(
    "That folder holds app data, settings or secrets. Pick a project folder instead.",
  );
  expect(await ask({ folder: home, why })).toBe("Pick a folder inside his home folder, not the home folder itself.");
  await expect(ask({ why })).rejects.toThrow("Ask for a folder, the internet, or both.");
  expect(cardsOf()).toHaveLength(2);
});

test("script internet is refused while Codex runs the chat, and a fifth folder waits for him to remove one", async () => {
  const codex = setup("codex");
  expect(await codex.ask({ internet: true, why: "Scan job boards" })).toBe(
    "Script internet works only while Claude runs this bot's chat, and Codex runs it now, so scripts stay offline. Use Chrome for web pages, or ask only for a folder.",
  );
  expect(await codex.ask({ folder: "~/dev/notes", why: "Save notes" })).toBe(SCRIPT_ACCESS_ASKED);

  const full = setup();
  full.log.append({
    type: "bot.updated",
    botId: "jobs",
    patch: {
      screenAccess: { browser: true, mac: true, downloads: "ask", scripts: { folders: ["/a", "/b", "/c", "/d"] } },
    },
  });
  expect(await full.ask({ folder: "~/dev/notes", why: "Save notes" })).toBe(
    "This bot already has 4 script folders. Ask him to remove one in its settings first.",
  );
  expect(full.cardsOf()).toHaveLength(0);
});

test("a folder set from a client is checked like one the bot asks for, and folders it already has are kept", () => {
  const { home, log } = setup();
  const project = join(home, "dev", "career-ops");
  const update = (folders: string[]) =>
    decide(
      log.state(),
      {
        type: "bot.update",
        botId: "jobs",
        patch: { screenAccess: { browser: true, mac: true, downloads: "ask", scripts: { folders } } },
      },
      Date.now(),
      () => "x",
    );
  expect(newScriptFolderProblem(log.state(), update([project]), home)).toBeNull();
  expect(newScriptFolderProblem(log.state(), update([join(home, ".ssh")]), home)).toBe(
    "That folder holds app data, settings or secrets. Pick a project folder instead.",
  );
  expect(newScriptFolderProblem(log.state(), update([join(home, "career")]), home)).toBe(
    `Give ${join(home, "career")} as its real path, ${project}.`,
  );
  log.append({
    type: "bot.updated",
    botId: "jobs",
    patch: { screenAccess: { browser: true, mac: true, downloads: "ask", scripts: { folders: ["/gone"] } } },
  });
  expect(newScriptFolderProblem(log.state(), update(["/gone", project]), home)).toBeNull();
  expect(newScriptFolderProblem(log.state(), update(["/gone", "/also-gone"]), home)).toBe(
    "There's no folder at /also-gone.",
  );
});

test("the bot hears what he allowed, and its instructions say what scripts may do", () => {
  const card = {
    type: "approval" as const,
    action: "other" as const,
    title: "Let Jobs's scripts reach the internet and write in ~/dev/career-ops?",
    rows: [],
    reviewInChat: true as const,
    scriptAccess: { internet: true as const, folder: "/Users/k/dev/career-ops" },
    confirm: "Allow",
    decline: "Not now",
  };
  expect(answerForModel(card, { type: "approve" }, "card-1")).toBe(
    "Kausthubh allowed it: your scripts can now reach the internet and write in ~/dev/career-ops. Run the script again. If it still fails the same way, this turn started with the old limits: tell him in one line, and it works from his next message.",
  );
  expect(answerForModel(card, { type: "decline" }, "card-1")).toBe(
    `Kausthubh said no to "${card.title}". Don't do it; tell him briefly what you'll do instead.`,
  );
  const bot = { id: "jobs", color: "blue" as const, blob: 0, about: "", task: "", apps: [], skills: [], createdAt: 0 };
  const closed = screenInstructions(bot);
  expect(closed).toContain(
    "Your scripts (Bash, node, python) write only in your own folder and have no internet unless he allows more. If a job needs a script to write in another folder or reach a site, the manager calls request_script_access once to ask him for that folder or the internet. A script can't start a browser of its own, such as Playwright's Chromium: the sandbox stops it. To turn an HTML file into a PDF, call make_pdf instead; for any other job that needs a script's own browser, say so.",
  );
  expect(closed.some((line) => line.startsWith("He lets this bot's scripts"))).toBe(false);
  expect(
    screenInstructions({
      ...bot,
      screenAccess: { browser: true, mac: true, downloads: "ask", scripts: { folders: ["/Users/k/dev/career-ops"] } },
    }),
  ).toContain("He lets this bot's scripts write in ~/dev/career-ops.");
  expect(
    screenInstructions({
      ...bot,
      screenAccess: { browser: true, mac: true, downloads: "ask", scripts: { internet: true } },
    }),
  ).toContain(
    "He lets this bot's scripts reach the internet. Script internet works only in Claude sessions; on Codex, scripts stay offline. It goes through the proxy in HTTPS_PROXY and scripts get no DNS, so a tool that looks up names itself needs its proxy option, such as CAREER_OPS_TRUST_PROXY_EGRESS=1 for career-ops' scan.",
  );
});

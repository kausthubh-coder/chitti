import { expect, onTestFinished, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pageStatus } from "@chitti/core/livePages.logic";
import { Command } from "@chitti/core/protocol";
import { createChitti } from "../app.ts";
import { botFolder } from "../bots/folders.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import type { HarnessEvent, TurnRequest, TurnResult } from "../harness/harness.ts";

class Scripted extends FakeHarness {
  act: () => Promise<string> = async () => "Done.";
  override async run(_: TurnRequest, emit: (event: HarnessEvent) => void): Promise<TurnResult> {
    emit({ type: "session", session: "s" });
    emit({ type: "accepted" });
    const text = await this.act();
    emit({ type: "text", itemId: "said", text, done: true });
    return { session: "s", status: "completed", error: null };
  }
}

const MORNING = { kind: "weekly", time: "08:00", days: [0, 1, 2, 3, 4, 5, 6] };

function start() {
  const home = mkdtempSync(join(tmpdir(), "chitti-pages-"));
  const claude = new Scripted("claude", 1);
  const app = createChitti({ home, toolsBaseUrl: "http://127.0.0.1:1", manager: "opus", harnesses: { claude } });
  onTestFinished(async () => {
    await app.close();
    rmSync(home, { recursive: true, force: true });
  });
  const command = (given: unknown) => app.dispatch(crypto.randomUUID(), Command.parse(given));
  command({ type: "bot.create", id: "career", job: "Find internships.", apps: [] });
  const folder = botFolder(home, "career");
  mkdirSync(join(folder, "pages"), { recursive: true });
  const write = (path: string, text: string) => writeFileSync(join(folder, path), text);
  const save = async (input: Record<string, unknown>) => {
    const { url, token } = app.gateway.endpoint("career", "manager");
    const response = await app.gateway.handle(
      new Request(url, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "save_page", arguments: input },
        }),
      }),
    );
    const { result } = (await response.json()) as { result: { content: { text: string }[]; isError?: boolean } };
    return { said: result.content[0]!.text, failed: result.isError === true };
  };
  const pages = () => Object.values(app.log.state().pages ?? {});
  const shown = async () => (await app.pages.serve(pages()[0]!.id, null)).text();
  const cards = () => app.log.state().bots.career!.items.filter((item) => item.kind === "page");
  const refresh = async () => {
    command({ type: "routine.run", routineId: pages()[0]!.routineId });
    for (let i = 0; i < 600 && (app.runner.isRunning("career") || pages()[0]?.updating || i < 5); i++)
      await Bun.sleep(5);
  };
  return { home, folder, app, claude, command, write, save, pages, shown, cards, refresh };
}

test("a saved page shows once in the chat, and saving the same file again updates it", async () => {
  const t = start();
  t.write("pages/jobs.html", '<div class="card" data-part="Applications">Bosch</div>');
  expect((await t.save({ title: "Job applications", html: "pages/jobs.html" })).said).toContain("is in the chat");
  const [page] = t.pages();
  expect(t.cards()).toMatchObject([{ pageId: page!.id, title: "Job applications" }]);
  expect(await t.shown()).toContain("Bosch</div>");

  t.write("pages/jobs.html", '<div class="card">Cisco</div>');
  expect((await t.save({ title: "Job applications", html: "pages/jobs.html" })).said).toStartWith("Updated.");
  expect(t.pages()).toMatchObject([{ id: page!.id, version: 2 }]);
  expect(t.cards()).toHaveLength(1);
  expect(await t.shown()).toContain("Cisco");
  expect(await t.shown()).not.toContain("Bosch");

  await t.save({ title: "Job applications", html: "pages/jobs.html", show: true });
  expect(t.cards()).toHaveLength(2);
});

test("a page is served sandboxed with no network, in his theme, with its data kept inside the script tag", async () => {
  const t = start();
  t.write("pages/jobs.html", "<p id=who></p><script>who.textContent = data.name</script>");
  t.write("pages/jobs.json", JSON.stringify({ name: "</script><img src=x onerror=alert(1)>" }));
  await t.save({ title: "Jobs <now>", html: "pages/jobs.html", data: "pages/jobs.json" });
  const response = await t.app.pages.serve(t.pages()[0]!.id, "dark");
  const policy = response.headers.get("content-security-policy")!;
  expect(policy).toStartWith("sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox;");
  expect(policy).toContain("default-src 'none'");
  expect(policy).toContain("connect-src 'none'");
  expect(policy).not.toContain("allow-same-origin");
  expect(policy).not.toContain("https:");
  const html = await response.text();
  expect(html).toContain('data-theme="dark"');
  expect(html).toContain("<h1>Jobs &#60;now&#62;</h1>");
  expect(html).not.toContain("</script><img");
  expect(html).toContain("\\u003c/script>");
  expect((await t.app.pages.serve("nope", null)).status).toBe(404);
});

test("pictures, styles and scripts from the folder are packed in; the internet and other folders are refused", async () => {
  const t = start();
  t.write("pages/dot.svg", "<svg/>");
  t.write("pages/more.css", ".x{color:red}");
  t.write("pages/more.js", "window.more = 1");
  t.write(
    "pages/jobs.html",
    '<!doctype html><html><head><title>Old</title><meta http-equiv="refresh" content="0;url=https://x.test"><link rel="stylesheet" href="more.css"><script src="more.js"></script></head><body><img src="dot.svg"><a href="https://bosch.test/job">Job</a></body></html>',
  );
  expect((await t.save({ title: "Jobs", html: "pages/jobs.html" })).failed).toBe(false);
  const html = await t.shown();
  expect(html).toContain(`src="data:image/svg+xml;base64,${Buffer.from("<svg/>").toString("base64")}"`);
  expect(html).toContain("<style>.x{color:red}</style>");
  expect(html).toContain("<script>window.more = 1</script>");
  expect(html).toContain('href="https://bosch.test/job"');
  expect(html).not.toContain("http-equiv");
  expect(html).not.toContain("Old</title>");

  symlinkSync("/etc/hosts", join(t.folder, "pages/hosts.css"));
  for (const body of [
    '<img src="https://track.test/p.png">',
    '<script src="//cdn.test/chart.js"></script>',
    '<img src="../../../secret.png">',
    '<link rel="stylesheet" href="hosts.css">',
  ]) {
    t.write("pages/jobs.html", body);
    expect((await t.save({ title: "Jobs", html: "pages/jobs.html" })).failed).toBe(true);
  }
  expect((await t.save({ title: "Jobs", html: "../other/jobs.html" })).failed).toBe(true);
  expect(await t.shown()).toBe(html);
});

test("a refresh is a routine: it saves a new version, and a failed one keeps the last good page and says so", async () => {
  const t = start();
  t.write("pages/jobs.html", "<p>one</p>");
  await t.save({
    title: "Jobs",
    html: "pages/jobs.html",
    refresh: { schedule: MORNING, how: "Read the jobs email." },
  });
  const { routineId } = t.pages()[0]!;
  expect(t.app.log.state().routines[routineId!]).toMatchObject({
    botId: "career",
    title: "Update Jobs",
    schedule: MORNING,
    enabled: true,
  });
  expect(t.app.log.state().routines[routineId!]!.prompt).toContain("Read the jobs email.");

  t.claude.act = async () => {
    expect(pageStatus(t.pages()[0]!, Date.now())).toBe("Updating…");
    t.write("pages/jobs.html", "<p>two</p>");
    await t.save({ title: "Jobs", html: "pages/jobs.html" });
    return "[quiet]";
  };
  await t.refresh();
  expect(t.pages()[0]).toMatchObject({ version: 2, routineId });
  expect(t.pages()[0]!.problem).toBeUndefined();
  expect(await t.shown()).toContain("two");

  t.claude.act = async () => {
    t.write("pages/jobs.html", '<img src="https://x.test/a.png">');
    return (await t.save({ title: "Jobs", html: "pages/jobs.html" })).said;
  };
  await t.refresh();
  expect(t.pages()[0]!.version).toBe(2);
  expect(pageStatus(t.pages()[0]!, Date.now())).toStartWith("Couldn't update today, ");
  expect(await t.shown()).toContain("two");

  t.write("pages/jobs.html", "<p>three</p>");
  await t.save({ title: "Jobs", html: "pages/jobs.html" });
  expect(pageStatus(t.pages()[0]!, Date.now())).toStartWith("Updated today, ");

  await t.save({ title: "Jobs", html: "pages/jobs.html", refresh: null });
  expect(t.app.log.state().routines).toEqual({});
  expect(t.pages()[0]!.routineId).toBeUndefined();
});

test("a page can refresh every few hours until a day, and an end that has passed is refused", async () => {
  const t = start();
  t.write("pages/jobs.html", "<p>one</p>");
  const save = (until: string) =>
    t.save({
      title: "Jobs",
      html: "pages/jobs.html",
      refresh: { schedule: { kind: "every", minutes: 120, until }, how: "Read the email." },
    });
  const refused = await save("2020-01-01T09:00");
  expect(refused.failed).toBe(true);
  expect(refused.said).toContain("It would end before it runs. Pick a later end.");
  expect(t.pages()).toEqual([]);
  expect((await save("2099-01-01T09:00")).failed).toBe(false);
  expect(Object.values(t.app.log.state().routines)).toMatchObject([
    { title: "Update Jobs", schedule: { kind: "every", minutes: 120, until: "2099-01-01T09:00" } },
  ]);
});

test("removing a page or its bot removes the refresh and the stored copy", async () => {
  const t = start();
  t.write("pages/jobs.html", "<p>one</p>");
  const save = () =>
    t.save({ title: "Jobs", html: "pages/jobs.html", refresh: { schedule: MORNING, how: "Read the email." } });
  const gone = async (path: string) => {
    for (let i = 0; i < 200 && existsSync(path); i++) await Bun.sleep(5);
    return !existsSync(path);
  };
  await save();
  const first = t.pages()[0]!.id;
  expect(readdirSync(join(t.home, "pages", first))).toEqual(["1.html"]);
  expect(t.command({ type: "page.remove", pageId: first })).toMatchObject({ ok: true });
  expect(t.app.log.state().routines).toEqual({});
  expect(await gone(join(t.home, "pages", first))).toBe(true);
  expect((await t.app.pages.serve(first, null)).status).toBe(404);
  expect(t.command({ type: "page.remove", pageId: first })).toMatchObject({ ok: false });

  await save();
  const second = t.pages()[0]!.id;
  t.command({ type: "bot.delete", botId: "career" });
  expect(t.pages()).toEqual([]);
  expect(await gone(join(t.home, "pages", second))).toBe(true);
});

test("a message about a part keeps his words apart from the page's, and a page that isn't the bot's is refused", async () => {
  const t = start();
  t.write("pages/jobs.html", "<p>one</p>");
  await t.save({ title: "Jobs", html: "pages/jobs.html" });
  const part = { pageId: t.pages()[0]!.id, name: "Applications", text: "Bosch" };
  expect(t.command({ type: "chat.send", botId: "career", text: "Sort these", part })).toMatchObject({ ok: true });
  expect(t.app.log.state().bots.career!.items.find((item) => item.kind === "user")).toMatchObject({
    text: "Sort these",
    part: { ...part, title: "Jobs", file: "pages/jobs.html" },
  });
  t.command({ type: "bot.create", id: "other", job: "Else.", apps: [] });
  expect(t.command({ type: "chat.send", botId: "other", text: "Sort these", part })).toMatchObject({ ok: false });
});

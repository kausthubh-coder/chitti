import { expect, onTestFinished, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Command } from "@chitti/core/protocol";
import { createChitti } from "../app.ts";
import { botFolder } from "../bots/folders.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";

const ORIGIN = "https://pages.example.test";

function start() {
  const home = mkdtempSync(join(tmpdir(), "chitti-share-"));
  const seen = { words: "Bosch" };
  const app = createChitti({
    home,
    toolsBaseUrl: "http://127.0.0.1:1",
    manager: "opus",
    harnesses: { claude: new FakeHarness("claude", 1) },
    webhookOrigin: ORIGIN,
    freezePage: async (_live, framed) => ({
      html: framed(`<p>${seen.words}</p>`),
      words: seen.words,
      picture: new Uint8Array([255, 216, 255]),
    }),
  });
  onTestFinished(async () => {
    await app.close();
    rmSync(home, { recursive: true, force: true });
  });
  const command = (given: unknown) => app.dispatch(crypto.randomUUID(), Command.parse(given));
  command({ type: "bot.create", id: "career", job: "Find internships.", apps: [] });
  mkdirSync(join(botFolder(home, "career"), "pages"), { recursive: true });
  const call = async (name: string, input: Record<string, unknown>) => {
    const { url, token } = app.gateway.endpoint("career", "manager");
    const response = await app.gateway.handle(
      new Request(url, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: input } }),
      }),
    );
    const { result } = (await response.json()) as { result: { content: { text: string }[]; isError?: boolean } };
    return { said: result.content[0]!.text, failed: result.isError === true };
  };
  const save = (words: string) => {
    seen.words = words;
    writeFileSync(join(botFolder(home, "career"), "pages", "jobs.html"), `<p>${words}</p>`);
    return call("save_page", { title: "Jobs", html: "pages/jobs.html" });
  };
  const page = () => Object.values(app.log.state().pages ?? {})[0]!;
  const asked = () =>
    Object.values(app.log.state().cards).filter(({ card, status }) => card.type === "approval" && status === "open");
  const answer = (type: "approve" | "decline") =>
    command({ type: "card.answer", botId: "career", itemId: asked()[0]!.id, answer: { type } });
  const until = async (done: () => boolean) => {
    for (let i = 0; i < 400 && !done(); i++) await Bun.sleep(5);
    expect(done()).toBe(true);
  };
  const open = (url: string) => app.sharing.serve(url.split("/p/")[1]!);
  const copies = () => {
    try {
      return readdirSync(join(home, "shared-pages"));
    } catch {
      return [];
    }
  };
  return { app, call, command, save, page, asked, answer, until, open, copies, seen };
}

test("a page goes public only after his yes, stays as he saw it, and goes away when he turns it off", async () => {
  const t = start();
  await t.save("Bosch");
  expect((await t.call("share_page", { html: "pages/jobs.html" })).said).toStartWith("Approval card shown.");
  const [card] = t.asked();
  expect(card!.card).toMatchObject({ title: "Make “Jobs” public?", shot: `/api/cards/${card!.id}/shot` });
  expect(await t.app.approvalShot(card!.id)).toEqual(Buffer.from([255, 216, 255]));
  expect(t.page().share).toBeUndefined();

  await t.save("Private news");
  t.answer("approve");
  await t.until(() => t.page().share !== undefined);
  const { url } = t.page().share!;
  expect(url).toMatch(/^https:\/\/pages\.example\.test\/p\/[A-Za-z0-9_-]{43}$/);
  const response = await t.open(url);
  expect(response.status).toBe(200);
  expect(response.headers.get("content-security-policy")).not.toContain("allow-scripts");
  expect(response.headers.get("x-robots-tag")).toContain("noindex");
  const html = await response.text();
  expect(html).toContain("<p>Bosch</p>");
  expect(html).toContain("A copy from today");
  expect(html).not.toContain("<script");

  await t.save("Newer private news");
  expect(await (await t.open(url)).text()).toContain("<p>Bosch</p>");

  t.seen.words = "Cisco";
  await t.call("share_page", { html: "pages/jobs.html" });
  expect(await (await t.open(url)).text()).toContain("<p>Bosch</p>");
  t.answer("approve");
  await t.until(() => t.page().share!.copy !== card!.id);
  expect(t.page().share!.url).toBe(url);
  expect(await (await t.open(url)).text()).toContain("<p>Cisco</p>");

  expect(t.command({ type: "page.unshare", pageId: t.page().id })).toMatchObject({ ok: true });
  expect((await t.open(url)).status).toBe(404);
  await t.until(() => t.copies().length === 0);
  expect(t.command({ type: "page.unshare", pageId: t.page().id })).toMatchObject({ ok: false });
});

test("asking again leaves one card, for the newest copy", async () => {
  const t = start();
  await t.save("Bosch");
  await t.app.sharing.askForHim(t.page().id);
  const [older] = t.asked();
  t.seen.words = "Cisco";
  await t.app.sharing.askForHim(t.page().id);
  const [newer] = t.asked();
  expect(t.asked()).toHaveLength(1);
  expect(newer!.id).not.toBe(older!.id);
  await t.until(() => t.copies().length === 1);
  t.answer("approve");
  await t.until(() => t.page().share !== undefined);
  expect(await (await t.open(t.page().share!.url)).text()).toContain("<p>Cisco</p>");

  await t.app.sharing.askForHim(t.page().id);
  expect(t.asked()[0]!.card).toMatchObject({ confirm: "Replace it", decline: "Keep the old copy" });
});

test("his no keeps the page private and throws the copy away", async () => {
  const t = start();
  await t.save("Bosch");
  expect(await t.app.sharing.askForHim(t.page().id)).toBeNull();
  expect(t.copies()).toEqual([`${t.asked()[0]!.id}.html`]);
  t.answer("decline");
  await t.until(() => t.copies().length === 0);
  expect(t.page().share).toBeUndefined();
});

test("his yes to one copy never publishes a page that was removed", async () => {
  const t = start();
  await t.save("Bosch");
  await t.app.sharing.askForHim(t.page().id);
  t.command({ type: "page.remove", pageId: t.page().id });
  t.answer("approve");
  await t.until(() => t.copies().length === 0);
  expect(t.app.log.state().pages).toEqual({});
});

test("removing a shared page or its bot takes the public copy down", async () => {
  for (const gone of ["page.remove", "bot.delete"]) {
    const t = start();
    await t.save("Bosch");
    await t.app.sharing.askForHim(t.page().id);
    t.answer("approve");
    await t.until(() => t.page().share !== undefined);
    const { url } = t.page().share!;
    t.command({ type: gone, pageId: t.page().id, botId: "career" });
    expect((await t.open(url)).status).toBe(404);
    await t.until(() => t.copies().length === 0);
  }
});

test("a page with a secret, or a rule that says never, asks nothing and shares nothing", async () => {
  const t = start();
  await t.save("Portal password: hunter2");
  const refused = await t.call("share_page", { html: "pages/jobs.html" });
  expect(refused.failed).toBe(true);
  expect(refused.said).toContain('next to "password"');
  expect(refused.said).not.toContain("hunter2");

  await t.save("Bosch");
  t.command({
    type: "rule.save",
    draft: { botId: null, kinds: ["post"], where: { type: "anywhere" }, says: "never" },
  });
  expect((await t.call("share_page", { html: "pages/jobs.html" })).failed).toBe(true);
  expect(t.asked()).toEqual([]);
  expect(t.copies()).toEqual([]);
});

import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { shownFilesUrl } from "@chitti/core/files.logic";
import { type ChatItem, type FileGroup, ShownFiles } from "@chitti/core/protocol";
import { ITEMS_KEPT } from "@chitti/core/state.logic";
import { createChitti } from "../app.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import { startHttp } from "../http/server.ts";
import { trustLocal } from "../http/whoIs.ts";

const home = mkdtempSync(join(tmpdir(), "chitti-shown-files-"));
const chitti = createChitti({
  home,
  harnesses: { claude: new FakeHarness("claude", 5, 0), codex: new FakeHarness("codex", 5, 0) },
  toolsBaseUrl: "http://127.0.0.1:1",
});
const http = (whoIs: typeof trustLocal) =>
  startHttp({ port: 0, host: "127.0.0.1", version: "test", webDist: join(home, "web"), chitti, whoIs });
const server = http(trustLocal);
const stranger = http(async () => null);
const folder = (botId: string) => join(home, "bots", botId);

const list = async (botId: string, group: FileGroup | null = null, from = 0) =>
  ShownFiles.parse(await (await fetch(new URL(shownFilesUrl(botId, group, from), server.url))).json());

let at = 0;
const wrote = (botId: string, paths: string[]): ChatItem => ({
  kind: "user",
  id: `item-${++at}`,
  botId,
  at,
  text: "",
  attachments: paths.map((path) => ({ path })),
});
const said = (botId: string, text: string): ChatItem => ({
  kind: "bot",
  id: `item-${++at}`,
  botId,
  at,
  text,
  harness: "claude",
});
const show = (...items: ChatItem[]) =>
  chitti.log.append(...items.map((item) => ({ type: "item.added" as const, item })));

beforeAll(() => {
  for (const id of ["study", "infra", "busy"]) {
    chitti.log.append({
      type: "bot.created",
      bot: { id, color: "teal", blob: 0, job: "", task: "", apps: [], skills: [], createdAt: 1 },
    });
    mkdirSync(join(folder(id), "files"), { recursive: true });
  }
});

afterAll(async () => {
  await server.stop(true);
  await stranger.stop(true);
  await chitti.close();
  rmSync(home, { recursive: true, force: true });
});

test("a bot's file list has what its own chat showed, and says when a file is gone", async () => {
  for (const path of ["files/photo.jpg", "report.html", "notes.pdf", "scratch.py", ".env"])
    writeFileSync(join(folder("study"), path), "x");
  writeFileSync(join(folder("infra"), "infra.pdf"), "x");
  show(
    wrote("study", ["files/photo.jpg"]),
    said("study", "[Report](page:report.html) and [notes](page:notes.pdf)"),
    said("infra", "[Bill](page:infra.pdf)"),
    said("study", "The [report](page:report.html) again"),
  );
  const names = async (group: FileGroup | null) => (await list("study", group)).files.map(({ path }) => path);
  expect(await names(null)).toEqual(["report.html", "notes.pdf", "files/photo.jpg"]);
  expect(await names("page")).toEqual(["report.html"]);
  expect(await names("image")).toEqual(["files/photo.jpg"]);
  expect(await names("document")).toEqual(["notes.pdf"]);

  unlinkSync(join(folder("study"), "notes.pdf"));
  expect((await list("study")).files.map(({ mine, missing }) => ({ mine, missing }))).toEqual([
    { mine: false, missing: false },
    { mine: false, missing: true },
    { mine: true, missing: false },
  ]);
});

test("a path out of the bot's folder never shows as a file that is there", async () => {
  writeFileSync(join(home, "outside.txt"), "outside");
  symlinkSync(join(home, "outside.txt"), join(folder("infra"), "link.txt"));
  writeFileSync(join(folder("infra"), ".hidden.txt"), "hidden");
  const before = (await list("infra")).total;
  show(
    wrote("infra", ["../../outside.txt", "/etc/hosts", ".hidden.txt", "files/../.hidden.txt"]),
    said("infra", "[a](page:../../outside.txt) [b](page:%2e%2e/study/report.html) [c](page:.hidden.txt)"),
  );
  expect((await list("infra")).total).toBe(before);
  show(said("infra", "[link](page:link.txt)"));
  expect((await list("infra")).files[0]).toMatchObject({ path: "link.txt", missing: true });
});

test("files from messages the app no longer keeps are listed, 50 at a time", async () => {
  show(
    ...Array.from({ length: 60 }, (_, i) => wrote("busy", [`files/${i}.pdf`])),
    ...Array.from({ length: ITEMS_KEPT }, () => said("busy", "Still working on it")),
  );
  expect(chitti.log.state().bots.busy!.items.some(({ kind }) => kind === "user")).toBe(false);
  const first = await list("busy");
  const second = await list("busy", null, first.files.length);
  expect([first.total, first.files.length, second.files.length]).toEqual([60, 50, 10]);
  expect([...first.files, ...second.files].map(({ path }) => path)).toEqual(
    Array.from({ length: 60 }, (_, i) => `files/${59 - i}.pdf`),
  );
});

test("unknown bots, bad pages and strangers get no list", async () => {
  const status = async (path: string, at = server) => (await fetch(new URL(path, at.url))).status;
  expect(await status("/api/bots/nobody/files")).toBe(404);
  expect(await status("/api/bots/..%2Fstudy/files")).toBe(404);
  expect(await status("/api/bots/study/files?kind=secrets")).toBe(400);
  expect(await status("/api/bots/study/files?from=-1")).toBe(400);
  expect(await status("/api/bots/study/files?from=x")).toBe(400);
  expect(await status("/api/bots/study/files", stranger)).toBe(403);
  chitti.log.append({ type: "bot.deleted", botId: "study" });
  expect(await status("/api/bots/study/files")).toBe(404);
});

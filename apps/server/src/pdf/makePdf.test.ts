import { expect, onTestFinished, test } from "bun:test";
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openEventLog } from "../events/eventLog.ts";
import { createToolGateway, type ToolRole } from "../tools/gateway.ts";
import { makePdfTool } from "./makePdf.ts";
import type { renderPdf } from "./renderPdf.ts";

const TWO_PAGES = new TextEncoder().encode(
  "%PDF-1.4\n1 0 obj << /Type /Pages /Count 2 /Kids [2 0 R 3 0 R] >>\n2 0 obj << /Type /Page >>\n3 0 obj << /Type/Page >>\n%%EOF",
);

type RenderCall = { root: string; html: string };

function setup(render?: typeof renderPdf, timeoutMs?: number) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "chitti-pdf-home-")));
  onTestFinished(() => rmSync(home, { recursive: true, force: true }));
  const chittiHome = join(home, ".chitti");
  const own = join(chittiHome, "bots", "jobs");
  const career = join(home, "dev", "career-ops");
  for (const dir of [
    join(own, "files"),
    join(career, "output", "acme"),
    join(career, ".cache"),
    join(home, "dev", "other"),
  ])
    mkdirSync(dir, { recursive: true });
  writeFileSync(join(own, "files", "cv.html"), "<p>mine</p>");
  writeFileSync(join(career, "output", "acme", "cv.html"), "<p>acme</p>");
  writeFileSync(join(career, ".cache", "cv.html"), "<p>hidden</p>");
  writeFileSync(join(career, "notes.txt"), "notes");
  writeFileSync(join(home, "dev", "other", "cv.html"), "<p>other</p>");
  writeFileSync(join(home, "dev", "other", "secret.pdf"), "keep me");
  const log = openEventLog(join(home, "events.sqlite"));
  log.append({
    type: "bot.created",
    bot: {
      id: "jobs",
      name: "Jobs",
      color: "blue",
      blob: 0,
      job: "",
      task: "",
      apps: [],
      skills: [],
      createdAt: 0,
      screenAccess: { browser: true, mac: true, downloads: "ask", scripts: { folders: [career] } },
    },
  });
  const renders: RenderCall[] = [];
  const tool = makePdfTool({
    log,
    botsHome: chittiHome,
    userHome: home,
    timeoutMs,
    render:
      render ??
      (async ({ root, html }) => {
        renders.push({ root, html });
        return TWO_PAGES;
      }),
  });
  const gateway = createToolGateway("http://127.0.0.1:1", [tool]);
  async function rpc(body: Record<string, unknown>, role: ToolRole) {
    const { url, token } = gateway.endpoint("jobs", role, role === "worker" ? "primary" : undefined);
    const response = await gateway.handle(
      new Request(url, {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, ...body }),
      }),
    );
    return (await response.json()).result;
  }
  async function makePdf(args: Record<string, unknown>, role: ToolRole = "worker") {
    const result = await rpc({ method: "tools/call", params: { name: "make_pdf", arguments: args } }, role);
    return { text: result.content[0].text as string, isError: result.isError as boolean };
  }
  const listed = async (role: ToolRole) =>
    ((await rpc({ method: "tools/list" }, role)).tools as { name: string }[]).map((t) => t.name);
  return { home, own, career, renders, makePdf, listed, log };
}

const refused = (text: string) => ({ text, isError: true });

test("the manager and workers both get make_pdf", async () => {
  const { listed } = setup();
  expect(await listed("manager")).toEqual(["make_pdf"]);
  expect(await listed("worker")).toEqual(["make_pdf"]);
});

test("a page in the bot's own folder prints into its own folder", async () => {
  const { own, renders, makePdf } = setup();
  expect(await makePdf({ html: join(own, "files", "cv.html"), pdf: join(own, "files", "cv.pdf") })).toEqual({
    text: `Saved ${join(own, "files", "cv.pdf")}: 2 pages, 1 KB.`,
    isError: false,
  });
  expect(renders).toEqual([{ root: own, html: join(own, "files", "cv.html") }]);
  expect(readFileSync(join(own, "files", "cv.pdf"))).toEqual(Buffer.from(TWO_PAGES));
});

test("a page in a granted script folder is served from that folder and its PDF can replace an old one", async () => {
  const { career, renders, makePdf } = setup();
  writeFileSync(join(career, "output", "acme", "cv.pdf"), "old");
  const result = await makePdf(
    { html: "~/dev/career-ops/output/acme/cv.html", pdf: "~/dev/career-ops/output/acme/cv.pdf" },
    "manager",
  );
  expect(result).toEqual({ text: `Saved ${join(career, "output", "acme", "cv.pdf")}: 2 pages, 1 KB.`, isError: false });
  expect(renders).toEqual([{ root: career, html: join(career, "output", "acme", "cv.html") }]);
  expect(readFileSync(join(career, "output", "acme", "cv.pdf"))).toEqual(Buffer.from(TWO_PAGES));
});

test("a page or a PDF outside the bot's folders is refused, also when a symlink inside points out", async () => {
  const { home, own, career, renders, makePdf } = setup();
  const outside = (path: string) =>
    refused(
      `${path} is outside this bot's folder and the folders its scripts may write in. Use one of those, or have the manager ask him for that folder with request_script_access.`,
    );
  expect(await makePdf({ html: "~/dev/other/cv.html", pdf: "~/dev/career-ops/cv.pdf" })).toEqual(
    outside("~/dev/other/cv.html"),
  );
  expect(await makePdf({ html: "~/dev/career-ops/output/acme/cv.html", pdf: "~/dev/other/cv.pdf" })).toEqual(
    outside("~/dev/other/cv.pdf"),
  );
  symlinkSync(join(home, "dev", "other", "cv.html"), join(career, "linked.html"));
  expect(await makePdf({ html: join(career, "linked.html"), pdf: join(own, "cv.pdf") })).toEqual(
    outside(join(career, "linked.html")),
  );
  symlinkSync(join(home, "dev", "other"), join(career, "out"));
  expect(await makePdf({ html: join(own, "files", "cv.html"), pdf: join(career, "out", "cv.pdf") })).toEqual(
    outside(join(career, "out", "cv.pdf")),
  );
  expect(
    await makePdf({ html: join(own, "..", "..", "..", "dev", "other", "cv.html"), pdf: join(own, "a.pdf") }),
  ).toEqual(outside(join(own, "..", "..", "..", "dev", "other", "cv.html")));
  expect(renders).toEqual([]);
  expect(existsSync(join(home, "dev", "other", "cv.pdf"))).toBe(false);
});

test("a symlink already at the PDF's path is refused and left alone", async () => {
  const { home, career, renders, makePdf } = setup();
  const target = join(home, "dev", "other", "secret.pdf");
  symlinkSync(target, join(career, "output", "acme", "cv.pdf"));
  expect(
    await makePdf({ html: "~/dev/career-ops/output/acme/cv.html", pdf: "~/dev/career-ops/output/acme/cv.pdf" }),
  ).toEqual(refused("~/dev/career-ops/output/acme/cv.pdf is a link. Save the PDF at a path that isn't one."));
  expect(readlinkSync(join(career, "output", "acme", "cv.pdf"))).toBe(target);
  expect(readFileSync(target, "utf8")).toBe("keep me");
  expect(renders).toEqual([]);
});

test("wrong extensions, relative paths, hidden folders, hard links and missing files are refused", async () => {
  const { home, career, renders, makePdf } = setup();
  const pdf = "~/dev/career-ops/output/acme/cv.pdf";
  expect(await makePdf({ html: "~/dev/career-ops/notes.txt", pdf })).toEqual(
    refused("~/dev/career-ops/notes.txt isn't an .html file."),
  );
  expect(
    await makePdf({ html: "~/dev/career-ops/output/acme/cv.html", pdf: "~/dev/career-ops/output/acme/cv.png" }),
  ).toEqual(refused("~/dev/career-ops/output/acme/cv.png must end in .pdf."));
  expect(await makePdf({ html: "dev/career-ops/output/acme/cv.html", pdf })).toEqual(
    refused("Give each path in full, like ~/dev/career-ops/output/acme/cv.html."),
  );
  symlinkSync(join(career, "notes.txt"), join(career, "notes.html"));
  expect(await makePdf({ html: "~/dev/career-ops/notes.html", pdf })).toEqual(
    refused("~/dev/career-ops/notes.html isn't an .html file."),
  );
  expect(await makePdf({ html: "~/dev/career-ops/.cache/cv.html", pdf })).toEqual(
    refused(
      "~/dev/career-ops/.cache/cv.html is in a hidden folder. Move it to a folder whose name doesn't start with a dot.",
    ),
  );
  linkSync(join(home, "dev", "other", "cv.html"), join(career, "hard.html"));
  expect(await makePdf({ html: "~/dev/career-ops/hard.html", pdf })).toEqual(
    refused("Chitti can't read ~/dev/career-ops/hard.html: it's a hard link or changed while being checked."),
  );
  expect(await makePdf({ html: "~/dev/career-ops/missing.html", pdf })).toEqual(
    refused("There's no file at ~/dev/career-ops/missing.html."),
  );
  expect(await makePdf({ html: "~/dev/career-ops/output/acme/cv.html", pdf: "~/dev/career-ops/nope/cv.pdf" })).toEqual(
    refused("There's no folder at ~/dev/career-ops/nope."),
  );
  writeFileSync(join(career, "big.html"), Buffer.alloc(5 * 1024 * 1024 + 1, 32));
  expect(await makePdf({ html: "~/dev/career-ops/big.html", pdf })).toEqual(
    refused("~/dev/career-ops/big.html is over 5 MB, too big to print."),
  );
  expect(renders).toEqual([]);
});

test("a folder that was granted and then removed no longer counts", async () => {
  const { log, renders, makePdf } = setup();
  log.append({
    type: "bot.updated",
    botId: "jobs",
    patch: { screenAccess: { browser: true, mac: true, downloads: "ask" } },
  });
  expect(
    (await makePdf({ html: "~/dev/career-ops/output/acme/cv.html", pdf: "~/dev/career-ops/cv.pdf" })).isError,
  ).toBe(true);
  expect(renders).toEqual([]);
});

test("one PDF at a time per bot", async () => {
  const gate = Promise.withResolvers<void>();
  const printing = Promise.withResolvers<void>();
  const { own, makePdf } = setup(async () => {
    printing.resolve();
    await gate.promise;
    return TWO_PAGES;
  });
  const first = makePdf({ html: join(own, "files", "cv.html"), pdf: join(own, "a.pdf") });
  await printing.promise;
  expect(await makePdf({ html: join(own, "files", "cv.html"), pdf: join(own, "b.pdf") })).toEqual(
    refused("This bot is already making a PDF. Try again when that one is done."),
  );
  gate.resolve();
  expect((await first).isError).toBe(false);
  expect((await makePdf({ html: join(own, "files", "cv.html"), pdf: join(own, "b.pdf") })).isError).toBe(false);
});

test("a render that runs past the time limit is stopped and leaves no file", async () => {
  const { own, makePdf } = setup(
    ({ signal }) =>
      new Promise((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      }),
    2000,
  );
  expect(await makePdf({ html: join(own, "files", "cv.html"), pdf: join(own, "cv.pdf") })).toEqual(
    refused("The page took over 2 seconds to print, so Chitti stopped. Look for a script in it that never finishes."),
  );
  expect(existsSync(join(own, "cv.pdf"))).toBe(false);
  expect(readdirSync(own)).toEqual(["files"]);
});

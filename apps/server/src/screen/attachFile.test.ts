import { expect, onTestFinished, test } from "bun:test";
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { DEFAULT_SCREEN_ACCESS, type ScreenAccess } from "@chitti/core/protocol";
import { decide } from "../commands/commands.logic.ts";
import { openEventLog } from "../events/eventLog.ts";
import { createLeases } from "../leases/leases.ts";
import type { ChittiChrome } from "../logins/chittiChrome.ts";
import { attachFileTool } from "./attachFile.ts";

const PAGE = "https://jobs.example.com/apply";
const FIELD = "ABCD1234-7";

function setup() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "chitti-attach-")));
  const chittiHome = join(home, ".chitti");
  const files = join(chittiHome, "bots", "jobs", "files");
  const career = join(home, "dev", "career-ops");
  const secret = join(home, "Documents", "taxes.pdf");
  for (const dir of [files, career, join(home, "Documents")]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(files, "resume.pdf"), "resume");
  writeFileSync(join(career, "cv.pdf"), "career cv");
  writeFileSync(secret, "SECRET");
  const log = openEventLog(join(home, "events.sqlite"));
  onTestFinished(() => {
    log.close();
    rmSync(home, { recursive: true, force: true });
  });
  const newId = () => crypto.randomUUID();
  log.append(...decide(log.state(), { type: "bot.create", id: "jobs", job: "", apps: [] }, Date.now(), newId));
  const given: string[][] = [];
  const connected: string[] = [];
  const seen = { file: true, label: "Résumé", near: "", host: "jobs.example.com", accept: ".pdf", multiple: false };
  const cdp = {
    close() {},
    on: () => () => {},
    async send(method: string, params: { files?: string[]; functionDeclaration?: string }) {
      if (method === "Page.getFrameTree") return { frameTree: { frame: { loaderId: "ABCD1234FFFF" } } };
      if (method === "DOM.getDocument")
        return { root: { nodeName: "INPUT", backendNodeId: 7, attributes: ["type", "file"] } };
      if (method === "DOM.resolveNode") return { object: { objectId: "field" } };
      if (method === "DOM.setFileInputFiles") given.push(params.files!);
      if (method !== "Runtime.callFunctionOn") return {};
      const holds = given.at(-1)?.map((path) => basename(path)) ?? [];
      return { result: { value: params.functionDeclaration!.includes("getAttribute") ? { ...seen, holds } : holds } };
    },
  };
  const chrome = {
    pages: async () => [{ id: "tab", type: "page", url: PAGE, title: "Apply" }],
    async connect() {
      connected.push("tab");
      return cdp;
    },
  } as unknown as ChittiChrome;
  const tool = attachFileTool({
    log,
    leases: createLeases(log),
    botsHome: chittiHome,
    userHome: home,
    chromeFor: async () => chrome,
  });
  const access = (change: Partial<ScreenAccess>) =>
    log.append({
      type: "bot.updated",
      botId: "jobs",
      patch: { screenAccess: { ...DEFAULT_SCREEN_ACCESS, ...change } },
    });
  const attach = (path: string) =>
    tool.run({ site: PAGE, files: [path], field: FIELD }, { botId: "jobs", signal: new AbortController().signal });
  const look = () => tool.run({ site: PAGE }, { botId: "jobs", signal: new AbortController().signal });
  return { home, chittiHome, files, career, secret, log, given, connected, tool, access, attach, look };
}

test("a file in the bot's folder is attached with no card, as a copy the bot can't reach", async () => {
  const { attach, look, given, files, chittiHome, log } = setup();
  expect(await look()).toBe(`File fields:\n${FIELD} "Résumé", takes .pdf, one file`);
  expect(await attach("files/resume.pdf")).toBe(
    'Attached resume.pdf (1 KB) to "Résumé" on jobs.example.com. Check the file name on the page before you go on.',
  );
  const [copy] = given[0]!;
  expect(copy).toStartWith(join(chittiHome, "uploads"));
  expect(basename(copy!)).toBe("resume.pdf");
  writeFileSync(join(files, "resume.pdf"), "changed after the check");
  expect(readFileSync(copy!, "utf8")).toBe("resume");
  expect(log.state().cards).toEqual({});
});

test("a path, a link or a hard link out of the folder never reaches the page, and the bot hears what to do", async () => {
  const { attach, given, connected, files, secret, chittiHome } = setup();
  symlinkSync(secret, join(files, "linked.pdf"));
  symlinkSync(join(secret, ".."), join(files, "documents"));
  linkSync(secret, join(files, "hard.pdf"));
  for (const path of [secret, "~/Documents/taxes.pdf", "../../../Documents/taxes.pdf", "files/linked.pdf"])
    await expect(attach(path)).rejects.toThrow(
      /in your folder\. .*ask him to send it in the chat.*request_script_access/,
    );
  await expect(attach("files/documents/taxes.pdf")).rejects.toThrow("Nothing was attached.");
  await expect(attach("files/missing.pdf")).rejects.toThrow("There's no file at files/missing.pdf in your folder.");
  await expect(attach("files")).rejects.toThrow("There's no file at files in your folder.");
  await expect(attach("files/hard.pdf")).rejects.toThrow("it's a hard link");
  expect(given).toEqual([]);
  expect(connected).toEqual([]);
  expect(readdirSync(chittiHome)).not.toContain("uploads");
});

test("a folder he allowed for the bot's scripts counts, until he takes it away", async () => {
  const { attach, access, given, career, secret } = setup();
  await expect(attach("~/dev/career-ops/cv.pdf")).rejects.toThrow("Nothing was attached.");
  access({ scripts: { folders: [career] } });
  expect(await attach("~/dev/career-ops/cv.pdf")).toStartWith("Attached cv.pdf");
  symlinkSync(secret, join(career, "linked.pdf"));
  await expect(attach("~/dev/career-ops/linked.pdf")).rejects.toThrow("Nothing was attached.");
  access({});
  await expect(attach("~/dev/career-ops/cv.pdf")).rejects.toThrow("Nothing was attached.");
  expect(given.map(([copy]) => readFileSync(copy!, "utf8"))).toEqual(["career cv"]);
});

test("copies go after two days, and a bot with Chrome off has no such tool", async () => {
  const { attach, access, tool, chittiHome } = setup();
  await attach("files/resume.pdf");
  const [old] = readdirSync(join(chittiHome, "uploads"));
  const threeDaysAgo = Date.now() / 1000 - 3 * 24 * 60 * 60;
  utimesSync(join(chittiHome, "uploads", old!), threeDaysAgo, threeDaysAgo);
  await attach("files/resume.pdf");
  const left = readdirSync(join(chittiHome, "uploads"));
  expect(left).toHaveLength(1);
  expect(left).not.toContain(old);
  expect(tool.available!("jobs")).toBe(true);
  access({ browser: false });
  expect(tool.available!("jobs")).toBe(false);
});

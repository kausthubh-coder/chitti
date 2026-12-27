import { randomUUID } from "node:crypto";
import { constants, createWriteStream } from "node:fs";
import { mkdir, open, readdir, rm, stat } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { browserResource } from "@chitti/core/protocol";
import { z } from "zod";
import { botFolder } from "../bots/folders.ts";
import { allowedFile } from "../bots/scriptAccess.ts";
import type { EventLog } from "../events/eventLog.ts";
import { type Leases, ScreenUnavailable } from "../leases/leases.ts";
import type { Cdp } from "../logins/cdp.ts";
import type { ChittiChrome } from "../logins/chittiChrome.ts";
import { hostOf } from "../logins/hosts.logic.ts";
import { sizeText } from "../pdf/makePdf.logic.ts";
import { defineTool } from "../tools/gateway.ts";
import { type FileControl, filePage } from "./fileFields.ts";

const COPY_KEPT_MS = 48 * 60 * 60_000;
const ASK_FOR_IT =
  "Nothing was attached. If the job needs a file from somewhere else, ask him to send it in the chat, or have the manager ask for its folder with request_script_access. Never copy it into your folder to get around this.";

const WHY_NOT = {
  "one-file": "takes one file at a time.",
  "no-chooser":
    "opened no file chooser when Chitti pressed it. Look at the page: a menu or dialog may be open now. Then call attach_file with only the site.",
  "no-field":
    "opens a kind of chooser Chitti can't fill. Look for another way to add the file on the page, else call need_you so he can add it.",
};

const line = ({ ref, file, label, near, host, accept, multiple, holds }: FileControl, pageHost: string) =>
  [
    `${ref} ${JSON.stringify(label)}`,
    near ? `near ${JSON.stringify(near)}` : "",
    host && host !== pageHost ? `in a frame on ${host}` : "",
    accept ? `takes ${accept}` : "",
    file ? (multiple ? "several files" : "one file") : "",
    holds.length ? `now holds ${holds.join(", ")}` : "",
  ]
    .filter(Boolean)
    .join(", ");

async function forgetOldCopies(copies: string) {
  for (const name of await readdir(copies).catch(() => [])) {
    const made = await stat(join(copies, name)).catch(() => null);
    if (made && Date.now() - made.mtimeMs > COPY_KEPT_MS)
      await rm(join(copies, name), { recursive: true, force: true });
  }
}

export function attachFileTool(deps: {
  log: EventLog;
  leases: Leases;
  botsHome: string;
  userHome: string;
  chromeFor: (botId: string) => Promise<ChittiChrome>;
}) {
  const { log, botsHome, userHome } = deps;
  const copies = join(botsHome, "uploads");
  const listedOn = new Map<string, string>();

  async function ownCopy(botId: string, path: string, signal: AbortSignal) {
    const bot = log.state().bots[botId]?.bot;
    if (!bot) throw new Error("This bot no longer exists.");
    const spelled = path.startsWith("~/") ? join(userHome, path.slice(2)) : resolve(botFolder(botsHome, botId), path);
    const handle = await open(spelled, constants.O_RDONLY | constants.O_NONBLOCK).catch(() => null);
    try {
      const file = await allowedFile(botsHome, bot, path, userHome).catch((error: Error) => {
        throw new Error(`${error.message} ${ASK_FOR_IT}`);
      });
      const [opened, there] = [await handle?.stat(), await stat(file.path)];
      if (!handle || !opened || opened.dev !== there.dev || opened.ino !== there.ino || opened.nlink !== 1)
        throw new Error(
          `Chitti can't read ${path}: it's a hard link or changed while being checked. Nothing was attached.`,
        );
      const folder = join(copies, randomUUID());
      await mkdir(folder, { recursive: true, mode: 0o700 });
      const copy = join(folder, basename(spelled));
      const from = handle.createReadStream({ start: 0, autoClose: false });
      await pipeline(from, createWriteStream(copy, { mode: 0o600 }), { signal });
      return { copy, folder, shown: `${basename(spelled)} (${sizeText(opened.size)})` };
    } finally {
      await handle?.close();
    }
  }

  return defineTool({
    name: "attach_file",
    description:
      "Choose files for a website's file field, on the page open in your Chitti Chrome. It is the only way to upload: chitti_chrome can't choose files. First call it with only the site: it lists the page's file fields, also hidden ones and ones in frames, and the buttons that may open a file chooser. Then call it with files and field. Don't press the button yourself first: Chitti presses it and answers the chooser. Files must be in your folder or a folder he let your scripts use. No card is needed, but some sites send a file as soon as it is chosen. The final submit, send or post still needs confirm_action.",
    available: (botId) => log.state().bots[botId]?.bot.screenAccess?.browser !== false,
    input: z.object({
      site: z.string().max(2048).describe("The open page's full address, or its exact host, e.g. 'jobs.example.com'"),
      files: z
        .array(z.string().trim().min(1).max(1024))
        .min(1)
        .max(20)
        .optional()
        .describe("Paths in your folder like files/resume.pdf"),
      field: z
        .string()
        .trim()
        .min(1)
        .max(120)
        .optional()
        .describe(
          "The ref of the file field or button from the last result. For a button the list leaves out, the exact words on it",
        ),
    }),
    async run({ site, files, field }, { botId, signal }) {
      const host = hostOf(site);
      if (!host) return "failed: pass the open page's full address, like https://jobs.example.com/apply";
      if (field && !files) return "failed: name the files to attach as files, with paths like files/resume.pdf";
      const made: { copy: string; folder: string; shown: string }[] = [];
      let given = false;
      let cdp: Cdp | null = null;
      const permit = await deps.leases.waitForScreen(browserResource(botId), botId, signal);
      try {
        await forgetOldCopies(copies);
        for (const path of files ?? []) made.push(await ownCopy(botId, path, permit.signal));
        const chrome = await deps.chromeFor(botId);
        const key = `${botId}:${host}`;
        const pages = (await chrome.pages()).filter((page) => hostOf(page.url) === host);
        const atAddress = pages.filter((page) => page.url === site.trim());
        const likely = atAddress.length ? atAddress : pages;
        const target =
          (field && pages.find((page) => page.id === listedOn.get(key))) ??
          (likely.length > 1 ? await chrome.activePage(likely) : likely[0]) ??
          likely[0];
        if (!target) return `failed: no open tab shows ${host}. Open the page first.`;
        listedOn.set(key, target.id);
        cdp = await chrome.connect(target, permit.signal, permit.check);
        const page = await filePage(cdp, permit.signal);
        const listing = async () => {
          const { fields, buttons, more } = await page.list();
          return [
            fields.length ? "File fields:" : `There is no file field on ${host} now.`,
            ...fields.map((entry) => line(entry, host)),
            ...(buttons.length ? ["Buttons that may open a file chooser:"] : []),
            ...buttons.map((entry) => line(entry, host)),
            ...(more
              ? [`Buttons left out: ${more}. Name one by the exact words on it, only if it opens a file chooser.`]
              : []),
          ].join("\n");
        };
        if (!field) return await listing();
        const [found, second] = await page.find(field);
        if (!found) return `Nothing was attached: that field isn't on the page now. Name it again.\n${await listing()}`;
        if (second)
          return `Nothing was attached: more than one thing on the page says ${JSON.stringify(field)}. Name its ref.\n${await listing()}`;
        given = true;
        const done = await page.attach(
          found,
          made.map(({ copy }) => copy),
        );
        const where = `${JSON.stringify(found.label)} on ${found.host || host}`;
        if (done.result !== "attached") {
          given = false;
          return `Nothing was attached: ${where} ${WHY_NOT[done.result]}`;
        }
        const shown = made.map((file) => file.shown).join(", ");
        const names = made.map(({ copy }) => basename(copy));
        return names.every((name) => done.holds.includes(name))
          ? `Attached ${shown} to ${where}. Check the file name on the page before you go on.`
          : `Gave ${shown} to ${where}. The field is empty again, which is normal when a site takes the file right away. Look for the file name on the page. If it isn't there, don't attach it twice before you checked.`;
      } catch (error) {
        if (!given || error instanceof ScreenUnavailable || signal.aborted) throw error;
        return "Chitti couldn't confirm that the file was attached. Look at the page before you try again.";
      } finally {
        cdp?.close();
        permit.close();
        if (!given) for (const { folder } of made) await rm(folder, { recursive: true, force: true });
      }
    },
  });
}

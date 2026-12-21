import { randomBytes } from "node:crypto";
import { lstat, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join } from "node:path";
import { screenAccessOf, scriptGrantOf } from "@chitti/core/screenAccess.logic";
import { z } from "zod";
import { botFolder } from "../bots/folders.ts";
import { checkedScriptGrant } from "../bots/scriptAccess.ts";
import type { EventLog } from "../events/eventLog.ts";
import { defineTool } from "../tools/gateway.ts";
import {
  MAX_HTML_BYTES,
  pdfPageCount,
  RENDER_TIMEOUT_MS,
  rootHolding,
  savedText,
  servedSegments,
} from "./makePdf.logic.ts";
import { readInside, renderPdf } from "./renderPdf.ts";

const PATH_SPELLING = "Give each path in full, like ~/dev/career-ops/output/acme/cv.html.";

const outside = (spelled: string) =>
  `${spelled} is outside this bot's folder and the folders its scripts may write in. Use one of those, or have the manager ask him for that folder with request_script_access.`;

function expand(spelled: string, home: string) {
  if (spelled.startsWith("~/")) return join(home, spelled.slice(2));
  return isAbsolute(spelled) ? spelled : null;
}

async function pdfJob(
  input: { html: string; pdf: string },
  roots: readonly string[],
  home: string,
): Promise<{ html: string; root: string; pdf: string } | { problem: string }> {
  const htmlPath = expand(input.html, home);
  const pdfPath = expand(input.pdf, home);
  if (!htmlPath || !pdfPath) return { problem: PATH_SPELLING };
  if (!/\.html?$/i.test(htmlPath)) return { problem: `${input.html} isn't an .html file.` };
  if (!/\.pdf$/i.test(pdfPath)) return { problem: `${input.pdf} must end in .pdf.` };
  const html = await realpath(htmlPath).catch(() => null);
  const htmlStat = html ? await stat(html).catch(() => null) : null;
  if (!html || !htmlStat) return { problem: `There's no file at ${input.html}.` };
  if (!htmlStat.isFile() || !/\.html?$/i.test(html)) return { problem: `${input.html} isn't an .html file.` };
  const root = rootHolding(html, roots);
  if (!root) return { problem: outside(input.html) };
  if (!servedSegments(html, root))
    return { problem: `${input.html} is in a hidden folder. Move it to a folder whose name doesn't start with a dot.` };
  if (htmlStat.size > MAX_HTML_BYTES)
    return { problem: `${input.html} is over ${MAX_HTML_BYTES / (1024 * 1024)} MB, too big to print.` };
  if (!(await readInside(html, root, MAX_HTML_BYTES)))
    return { problem: `Chitti can't read ${input.html}: it's a hard link or changed while being checked.` };
  const parent = await realpath(dirname(pdfPath)).catch(() => null);
  if (!parent || !(await stat(parent).catch(() => null))?.isDirectory())
    return { problem: `There's no folder at ${dirname(input.pdf)}.` };
  if (!rootHolding(parent, roots)) return { problem: outside(input.pdf) };
  const pdf = join(parent, basename(pdfPath));
  const existing = await lstat(pdf).catch(() => null);
  if (existing?.isSymbolicLink()) return { problem: `${input.pdf} is a link. Save the PDF at a path that isn't one.` };
  if (existing && !existing.isFile()) return { problem: `${input.pdf} is a folder.` };
  return { html, root, pdf };
}

export function makePdfTool(deps: {
  log: EventLog;
  botsHome: string;
  userHome: string;
  render?: typeof renderPdf;
  timeoutMs?: number;
}) {
  const busy = new Set<string>();
  const render = deps.render ?? renderPdf;
  const timeoutMs = deps.timeoutMs ?? RENDER_TIMEOUT_MS;
  return defineTool({
    name: "make_pdf",
    description:
      "Turn an HTML file into a PDF, such as a résumé or cover letter. Use it instead of a script that starts Playwright or Chromium, which the sandbox stops. Chitti prints the page in a closed-off Chrome: it loads CSS, fonts and images from the page's own folder but nothing from the internet. Backgrounds print, the page's CSS @page size is used (US Letter when it sets none), and there's no header or footer. Both files must be in this bot's folder or a folder its scripts may write in. Answers with where the PDF was saved, its page count and size.",
    input: z.object({
      html: z
        .string()
        .trim()
        .min(1)
        .max(1024)
        .describe("Full path to the .html file, e.g. ~/dev/career-ops/output/acme/cv.html"),
      pdf: z.string().trim().min(1).max(1024).describe("Full path for the PDF, ending .pdf, in an existing folder"),
    }),
    async run(input, ctx) {
      const owner = deps.log.state().bots[ctx.botId];
      if (!owner) throw new Error("This bot no longer exists.");
      const own = await realpath(botFolder(deps.botsHome, ctx.botId)).catch(() => null);
      const granted = checkedScriptGrant(scriptGrantOf(screenAccessOf(owner.bot)), deps.userHome).folders;
      const job = await pdfJob(input, own ? [own, ...granted] : granted, deps.userHome);
      if ("problem" in job) throw new Error(job.problem);
      if (busy.has(ctx.botId)) throw new Error("This bot is already making a PDF. Try again when that one is done.");
      busy.add(ctx.botId);
      const part = join(dirname(job.pdf), `.${basename(job.pdf)}.${randomBytes(6).toString("hex")}.part`);
      try {
        const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(timeoutMs)]);
        const bytes = await render({ root: job.root, html: job.html, signal }).catch((error: unknown) => {
          if (error instanceof DOMException && error.name === "TimeoutError")
            throw new Error(
              `The page took over ${Math.round(timeoutMs / 1000)} seconds to print, so Chitti stopped. Look for a script in it that never finishes.`,
            );
          throw error;
        });
        await writeFile(part, bytes, { flag: "wx" });
        await rename(part, job.pdf);
        return savedText(job.pdf, pdfPageCount(bytes), bytes.byteLength);
      } finally {
        busy.delete(ctx.botId);
        await rm(part, { force: true });
      }
    },
  });
}

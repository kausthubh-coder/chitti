import { randomBytes } from "node:crypto";
import { mkdir, realpath, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileType } from "@chitti/core/files.logic";
import { pageStatus, pageTime } from "@chitti/core/livePages.logic";
import { type EventBody, type FileLink, type LivePage, type LivePageState, Schedule } from "@chitti/core/protocol";
import { scheduleProblem } from "@chitti/core/schedule.logic";
import { z } from "zod";
import { botFolder } from "../bots/folders.ts";
import type { EventLog } from "../events/eventLog.ts";
import { readInside } from "../pdf/renderPdf.ts";
import { defineTool } from "../tools/gateway.ts";
import { toolRun } from "../tools/runContext.ts";
import { framedPage, jsonInScript, LIVE_PAGE_POLICY, PAGE_THEMES, refreshPrompt } from "./livePage.logic.ts";
import { botFilePath } from "./pages.logic.ts";

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_PAGE_BYTES = 8 * 1024 * 1024;
const FONT = Bun.fileURLToPath(import.meta.resolve("@fontsource-variable/inter/files/inter-latin-wght-normal.woff2"));
const HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  "content-security-policy": LIVE_PAGE_POLICY,
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
};

const notFound = () => new Response("not found", { status: 404, headers: { "cache-control": "no-store" } });

async function loadFrame() {
  const [css, script, font] = await Promise.all([
    Bun.file(join(import.meta.dir, "frame.css")).text(),
    Bun.file(join(import.meta.dir, "frame.js")).text(),
    Bun.file(FONT).arrayBuffer(),
  ]);
  const face = `@font-face{font-family:"Inter Variable";font-weight:100 900;src:url(data:font/woff2;base64,${Buffer.from(font).toString("base64")}) format("woff2")}`;
  return { css: face + css, script };
}

type Folder = { root: string; at: string };

async function fileIn({ root, at }: Folder, path: string): Promise<Uint8Array> {
  const inside = botFilePath(join(at, path));
  const bytes = inside && !path.startsWith("/") ? await readInside(join(root, inside), root, MAX_FILE_BYTES) : null;
  if (!bytes)
    throw new Error(
      `Chitti can't read ${path}. It must be a file in this bot's folder, under ${MAX_FILE_BYTES / 1024 / 1024} MB.`,
    );
  return bytes;
}

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

async function selfContained(html: string, folder: Folder): Promise<string> {
  const local = (address: string) => {
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(address))
      throw new Error(
        `Pages can't load anything from the internet (${address.slice(0, 200)}). Save the file in your folder next to the page, or draw it with SVG and CSS.`,
      );
    return decodeURIComponent(address.replace(/[?#].*$/, ""));
  };
  const dropped = "head > title, meta, base, iframe, object, embed, link:not([rel=stylesheet])";
  const rewritten = new HTMLRewriter()
    .onDocument({ doctype: (doctype) => void doctype.remove() })
    .on("html, head, body", { element: (element) => void element.removeAndKeepContent() })
    .on(dropped, { element: (element) => void element.remove() })
    .on("link[rel=stylesheet][href]", {
      async element(element) {
        const css = await fileIn(folder, local(element.getAttribute("href")!));
        element.replace(`<style>${text(css).replace(/<\/style/gi, "<\\/style")}</style>`, { html: true });
      },
    })
    .on("script[src]", {
      async element(element) {
        const script = await fileIn(folder, local(element.getAttribute("src")!));
        element.removeAttribute("src");
        element.setInnerContent(text(script).replace(/<\/script/gi, "<\\/script"), { html: true });
      },
    })
    .on("img[src], source[src], video[src], audio[src]", {
      async element(element) {
        const src = element.getAttribute("src")!;
        if (src.startsWith("data:")) return;
        const path = local(src);
        const mime = fileType(path)?.mime.split(";")[0];
        if (!mime) throw new Error(`Chitti doesn't know what kind of file ${path} is.`);
        element.setAttribute(
          "src",
          `data:${mime};base64,${Buffer.from(await fileIn(folder, path)).toString("base64")}`,
        );
      },
    })
    .transform(new Response(html));
  return rewritten.text();
}

const LINK_LIFETIME_MS = 15 * 60_000;
const inFolder = (what: string) => z.string().trim().min(1).max(300).describe(what);

export type LivePages = ReturnType<typeof createLivePages>;

export function createLivePages({ log, home, newId }: { log: EventLog; home: string; newId: () => string }) {
  const folderOf = (pageId: string) => join(home, "pages", pageId);
  const storedAt = (page: LivePage) => join(folderOf(page.id), `${page.version}.html`);
  const pageOf = (pageId: string): LivePageState | undefined => log.state().pages?.[pageId];
  const colorOf = (page: LivePage) => log.state().bots[page.botId]!.bot.color;
  const saving = new Set<string>();
  const links = new Map<string, { pageId: string; expiresAt: number }>();
  let loading: ReturnType<typeof loadFrame> | undefined;
  const frame = () => {
    loading ??= loadFrame();
    return loading;
  };

  const unsubscribe = log.subscribe((event, before) => {
    const gone =
      event.type === "page.removed"
        ? [event.pageId]
        : event.type === "bot.deleted"
          ? Object.values(before.pages ?? {}).flatMap((page) => (page.botId === event.botId ? [page.id] : []))
          : [];
    for (const id of gone) void rm(folderOf(id), { recursive: true, force: true });
  });

  async function content(botId: string, html: string, data: string | undefined) {
    const root = await realpath(botFolder(home, botId));
    const body = await selfContained(text(await fileIn({ root, at: "" }, html)), { root, at: dirname(html) });
    if (!body.trim()) throw new Error(`${html} is empty.`);
    if (!data) return body;
    const json = text(await fileIn({ root, at: "" }, data));
    try {
      JSON.parse(json);
    } catch (error) {
      throw new Error(`${data} isn't valid JSON: ${error instanceof Error ? error.message : "it can't be read"}`);
    }
    return `<script type="application/json" id="chitti-data">${jsonInScript(json)}</script><script>window.data=JSON.parse(document.getElementById("chitti-data").textContent)</script>${body}`;
  }

  const savePage = defineTool({
    name: "save_page",
    description:
      "Make or update a page: a live view he opens next to the chat, such as every job application with its status, a trip, a budget or a class dashboard. Write its HTML in your folder first. Saving the same html path again updates that page everywhere it is open. Read the pages skill before your first page. For a one-time answer use show_card or a message.",
    input: z.object({
      title: z.string().trim().min(1).max(80).describe("Short name he sees, e.g. 'Job applications'"),
      html: inFolder(
        "Path in your folder, e.g. 'pages/applications.html'. It names the page: the same path updates it",
      ),
      data: inFolder(
        "Path to a JSON file in your folder. The page's scripts read it as window.data, so a refresh changes only this file",
      ).optional(),
      refresh: z
        .object({
          schedule: Schedule,
          how: z.string().trim().min(1).max(1200).describe("Where the new facts come from and what to check"),
        })
        .nullable()
        .optional()
        .describe("When you update the page by yourself. It becomes a routine he can change. null stops it"),
      show: z
        .boolean()
        .optional()
        .describe("Show the page's card in the chat again. A new page always shows it. Use when he asks for the page"),
    }),
    async run(input, { botId }) {
      const html = botFilePath(input.html);
      const data = input.data && botFilePath(input.data);
      if (!html || !/\.html?$/i.test(html)) throw new Error("Give html as a path in your folder ending in .html.");
      if (input.data && !data) throw new Error("Give data as a path to a JSON file in your folder.");
      if (input.refresh !== undefined && toolRun.getStore()?.worker)
        throw new Error("Only the bot itself sets when a page updates. Save it without refresh and report the need.");
      const key = `${botId}/${html}`;
      if (saving.has(key)) throw new Error("This page is already being saved. Try again in a moment.");
      saving.add(key);
      try {
        const body = await content(botId, html, data || undefined);
        if (Buffer.byteLength(body) > MAX_PAGE_BYTES)
          throw new Error(`The page is over ${MAX_PAGE_BYTES / 1024 / 1024} MB with its pictures. Make them smaller.`);
        const known = Object.values(log.state().pages ?? {}).find((page) => page.botId === botId && page.file === html);
        const id = known?.id ?? newId();
        const now = Date.now();
        const kept = known?.routineId;
        const events: EventBody[] = [];
        let routineId = kept;
        if (input.refresh) {
          const title = `Update ${input.title}`.slice(0, 80);
          const prompt = refreshPrompt({ title: input.title, file: html, data: data || undefined }, input.refresh.how);
          const { schedule } = input.refresh;
          const before = kept ? log.state().routines[kept]?.schedule : undefined;
          const problem =
            JSON.stringify(schedule) === JSON.stringify(before) ? null : scheduleProblem(schedule, now, before);
          if (problem) throw new Error(problem);
          routineId = kept ?? newId();
          events.push(
            kept
              ? { type: "routine.updated", routineId, patch: { title, prompt, schedule } }
              : {
                  type: "routine.added",
                  routine: {
                    id: routineId,
                    botId,
                    title,
                    prompt,
                    schedule,
                    enabled: true,
                    createdAt: now,
                    lastRunAt: null,
                  },
                },
          );
        } else if (input.refresh === null && kept) {
          routineId = undefined;
          events.push({ type: "routine.removed", routineId: kept });
        }
        const page: LivePage = {
          id,
          botId,
          title: input.title,
          file: html,
          version: (known?.version ?? 0) + 1,
          updatedAt: now,
          ...(routineId ? { routineId } : {}),
        };
        const target = storedAt(page);
        await mkdir(folderOf(id), { recursive: true });
        await Bun.write(`${target}.part`, body);
        await rename(`${target}.part`, target);
        if (!log.state().bots[botId] || (known && !pageOf(id))) {
          await rm(folderOf(id), { recursive: true, force: true });
          throw new Error("This page was removed while it was being saved.");
        }
        events.push({ type: "page.saved", page });
        const shown = !known || input.show;
        if (shown)
          events.push({
            type: "item.added",
            item: { kind: "page", id: newId(), botId, at: now, pageId: id, title: page.title },
          });
        log.append(...events);
        if (known) await rm(join(folderOf(id), `${known.version - 1}.html`), { force: true });
        return shown
          ? `Saved. The page "${page.title}" is in the chat as a card he can open. Don't link it or repeat what it says.`
          : `Updated. He sees the new version wherever "${page.title}" is open.`;
      } finally {
        saving.delete(key);
      }
    },
  });

  async function serve(pageId: string, wanted: string | null): Promise<Response> {
    const page = pageOf(pageId);
    const bot = page && log.state().bots[page.botId]?.bot;
    const body =
      page &&
      (await Bun.file(storedAt(page))
        .text()
        .catch(() => null));
    if (!bot || !body) return notFound();
    const { css, script } = await frame();
    const theme = PAGE_THEMES.find((name) => name === wanted) ?? null;
    const { title } = page;
    const status = pageStatus(page, Date.now());
    return new Response(framedPage({ title, status, color: bot.color, theme, body, css, script }), {
      headers: HEADERS,
    });
  }

  return {
    tool: savePage,
    async whole(page: LivePage): Promise<string> {
      const { css } = await frame();
      const body = await Bun.file(storedAt(page)).text();
      const { title } = page;
      return framedPage({ title, status: "", color: colorOf(page), theme: "light", body, css, script: "" });
    },
    async framed(page: LivePage, at: number): Promise<(body: string) => string> {
      const { css } = await frame();
      const status = `A copy from ${pageTime(page.updatedAt, at)}`;
      return (body) =>
        framedPage({ title: page.title, status, color: colorOf(page), theme: null, body, css, script: "" });
    },
    close: unsubscribe,
    link(pageId: string): Response {
      if (!pageOf(pageId)) return notFound();
      const token = randomBytes(32).toString("base64url");
      links.set(token, { pageId, expiresAt: Date.now() + LINK_LIFETIME_MS });
      setTimeout(() => links.delete(token), LINK_LIFETIME_MS).unref();
      const link: FileLink = { url: `/api/page-links/${token}` };
      return Response.json(link, { headers: { "cache-control": "no-store" } });
    },
    async redeem(token: string, wanted: string | null): Promise<Response> {
      const link = links.get(token);
      if (!link || link.expiresAt <= Date.now()) return notFound();
      return serve(link.pageId, wanted);
    },
    serve,
  };
}

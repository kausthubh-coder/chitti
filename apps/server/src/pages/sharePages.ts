import { randomBytes } from "node:crypto";
import { mkdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { type ApprovalCard, CHAT_ORIGIN, DynamicCard, type LivePageState } from "@chitti/core/protocol";
import { z } from "zod";
import type { Permissions } from "../approvals/permissions.ts";
import { saveApprovalShot } from "../approvals/shots.ts";
import type { Cards } from "../cards/cards.ts";
import { actionDigest, bindingOf } from "../cards/execution.ts";
import { closeCard } from "../cards/ledger.ts";
import type { EventLog } from "../events/eventLog.ts";
import { secretLine } from "../memory/secrets.logic.ts";
import { defineTool, type ToolContext } from "../tools/gateway.ts";
import { type Frozen, freezePage } from "./freezePage.ts";
import { goneHtml, SHARED_PAGE_POLICY } from "./livePage.logic.ts";
import type { LivePages } from "./livePages.ts";

const FREEZE_MS = 45_000;
const HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  "content-security-policy": SHARED_PAGE_POLICY,
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "x-robots-tag": "noindex, nofollow, noarchive",
};
const NO_ADDRESS = "Chitti has no public address on this Mac, so it can't share a page.";

const question = (page: LivePageState, shot?: string): ApprovalCard => ({
  type: "approval",
  action: "post",
  title: page.share ? `Replace the public copy of “${page.title}”?` : `Make “${page.title}” public?`,
  rows: [
    ["Who can see it", "Anyone with the link"],
    ["What they see", "This picture. Later updates stay private"],
    ["Turn it off", "Any time, from the page's menu"],
  ],
  ...(shot ? { shot, wholeShot: true } : {}),
  answerOnCard: true,
  reviewInChat: true,
  confirm: page.share ? "Replace it" : "Make it public",
  decline: page.share ? "Keep the old copy" : "Keep it private",
});

export type SharePages = ReturnType<typeof createSharePages>;

export function createSharePages(deps: {
  log: EventLog;
  cards: Cards;
  permissions: Pick<Permissions, "now" | "refusal">;
  pages: Pick<LivePages, "whole" | "framed">;
  home: string;
  origin: string | null;
  newId: () => string;
  freeze?: typeof freezePage;
}) {
  const { log, cards, pages, home, origin, newId, freeze = freezePage } = deps;
  const copies = join(home, "shared-pages");
  const copyAt = (id: string) => join(copies, `${id}.html`);
  const forget = (id: string) => void rm(copyAt(id), { force: true });
  const digestOf = (page: LivePageState, html: string) => actionDigest({ tool: "share_page", page: page.id, html });

  const unsubscribe = log.subscribe((event, before) => {
    if (event.type === "card.closed" && event.close.answer?.type !== "approve") forget(event.itemId);
    if (event.type === "item.added" && event.item.kind === "card") event.item.supersedes?.forEach(forget);
    for (const page of Object.values(before.pages ?? {}))
      if (page.share && log.state().pages?.[page.id]?.share?.copy !== page.share.copy) forget(page.share.copy);
  });

  function secretsIn({ words }: Frozen) {
    const line = secretLine(words);
    if (line)
      throw new Error(
        `This page seems to hold a password, code, key or card number (${line}). Nothing was shared. Take it off the page, save it and ask again.`,
      );
  }

  async function ask(ctx: ToolContext, page: LivePageState, quiet?: true) {
    if (!origin) throw new Error(NO_ADDRESS);
    const { botId } = ctx;
    const { says, rule } = deps.permissions.now({
      botId,
      kinds: ["post"],
      place: { app: "chitti.pages" },
      origin: ctx.origin ?? CHAT_ORIGIN,
    });
    if (says === "never") throw new Error(deps.permissions.refusal(rule, "share pages"));
    const now = Date.now();
    const live = await pages.whole(page);
    const css = await pages.framed(page, now);
    const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(FREEZE_MS)]);
    const frozen = await freeze(live, css, signal);
    secretsIn(frozen);
    const id = newId();
    await mkdir(copies, { recursive: true, mode: 0o700 });
    await Bun.write(`${copyAt(id)}.part`, frozen.html, { mode: 0o600 });
    await rename(`${copyAt(id)}.part`, copyAt(id));
    const shot = await saveApprovalShot(home, botId, id, frozen.picture);
    const requestDigest = actionDigest({ tool: "share_page", page: page.id });
    for (const older of Object.values(log.state().cards))
      if (older.status === "open" && bindingOf(older.card)?.requestDigest === requestDigest)
        closeCard(log, older.id, { status: "superseded", why: "newer-copy", by: "chitti", via: "chitti" });
    const shown = cards.askApproval(ctx, botId, question(page, shot), digestOf(page, frozen.html), {
      id,
      requestDigest,
      ...(quiet ? { quiet } : {}),
    });
    return shown ?? "";
  }

  async function share(ctx: ToolContext & { approval: string }, page: LivePageState) {
    if (!origin) throw new Error(NO_ADDRESS);
    const copy = ctx.approval;
    const html = await Bun.file(copyAt(copy))
      .text()
      .catch(() => null);
    if (html === null) throw new Error("The copy he looked at is gone. Ask again.");
    const done = cards.askApproval(ctx, ctx.botId, question(page), digestOf(page, html));
    if (done) return done;
    const url = page.share?.url ?? `${origin}/p/${randomBytes(32).toString("base64url")}`;
    log.append({ type: "page.shared", pageId: page.id, share: { url, copy, at: Date.now() } });
    cards.show(
      ctx.botId,
      DynamicCard.parse({
        type: "dynamic",
        title: `“${page.title}” is public`,
        blocks: [
          {
            type: "text",
            text: "Anyone with the link can see the copy you allowed. Turn it off from the page's menu.",
          },
          { type: "links", links: [{ label: "Open the public copy", url }] },
        ],
      }),
    );
    return `Shared at ${url}. The chat already shows the link, so don't repeat it unless he asks.`;
  }

  const sharePage = defineTool({
    name: "share_page",
    managerOnly: true,
    description:
      "Put a frozen copy of one of your pages on a public link, when Kausthubh asks to share it. He always gets a card first with a picture of exactly what becomes public. Later updates stay private until he allows a new copy. To turn a link off, use manage_chitti with page.unshare.",
    input: z.strictObject({ html: z.string().min(1).max(300).describe("The page's html path, as in save_page") }),
    async run({ html }, ctx) {
      const page = Object.values(log.state().pages ?? {}).find(
        ({ botId, file }) => botId === ctx.botId && file === html,
      );
      const { approval } = ctx;
      try {
        if (!page) throw new Error("You have no page at that path. Read manage_chitti pages.");
        return await (approval ? share({ ...ctx, approval }, page) : ask(ctx, page));
      } catch (error) {
        if (approval && page?.share?.copy !== approval) forget(approval);
        throw error;
      }
    },
  });

  return {
    tool: sharePage,
    close: unsubscribe,
    async askForHim(pageId: string): Promise<string | null> {
      const page = log.state().pages?.[pageId];
      if (!page) return "That page is gone.";
      const call = { tool: sharePage.name, input: { html: page.file } };
      const ctx = { botId: page.botId, signal: AbortSignal.timeout(FREEZE_MS), origin: CHAT_ORIGIN, call };
      return ask(ctx, page, true).then(
        () => null,
        (error) => (error instanceof Error ? error.message : String(error)),
      );
    },
    async serve(token: string): Promise<Response> {
      const page = Object.values(log.state().pages ?? {}).find(({ share }) => share?.url.endsWith(`/p/${token}`));
      const html =
        page?.share &&
        (await Bun.file(copyAt(page.share.copy))
          .text()
          .catch(() => null));
      return new Response(html || goneHtml, { status: html ? 200 : 404, headers: HEADERS });
    },
  };
}

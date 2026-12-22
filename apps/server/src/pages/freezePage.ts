import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pageUrl } from "../pdf/makePdf.logic.ts";
import { type ConfinedPage, withConfinedPage } from "../pdf/renderPdf.ts";

const WIDTH = 760;
const MAX_HEIGHT = 12_000;

export type Frozen = { html: string; words: string; picture: Uint8Array };

async function openIn(page: ConfinedPage, root: string, name: string, html: string) {
  await Bun.write(join(root, name), html);
  await page.open(pageUrl([name]));
}

export async function freezePage(
  live: string,
  framed: (body: string) => string,
  signal: AbortSignal,
): Promise<Frozen> {
  const script = await Bun.file(join(import.meta.dir, "freeze.js")).text();
  const root = await realpath(await mkdtemp(join(tmpdir(), "chitti-share-")));
  try {
    return await withConfinedPage({ root, signal }, async (page) => {
      await page.size(WIDTH);
      await openIn(page, root, "live.html", live);
      const { html: body, words } = await page.evaluate<{ html: string; words: string }>(script);
      const html = framed(body);
      await openIn(page, root, "copy.html", html);
      return { html, words, picture: await page.picture(WIDTH, MAX_HEIGHT) };
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

import type { ElementHandle, Frame, JSHandle, Page } from "playwright-core";
import { clip } from "./clip.logic.ts";
import { indexDocument } from "./pageIndex.ts";

class BrowserError extends Error {}
export const browserError = (message: string) => new BrowserError(message);
export const isBrowserError = (error: unknown) => error instanceof BrowserError;
export const stale =
  "Stale ref: that element is gone or changed. Use the current refs, or its name with near if the page keeps redrawing.";

const maxFrames = 32;
const hasLoaded = (frame: Frame) => !frame.parentFrame() || frame.url() !== "";
export const loadedFrames = (page: Page) => page.frames().filter(hasLoaded).slice(0, maxFrames);
type Index = JSHandle<ReturnType<typeof indexDocument>>;
type Row = ReturnType<ReturnType<typeof indexDocument>["scan"]>["rows"][number];
export type Line = Omit<Row, "id" | "value" | "options"> & { ref: string };
const nameLimits = new Map([
  ["text", 8000],
  ["row", 600],
  ["group", 160],
  ["table", 160],
  ["dialog", 160],
  ["alertdialog", 160],
]);
function told({ role, name, states, value, options }: Row) {
  const shown = options && clip(options.shown, 400, "");
  const more = options && (options.count > 30 || options.shown.length > 400);
  return {
    name: clip(name, nameLimits.get(role) ?? 300, ""),
    states: [
      ...states,
      ...(value ? ["= " + JSON.stringify(clip(value, 120))] : []),
      ...(options ? ["options " + JSON.stringify(shown + (more ? ` … ${options.count} options` : ""))] : []),
    ],
  };
}
export interface View {
  lines: Array<Line>;
  limited: boolean;
}

export class References {
  private frames = new Map<Frame, { index: Index; refs: Map<number, string> }>();
  private targets = new Map<string, { index: Index; id: number }>();
  private allocate: () => string;
  constructor(allocate: () => string) {
    this.allocate = allocate;
  }

  private drop(frame: Frame) {
    const doc = this.frames.get(frame);
    if (!doc) return;
    this.frames.delete(frame);
    for (const ref of doc.refs.values()) this.targets.delete(ref);
    void doc.index.dispose().catch(() => {});
  }
  dispose() {
    for (const frame of this.frames.keys()) this.drop(frame);
  }

  async resolve(ref: string): Promise<ElementHandle<Element>> {
    const target = this.targets.get(ref);
    if (!target) throw browserError(stale);
    const handle = await target.index.evaluateHandle((doc, id) => doc.get(id), target.id).catch(() => null);
    const element = handle?.asElement();
    if (!element) {
      await handle?.dispose();
      throw browserError(stale);
    }
    return element as ElementHandle<Element>;
  }

  private async index(frame: Frame) {
    const known = this.frames.get(frame);
    if (known && (await known.index.evaluate(() => true).catch(() => false))) return known;
    this.drop(frame);
    const doc = {
      index: await frame.evaluateHandle(indexDocument),
      refs: new Map<number, string>(),
    };
    this.frames.set(frame, doc);
    return doc;
  }

  async markdown(page: Page) {
    const parts: string[] = [];
    for (const frame of loadedFrames(page)) {
      const text = await this.index(frame)
        .then((doc) => doc.index.evaluate((d) => d.markdown()))
        .catch(() => "");
      if (text) parts.push(text);
    }
    return parts.join("\n\n");
  }

  async capture(page: Page): Promise<View> {
    for (const frame of this.frames.keys()) if (frame.isDetached()) this.drop(frame);
    let limited = false;
    let count = 0;
    const lines: Line[] = [];
    const read = async (frame: Frame, depth: number): Promise<void> => {
      if (++count > maxFrames) {
        limited = true;
        return;
      }
      const doc = await this.index(frame);
      const { index, refs } = doc;
      const data = await index.evaluate((d) => d.scan());
      limited ||= data.limited;
      const children = new Map<number, Frame>();
      for (const child of frame.childFrames().filter(hasLoaded).slice(0, maxFrames)) {
        const host = await child.frameElement().catch(() => null);
        if (!host) continue;
        try {
          children.set(await index.evaluate((d, el) => d.identify(el as Element), host), child);
        } catch {
          limited = true;
        } finally {
          await host.dispose();
        }
      }
      const live = new Set<number>();
      for (const row of data.rows) {
        const { id, role, operable, joined } = row;
        live.add(id);
        let ref = refs.get(id);
        if (!ref) {
          ref = this.allocate();
          refs.set(id, ref);
          this.targets.set(ref, { index, id });
        }
        lines.push({ ...told(row), role, operable, joined, ref, depth: depth + row.depth });
        const child = children.get(id);
        if (child)
          await read(child, depth + row.depth + 1).catch(() => {
            limited = true;
          });
      }
      for (const [id, ref] of refs)
        if (!live.has(id)) {
          refs.delete(id);
          this.targets.delete(ref);
        }
    };
    await read(page.mainFrame(), 0);
    return { lines, limited };
  }
}

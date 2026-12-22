import { PageSpot } from "@chitti/core/protocol";
import type { Cdp } from "../logins/cdp.ts";

function spotOf(name: string) {
  const plain = (text: string | null | undefined) =>
    (text ?? "")
      .replace(/[\s:*]+/g, " ")
      .trim()
      .toLowerCase();
  const wanted = plain(name);
  if (!wanted) return null;
  const found: { control: HTMLElement; frames: HTMLElement[]; exact: boolean }[] = [];
  const visit = (root: Document | ShadowRoot, frames: HTMLElement[]) => {
    for (const element of root.querySelectorAll<HTMLElement>("*")) {
      if (element.shadowRoot) visit(element.shadowRoot, frames);
      if (element.tagName === "IFRAME") {
        const inside = (element as HTMLIFrameElement).contentDocument;
        if (inside) visit(inside, [...frames, element]);
      }
      if (!element.matches("input,button,select,textarea,a[href],[role=button],[role=textbox],[contenteditable=true]"))
        continue;
      if (
        !element.getClientRects().length ||
        !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
      )
        continue;
      const input = element as HTMLInputElement;
      const button = element.tagName !== "INPUT" || ["submit", "button"].includes(input.type);
      const names = [
        ...[...(input.labels ?? [])].map((label) => label.innerText),
        element.getAttribute("aria-label"),
        ...(element.getAttribute("aria-labelledby") ?? "")
          .split(/\s+/)
          .map((id) => (id ? element.ownerDocument.getElementById(id)?.innerText : "")),
        input.placeholder,
        element.title,
        button ? element.innerText : "",
        button && element.tagName === "INPUT" ? input.value : "",
      ].map(plain);
      if (names.includes(wanted)) found.push({ control: element, frames, exact: true });
      else if (names.some((text) => text.includes(wanted))) found.push({ control: element, frames, exact: false });
    }
  };
  visit(document, []);
  const best = found.filter(({ exact }) => exact);
  const [only, second] = best.length ? best : found;
  if (!only || second) return null;
  const place = () => {
    const box = only.control.getBoundingClientRect();
    const offset = only.frames.reduce(
      (at, frame) => {
        const outer = frame.getBoundingClientRect();
        return { x: at.x + outer.x + frame.clientLeft, y: at.y + outer.y + frame.clientTop };
      },
      { x: 0, y: 0 },
    );
    return { x: box.x + offset.x, y: box.y + offset.y, width: box.width, height: box.height };
  };
  const shown = ({ x, y, width, height }: ReturnType<typeof place>) =>
    x >= 0 && y >= 0 && x + width <= innerWidth && y + height <= innerHeight;
  if (!shown(place())) only.control.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
  const { x, y, width, height } = place();
  if (!shown({ x, y, width, height })) return null;
  return { x: x / innerWidth, y: y / innerHeight, width: width / innerWidth, height: height / innerHeight };
}

export async function controlSpot(cdp: Pick<Cdp, "send">, name: string): Promise<PageSpot | null> {
  const { result } = await cdp.send<{ result?: { value?: unknown } }>("Runtime.evaluate", {
    expression: `(${spotOf})(${JSON.stringify(name)})`,
    returnByValue: true,
  });
  return PageSpot.safeParse(result?.value).data ?? null;
}

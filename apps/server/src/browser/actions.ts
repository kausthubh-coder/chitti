import { stat } from "node:fs/promises";
import { resolve } from "node:path";
import type { ElementHandle, FileChooser, Frame, Page } from "playwright-core";
import { clip } from "./clip.logic.ts";
import { browserError, isBrowserError, type Line, type References, stale, type View } from "./document.ts";
import { inside } from "./format.logic.ts";
import { keyOf, onMac, opensChromesOwn, usesClipboard, writesText } from "./keys.logic.ts";
import { still } from "./settle.ts";
import type { Action, Place } from "./tools.ts";

export interface ActContext {
  page: Page;
  refs: References;
  folder: string;
  capture(): Promise<View>;
  checkStopped(): void;
  navigated(): Promise<boolean>;
}
export const leftPage = "The batch reached a new page.";

const clickTimeout = 2500;
const appearTimeout = 4000;
const plain = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();
const words = (text: string) => ` ${plain(text.replace(/[^\p{L}\p{N}$€£%.-]+/gu, " "))} `;

const fitting: Partial<Record<Action["type"], Array<string>>> = {
  fill: ["textbox", "searchbox", "combobox", "spinbutton"],
  type: ["textbox", "searchbox", "combobox", "spinbutton", "canvas"],
  check: ["checkbox", "radio", "switch", "menuitemcheckbox", "menuitemradio", "option"],
  upload: ["file", "button", "clickable"],
};

const describe = (line: Line) => `${line.ref} ${line.role} ${JSON.stringify(line.name.slice(0, 80))}`;

function named(view: View, name: string, type: Action["type"]) {
  const wanted = plain(name);
  const roles = fitting[type];
  const usable = view.lines.filter((line) =>
    roles ? roles.includes(line.role) : line.operable || line.role === "row",
  );
  const exact = usable.filter((line) => plain(line.name) === wanted);
  if (exact.length) return { exact: true, lines: exact };
  const text = roles ? [] : view.lines.filter((line) => plain(line.name) === wanted);
  if (text.length) return { exact: true, lines: text };
  return {
    exact: false,
    lines: wanted ? usable.filter((line) => words(line.name).includes(words(name))) : [],
  };
}

interface Found {
  element: ElementHandle<Element>;
  line?: Line;
}

async function saying(page: Page, name: string): Promise<Found[]> {
  const found = page
    .frames()
    .slice(0, 32)
    .map((frame) =>
      frame
        .getByText(name, { exact: true })
        .filter({ visible: true })
        .elementHandles()
        .catch(() => []),
    );
  return (await Promise.all(found)).flat().map((element) => ({ element: element as ElementHandle<Element> }));
}

async function beside(found: Found[], near: string) {
  const byFrame = new Map<Frame, Found[]>();
  for (const one of found) {
    const frame = await one.element.ownerFrame();
    if (frame) byFrame.set(frame, [...(byFrame.get(frame) ?? []), one]);
  }
  const close: Found[] = [];
  for (const [frame, group] of byFrame) {
    const picked = await frame
      .evaluate(
        ({ elements, wanted }) => {
          const textOf = (root: Node) => {
            const words: string[] = [];
            const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
            while (walker.nextNode()) words.push(walker.currentNode.textContent ?? "");
            return ` ${words
              .join(" ")
              .replace(/[^\p{L}\p{N}$€£%.-]+/gu, " ")
              .trim()
              .toLowerCase()} `;
          };
          return elements.flatMap((element, index) => {
            let scope: Node | null = element;
            while (scope && !textOf(scope).includes(wanted))
              scope = scope.parentNode ?? (scope instanceof ShadowRoot ? scope.host : null);
            return scope && !elements.some((other) => other !== element && scope!.contains(other)) ? [index] : [];
          });
        },
        { elements: group.map(({ element }) => element), wanted: words(near) },
      )
      .catch(() => []);
    close.push(...picked.map((index) => group[index]!));
  }
  return close;
}

async function innermost(found: Found[]) {
  if (found.length < 2) return found;
  const holdsAnother = await Promise.all(
    found.map((outer) =>
      outer.element
        .evaluate(
          (el, others) => others.some((other) => other !== el && el.contains(other)),
          found.map(({ element }) => element),
        )
        .catch(() => false),
    ),
  );
  return found.filter((_, index) => !holdsAnother[index]);
}

async function locate(context: ActContext, name: string, type: Action["type"], near?: string): Promise<Found> {
  const started = performance.now();
  for (;;) {
    const { exact, lines } = named(await context.capture(), name, type);
    if (await context.navigated()) throw browserError(leftPage);
    const waited = performance.now() - started;
    const sure = exact || waited > 400;
    const loose = !fitting[type] && !exact && lines.every((line) => line.role === "row");
    const spoken = loose && sure ? await saying(context.page, name) : [];
    const all: Found[] = spoken.length
      ? spoken
      : await Promise.all(lines.map(async (line) => ({ line, element: await context.refs.resolve(line.ref) }))).catch(
          () => [],
        );
    const matches = await innermost(all);
    const wanted = near && sure ? await beside(matches, near) : matches;
    const only = sure && wanted.length === 1 ? wanted[0]! : undefined;
    for (const match of all) if (match !== only) void match.element.dispose().catch(() => {});
    if (only) return only;
    if (sure && matches.length > 1 && (!near || waited > appearTimeout)) {
      const refs = lines.slice(0, 6).map(describe).join("; ");
      throw browserError(
        `${matches.length} elements match that name. ` +
          (near
            ? `None is the only one beside ${JSON.stringify(near)}. `
            : "Add near with text beside the right one. ") +
          (refs && !spoken.length ? `Or use a ref: ${refs}` : "Or use x and y from a browser_screenshot."),
      );
    }
    if (waited > appearTimeout)
      throw browserError(
        `Nothing named ${JSON.stringify(name)}${near ? ` beside ${JSON.stringify(near)}` : ""} appeared. Check the current page.`,
      );
    await still(context.page, 200);
    context.checkStopped();
  }
}

async function obstacle(context: ActContext, element: ElementHandle<Element>) {
  const seen = await element
    .evaluate((el) => {
      if (el.matches(":disabled,[aria-disabled=true]"))
        return "It is disabled. Something else on the page may need filling first.";
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height || !el.checkVisibility({ visibilityProperty: true }))
        return "It is not visible. Open the menu or section that holds it.";
      const x = (Math.max(0, rect.left) + Math.min(innerWidth, rect.right)) / 2;
      const y = (Math.max(0, rect.top) + Math.min(innerHeight, rect.bottom)) / 2;
      const top = (el.getRootNode() as Document | ShadowRoot).elementFromPoint(x, y);
      if (!top || top === el || el.contains(top)) return "";
      const owner = top.closest("dialog,[role=dialog],[role=alertdialog],[aria-modal=true],[aria-label]") ?? top;
      const label = owner.getAttribute("aria-label") || owner.textContent || "";
      return {
        role: owner.getAttribute("role") || owner.localName,
        label: label.replace(/\s+/g, " ").trim().slice(0, 80),
      };
    })
    .catch(() => "");
  if (typeof seen === "string") return seen;
  const { lines } = await context.capture();
  const at = lines.findIndex((line) => !line.operable && plain(line.name) === plain(seen.label));
  const controls = at < 0 ? [] : lines.slice(at + 1, inside(lines, at));
  const ways = controls.filter((line) => line.operable).slice(0, 4);
  return (
    `Covered by ${seen.role} ${JSON.stringify(clip(seen.label, 80, ""))}. Close or answer that first` +
    (ways.length ? `, with ${ways.map(describe).join(" or ")}.` : ".")
  );
}

export interface Outcome {
  ref?: string;
  note?: string;
  around?: string;
}

const onlyInText = "Letters, Delete and Backspace only work in a text field or canvas. Use the page's own button.";
const noClipboard = "There is no clipboard here. Use fill, type or upload.";
const takesText = (el: Element) =>
  el instanceof HTMLInputElement
    ? !/^(?:checkbox|radio|button|submit|reset|image|file|range|color)$/.test(el.type)
    : el instanceof HTMLTextAreaElement ||
      el instanceof HTMLCanvasElement ||
      (el instanceof HTMLElement && el.isContentEditable);

function putCursorAtEnd(el: Element) {
  if (!(el instanceof HTMLElement) || el === (el.getRootNode() as Document | ShadowRoot).activeElement) return;
  el.focus();
  if (el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && el.selectionStart !== null))
    el.setSelectionRange(el.value.length, el.value.length);
  else if (el.isContentEditable) {
    getSelection()?.selectAllChildren(el);
    getSelection()?.collapseToEnd();
  }
}

async function cursorIn(page: Page) {
  let frame: Frame | undefined = page.mainFrame();
  while (frame) {
    const handle = await frame.evaluateHandle(() => {
      let active = document.activeElement;
      while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
      return active;
    });
    const active = handle.asElement() as ElementHandle<Element> | null;
    if (!active) return "nothing";
    const inner: Frame | null = await active.contentFrame();
    if (!inner) {
      if (await active.evaluate(takesText)) return "text";
      return (await active.evaluate((el) => {
        const drawn = Array.from(document.querySelectorAll("canvas"), (canvas) => canvas.getBoundingClientRect());
        return el === document.body && drawn.some((box) => box.width * box.height > (innerWidth * innerHeight) / 4);
      }))
        ? "canvas app"
        : "nothing";
    }
    frame = inner;
  }
  return "nothing";
}

type Point = { x: number; y: number };

async function onScreen(page: Page, { x, y }: Point): Promise<Point> {
  const size = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  if (x >= size.width || y >= size.height || x < 0 || y < 0)
    throw browserError(`That point is outside the screen, which is ${size.width} by ${size.height}. Scroll first.`);
  return { x, y };
}

async function middle(page: Page, element: ElementHandle<Element>) {
  const box = await element.boundingBox();
  if (!box) throw browserError("It is not visible. Open the menu or section that holds it.");
  return onScreen(page, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
}

const pointOf = (at: Place) => (at.x !== undefined && at.y !== undefined ? { x: at.x, y: at.y } : undefined);
const held = (action: Action) =>
  (action.hold ?? []).map((key) => (key === "Control" ? ("ControlOrMeta" as const) : key));

async function holding(page: Page, keys: string[], work: () => Promise<void>) {
  const down: string[] = [];
  try {
    for (const key of keys) {
      await page.keyboard.down(key);
      down.push(key);
    }
    await work();
  } finally {
    for (const key of down.reverse()) await page.keyboard.up(key).catch(() => {});
  }
}

const buttons = { double_click: { clickCount: 2 }, right_click: { button: "right" } } as const;
const pressing = (type: Action["type"]) => (type === "double_click" || type === "right_click" ? buttons[type] : {});

async function withoutChromeMenu(page: Page) {
  const stop = () => addEventListener("contextmenu", (event) => event.preventDefault(), { once: true });
  await Promise.all(page.frames().map((frame) => frame.evaluate(stop).catch(() => {})));
}

async function touchPoint(context: ActContext, action: Action) {
  const { page } = context;
  const at = await onScreen(page, pointOf(action)!);
  if (action.type === "drag") return drag(context, at, action);
  if (action.type === "right_click") await withoutChromeMenu(page);
  await holding(page, held(action), () =>
    action.type === "hover" ? page.mouse.move(at.x, at.y) : page.mouse.click(at.x, at.y, pressing(action.type)),
  );
}

async function drag(context: ActContext, from: Point, action: Action) {
  const { page, refs } = context;
  const to = action.to!;
  const given = pointOf(to);
  const element = given
    ? undefined
    : to.ref
      ? await refs.resolve(to.ref)
      : (await locate(context, to.name!, "drag")).element;
  const end = given ? await onScreen(page, given) : await middle(page, element!);
  await element?.dispose();
  await holding(page, held(action), async () => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    try {
      await page.mouse.move(end.x, end.y, { steps: 15 });
      await page.mouse.move(end.x, end.y);
    } finally {
      await page.mouse.up();
    }
  });
}

async function selectText(element: ElementHandle<Element>, text: string): Promise<Outcome> {
  const count = await element.evaluate((el, wanted) => {
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      const at = el.value.indexOf(wanted);
      if (at < 0) return 0;
      el.focus();
      el.setSelectionRange(at, at + wanted.length);
      return el.value.split(wanted).length - 1;
    }
    const nodes: { node: Node; from: number }[] = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let all = "";
    while (walker.nextNode()) {
      nodes.push({ node: walker.currentNode, from: all.length });
      all += walker.currentNode.textContent ?? "";
    }
    const at = all.indexOf(wanted);
    if (at < 0) return 0;
    const place = (offset: number, end: boolean) => {
      const { node, from } = nodes.findLast((one) => (end ? one.from < offset : one.from <= offset))!;
      return [node, offset - from] as const;
    };
    if (el instanceof HTMLElement) el.focus();
    const range = document.createRange();
    range.setStart(...place(at, false));
    range.setEnd(...place(at + wanted.length, true));
    const selection = getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    return all.split(wanted).length - 1;
  }, text);
  if (!count) throw browserError("That text is not in this element. Copy it exactly, including capitals.");
  return count > 1 ? { note: `the first of ${count} places with that text` } : {};
}

const notHere =
  "The page has no such shortcut, and Chrome's own don't work here. Use browser_find to look for text and select_text to highlight it.";
async function press(page: Page, key: string, send: () => Promise<void>) {
  if (!opensChromesOwn(key)) return send();
  const marks = await Promise.all(
    page.frames().map((frame) =>
      frame
        .evaluateHandle(() => {
          const seen = { unused: false };
          addEventListener("keydown", (event) => setTimeout(() => (seen.unused = !event.defaultPrevented)), {
            once: true,
            capture: true,
          });
          return seen;
        })
        .catch(() => null),
    ),
  );
  await send();
  const unused = await Promise.all(
    marks.map((mark) =>
      mark
        ?.evaluate(async (seen) => {
          await new Promise((resolve) => setTimeout(resolve, 20));
          return seen.unused;
        })
        .catch(() => false),
    ),
  );
  if (unused.some(Boolean)) throw browserError(notHere);
}

const isWholeRow = (el: Element) => el instanceof HTMLTableRowElement && el.cells.length > 1;
const onlyOneCell =
  "That is a whole row. Give the text of one cell as name, and near with text from its row if others say the same.";
const redrawn = new Error("The page redrew that element first");

export async function perform(context: ActContext, action: Action): Promise<Outcome> {
  for (let tries = 1; ; tries++) {
    try {
      return await attempt(context, action);
    } catch (error) {
      if (error !== redrawn) throw error;
      if (action.ref || tries === 4) throw browserError(stale);
    }
  }
}

async function attempt(context: ActContext, action: Action): Promise<Outcome> {
  const { page, refs } = context;
  context.checkStopped();

  switch (action.type) {
    case "back":
      if (!(await page.goBack({ waitUntil: "commit", timeout: 8000 })))
        throw browserError("There is no earlier page in this tab.");
      return {};
    case "wait": {
      const visible = page
        .frames()
        .map((frame) =>
          frame.getByText(action.text!).filter({ visible: true }).first().waitFor({ state: "visible", timeout: 8000 }),
        );
      await Promise.any(visible).catch(() => {
        throw browserError("That text did not appear within 8 s.");
      });
      return {};
    }
    case "scroll":
      return scroll(context, action);
    case "fill": {
      if (action.ref || action.name) break;
      const focused = (await context.capture()).lines.find((line) => line.states.includes("focused"));
      if (!focused) throw browserError("No field has the cursor. Give a ref or name.");
      action = { ...action, ref: focused.ref };
      break;
    }
    case "type":
      if (action.ref || action.name) break;
      if ((await cursorIn(page)) === "nothing")
        throw browserError("Nothing that takes text has the cursor. Click it first, or give a ref.");
      await page.keyboard.type(action.text!);
      return {};
    case "press": {
      const asked = keyOf(action.key!)!;
      const key = process.platform === "darwin" ? onMac(asked) : asked;
      action = { ...action, key };
      if (usesClipboard(key)) throw browserError(noClipboard);
      if (action.ref || action.name) break;
      const focused = (await context.capture()).lines.find((line) => line.states.includes("focused"));
      if (focused) {
        action = { ...action, ref: focused.ref };
        break;
      }
      const cursor = await cursorIn(page);
      if (/(^|\+)(Enter|Space)$/.test(key) && cursor === "nothing")
        throw browserError("Nothing has focus. Give a ref.");
      if (writesText(key) && cursor !== "text" && (cursor === "nothing" || /Backspace|Delete/.test(key)))
        throw browserError(onlyInText);
      await press(page, key, () => page.keyboard.press(key));
      return {};
    }
  }
  if (!action.ref && !action.name) {
    await touchPoint(context, action);
    return {};
  }

  const { element, line }: Found = action.ref
    ? { element: await refs.resolve(action.ref) }
    : await locate(context, action.name!, action.type, action.near);
  const outcome: Outcome = line
    ? { ref: line.ref, ...(plain(line.name) !== plain(action.name!) && { note: describe(line) }) }
    : {};
  try {
    switch (action.type) {
      case "click":
      case "double_click":
      case "right_click":
        if (action.type === "double_click" && (await element.evaluate(isWholeRow))) throw browserError(onlyOneCell);
        if (action.type === "right_click") await withoutChromeMenu(page);
        await element.click({ timeout: clickTimeout, modifiers: held(action), ...pressing(action.type) });
        return outcome;
      case "drag":
        await element.hover({ timeout: clickTimeout });
        await drag(context, await middle(page, element), action);
        return outcome;
      case "type":
        if (!(await element.evaluate(takesText))) throw browserError("This does not take text.");
        await element.evaluate(putCursorAtEnd);
        await page.keyboard.type(action.text!);
        return outcome;
      case "select_text":
        return { ...outcome, ...(await selectText(element, action.text!)) };
      case "hover":
        await element.hover({ timeout: clickTimeout });
        return outcome;
      case "press":
        if (writesText(action.key!) && !(await element.evaluate(takesText))) throw browserError(onlyInText);
        await press(page, action.key!, () => element.press(action.key!, { timeout: clickTimeout }));
        return outcome;
      case "check":
        await check(context, element, action.checked ?? true);
        return outcome;
      case "fill":
        await fill(page, element, action.text!);
        return outcome;
      case "select":
        return { ...outcome, ...(await select(context, element, action.text!)) };
      case "upload":
        await upload(context, element, action.files!);
        return outcome;
      default:
        return outcome;
    }
  } catch (error) {
    if (isBrowserError(error)) throw error;
    if (!(await element.evaluate((el) => el.isConnected).catch(() => false))) throw redrawn;
    const reason = await obstacle(context, element);
    if (reason) throw browserError(reason);
    throw error;
  } finally {
    await element.dispose();
  }
}

async function check(context: ActContext, element: ElementHandle<Element>, wanted: boolean) {
  if (await element.isVisible()) {
    const done = await element.setChecked(wanted, { timeout: clickTimeout }).then(
      () => true,
      () => false,
    );
    if (done) return;
  }
  if ((await element.isChecked()) === wanted) return;
  const label = (
    await element.evaluateHandle((el) => (el instanceof HTMLInputElement ? (el.labels?.[0] ?? null) : null))
  ).asElement();
  if (!label) throw browserError((await obstacle(context, element)) || "It could not be changed.");
  await label.click({ timeout: clickTimeout });
  await label.dispose();
  if ((await element.isChecked()) !== wanted) throw browserError("The page did not change it.");
}

const dateFormats: Record<string, string> = {
  date: "YYYY-MM-DD",
  time: "HH:MM",
  month: "YYYY-MM",
  week: "YYYY-Www",
  "datetime-local": "YYYY-MM-DDTHH:MM",
};

async function fill(page: Page, element: ElementHandle<Element>, text: string) {
  const kind = await element.evaluate((el) => {
    if (el instanceof HTMLSelectElement) return "select";
    if (el instanceof HTMLInputElement) return el.type;
    return el instanceof HTMLTextAreaElement || (el as HTMLElement).isContentEditable ? "text" : "";
  });
  if (kind === "select") throw browserError("This is a dropdown. Use select.");
  if (!kind || /^(checkbox|radio|file|button|submit|reset|image)$/.test(kind))
    throw browserError("This does not take text.");
  const read = () =>
    element.evaluate((el) => ("value" in el ? String(el.value) : ((el as HTMLElement).innerText ?? "")));
  await element.fill(text, { timeout: clickTimeout }).catch((error: unknown) => {
    const format = dateFormats[kind];
    if (format && String(error).includes("Malformed")) throw browserError(`This field needs ${format}.`);
    throw error;
  });
  if (text && !(await read()).trim()) {
    await element.focus();
    for (const [index, line] of text.split(/\r\n?|\n/).entries()) {
      if (index) await page.keyboard.insertText("\n");
      await page.keyboard.type(line);
    }
    if (!(await read()).trim()) throw browserError("The page did not keep the text.");
  }
}

async function select(context: ActContext, element: ElementHandle<Element>, text: string): Promise<Outcome> {
  const native = await element.evaluate((el, wanted) => {
    if (!(el instanceof HTMLSelectElement)) return null;
    const plain = (value: string) => value.replace(/\s+/g, " ").trim().toLowerCase();
    const options = Array.from(el.options, (option) => ({
      label: option.label.replace(/\s+/g, " ").trim(),
      value: option.value,
      index: option.index,
    }));
    const target = plain(wanted);
    const partial = options.filter((option) => plain(option.label).includes(target));
    const match =
      options.find((option) => plain(option.label) === target) ??
      options.find((option) => plain(option.value) === target) ??
      (partial.length === 1 ? partial[0] : undefined);
    return { index: match?.index, labels: options.map((option) => option.label) };
  }, text);
  if (native) {
    if (native.index === undefined)
      throw browserError("No such option. Options: " + clip(native.labels.join(" | "), 400, ""));
    const { index } = native;
    await (element as ElementHandle<HTMLSelectElement>).selectOption({ index }, { timeout: clickTimeout });
    return {};
  }
  const editable = await element.evaluate((el) => el.matches("input,[contenteditable]"));
  if (editable) await fill(context.page, element, text);
  else if (!(await element.evaluate((el) => el.matches("[aria-expanded=true]"))))
    await element.click({ timeout: clickTimeout });
  const option = await locate(context, text, "click");
  try {
    await option.element.click({ timeout: clickTimeout });
  } finally {
    await option.element.dispose();
  }
  return !option.line || plain(option.line.name) === plain(text) ? {} : { note: describe(option.line) };
}

async function upload({ page, folder }: ActContext, element: ElementHandle<Element>, names: string[]) {
  const files = names.map((name) => resolve(folder, name));
  for (const file of files)
    if (!(await stat(file).catch(() => null))?.isFile()) throw browserError(`There is no file at ${file}.`);
  const input = (
    await element.evaluateHandle((el) => {
      const own = el.matches("input[type=file]")
        ? el
        : (el.closest("label")?.control ?? el.querySelector("input[type=file]"));
      return own?.matches("input[type=file]") ? own : null;
    })
  ).asElement();
  if (input) {
    await input.setInputFiles(files, { timeout: clickTimeout });
    await input.dispose();
    return;
  }
  let chooser: FileChooser | undefined;
  const opened = page
    .waitForEvent("filechooser", { timeout: clickTimeout + 1500 })
    .then((value) => (chooser = value))
    .catch(() => undefined);
  await element.click({ timeout: clickTimeout });
  await opened;
  if (!chooser) throw browserError("That did not open a file picker.");
  await chooser.setFiles(files);
}

function scrollBy({ el, x, y }: { el: Element | null; x: number; y: number }) {
  const page = document.scrollingElement;
  const scrolls = (node: Element) =>
    node.scrollHeight > node.clientHeight + 8 &&
    (node === page || /auto|scroll/.test(getComputedStyle(node).overflowY));
  const area = (node: Element) => node.clientHeight * node.clientWidth;
  let target = el;
  while (target && !scrolls(target)) target = target.parentElement;
  if (el && (!target || target === page)) target = Array.from(el.querySelectorAll("*")).find(scrolls) ?? target;
  if (!target && page && scrolls(page)) target = page;
  target ??=
    Array.from(document.querySelectorAll("*"))
      .filter(scrolls)
      .sort((a, b) => area(b) - area(a))[0] ?? page;
  if (!target) return false;
  const { scrollTop, scrollLeft } = target;
  target.scrollBy({
    left: x,
    top: y || (x ? 0 : target.clientHeight * 0.85),
    behavior: "instant",
  });
  return target.scrollTop !== scrollTop || target.scrollLeft !== scrollLeft;
}

async function scroll(context: ActContext, action: Action): Promise<Outcome> {
  const { page, refs } = context;
  const until = action.text && plain(action.text);
  const element = action.ref ? await refs.resolve(action.ref) : undefined;
  const frame = (await element?.ownerFrame()) ?? page.mainFrame();
  const move = (x: number, y: number) => frame.evaluate(scrollBy, { el: element ?? null, x, y });
  try {
    if (!until) {
      const moved = await move(action.deltaX ?? 0, action.deltaY ?? 0);
      if (!moved) throw browserError("Nothing scrolled. It is already at the end.");
      return {};
    }
    let stuck = 0;
    for (let step = 0; step < 60; step++) {
      const view = await context.capture();
      const hit = view.lines.find((line) => plain(line.name).includes(until));
      if (hit) return { ref: hit.ref, around: hit.ref };
      stuck = (await move(0, action.deltaY ?? 0)) ? 0 : stuck + 1;
      if (stuck > 3) throw browserError("Reached the end without finding that text.");
      await still(page, stuck ? 600 : 250);
      context.checkStopped();
    }
    throw browserError("Scrolled 60 screens without finding that text.");
  } finally {
    await element?.dispose();
  }
}

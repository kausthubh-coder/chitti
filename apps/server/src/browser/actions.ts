import { stat } from "node:fs/promises";
import { resolve } from "node:path";
import type { ElementHandle, FileChooser, Page } from "playwright-core";
import { clip } from "./clip.logic.ts";
import { browserError, isBrowserError, type Line, type References, stale, type View } from "./document.ts";
import { inside } from "./format.logic.ts";
import { still } from "./settle.ts";
import type { Action } from "./tools.ts";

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

async function locate(context: ActContext, name: string, type: Action["type"]) {
  const started = performance.now();
  for (;;) {
    const { exact, lines } = named(await context.capture(), name, type);
    if (await context.navigated()) throw browserError(leftPage);
    const waited = performance.now() - started;
    if (lines.length > 1 && (exact || waited > 400))
      throw browserError(
        `${lines.length} elements match that name. Use a ref: ${lines.slice(0, 6).map(describe).join("; ")}`,
      );
    if (lines[0] && (exact || waited > 400)) return lines[0];
    if (waited > appearTimeout)
      throw browserError(`Nothing named ${JSON.stringify(name)} appeared. Check the current page.`);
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

const erases = (key: string) => /Backspace|Delete/.test(key);
const onlyInText = "Delete and Backspace only work in a text field. Use the page's own button.";
const takesText = (el: Element) =>
  el instanceof HTMLInputElement
    ? !/^(?:checkbox|radio|button|submit|reset|image|file|range|color)$/.test(el.type)
    : el instanceof HTMLTextAreaElement || (el instanceof HTMLElement && el.isContentEditable);

export async function perform(context: ActContext, action: Action): Promise<Outcome> {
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
    case "press": {
      if (action.ref || action.name) break;
      const focused = (await context.capture()).lines.find((line) => line.states.includes("focused"));
      if (focused) {
        action = { ...action, ref: focused.ref };
        break;
      }
      if (/Enter|Space/.test(action.key!)) throw browserError("Nothing has focus. Give a ref.");
      if (erases(action.key!)) throw browserError(onlyInText);
      await page.keyboard.press(action.key!);
      return {};
    }
  }

  let found: Line | undefined;
  if (!action.ref) found = await locate(context, action.name!, action.type);
  const ref = action.ref ?? found!.ref;
  const element = await refs.resolve(ref);
  const outcome: Outcome = found
    ? {
        ref,
        ...(plain(found.name) !== plain(action.name!) && { note: describe(found) }),
      }
    : {};
  try {
    switch (action.type) {
      case "click":
        await element.click({ timeout: clickTimeout });
        return outcome;
      case "hover":
        await element.hover({ timeout: clickTimeout });
        return outcome;
      case "press":
        if (erases(action.key!) && !(await element.evaluate(takesText))) throw browserError(onlyInText);
        await element.press(action.key!, { timeout: clickTimeout });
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
    if (!(await element.evaluate((el) => el.isConnected).catch(() => false))) throw browserError(stale);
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
  const target = await context.refs.resolve(option.ref);
  try {
    await target.click({ timeout: clickTimeout });
  } finally {
    await target.dispose();
  }
  return plain(option.name) === plain(text) ? {} : { note: describe(option) };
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

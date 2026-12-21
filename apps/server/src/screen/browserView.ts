import type { BrowserAction, FieldEdit } from "./browserComputer.ts";
import type { uploadFields } from "./uploadFields.ts";

type Target = { element: Element; state: string; listed: boolean; form?: HTMLFormElement | null };
type View = {
  id: string;
  page: string;
  focus: Element | null;
  targets: Map<string, Target>;
};
type DocumentState = {
  id: string;
  next: number;
  refs: WeakMap<Element, { ref: string; identity: string }>;
  view?: View;
  search?: { frame: string; matches: number; occurrence: number; needle: string; target?: Element };
};

export function browserView(
  discover: typeof uploadFields,
  id: string,
  input?: BrowserAction,
  waitText?: string,
  mode: "inspect" | "verify" | "edit" = "inspect",
  edited?: FieldEdit[],
  first?: string,
  searchFrame?: string,
) {
  if (document.visibilityState !== "visible") return { kind: "hidden" } as const;
  if (!["https:", "http:"].includes(location.protocol) || !document.body) return { kind: "loading" } as const;
  const privateField =
    'input[type=password],input[autocomplete~="one-time-code" i],input[autocomplete~="current-password" i],input[autocomplete~="new-password" i],input[autocomplete~="cc-number" i],input[autocomplete~="cc-csc" i]';
  const roots: (Document | ShadowRoot)[] = [document];
  for (const root of roots) {
    if (root.querySelector(privateField)) return { kind: "private" } as const;
    for (const node of root.querySelectorAll("*")) if (node.shadowRoot) roots.push(node.shadowRoot);
  }

  const world = globalThis as typeof globalThis & { visual?: DocumentState };
  world.visual ??= { id: id.split(".")[1]!, next: 1, refs: new WeakMap() };
  const doc = world.visual;
  const modal = document.querySelector("dialog:modal");
  let focus = document.activeElement;
  while (focus?.shadowRoot?.activeElement) focus = focus.shadowRoot.activeElement;
  const pageState = () =>
    JSON.stringify([location.href, innerWidth, innerHeight, scrollX, scrollY, window.devicePixelRatio]);
  const page = pageState();
  const inModal = (el: Element) =>
    !modal || modal.contains(el) || modal.contains((el.getRootNode() as ShadowRoot).host);
  const selector =
    "a,button,input,label,textarea,select,summary,[role=button],[role=menuitem],[role=link],[role=option],[role=tab],[role=checkbox],[role=radio],[role=switch],[role=combobox],[role=textbox],[contenteditable],canvas,iframe";
  const heading = "h1,h2,h3,h4,h5,h6,legend,[role=heading]";
  const clean = (value: string | null | undefined) => value?.trim().replace(/\s+/g, " ") ?? "";
  const visible = (node: Element) =>
    !node.closest("[hidden],[inert],[aria-hidden=true]") &&
    node.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
    node.getClientRects().length > 0;
  const publicText = (node: Node) => {
    const parent = node.parentElement;
    return parent && !parent.closest("textarea,select,script,style,[contenteditable]") && visible(parent);
  };
  const rendered = (node: Element) => {
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    const parts: string[] = [];
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      if (publicText(text)) parts.push(text.nodeValue ?? "");
    }
    return clean(parts.join(" "));
  };
  const accessible = (node: Element) =>
    clean((node.ariaLabelledByElements ?? []).filter(visible).map(rendered).join(" ")) || clean(node.ariaLabel);
  const label = (node: Element) => {
    const fieldLabel =
      (node instanceof HTMLInputElement || node instanceof HTMLSelectElement || node instanceof HTMLTextAreaElement) &&
      node.labels?.[0];
    return (
      accessible(node) ||
      (fieldLabel && visible(fieldLabel) && rendered(fieldLabel)) ||
      rendered(node) ||
      clean(node.getAttribute("placeholder")) ||
      clean(node.getAttribute("title"))
    );
  };
  const context = (node: Element) => {
    const group = node.closest("tr,li,[role=row],[role=listitem],article,fieldset,section,dialog,[role=dialog]");
    if (!group) return "";
    const title = group.querySelector(`${heading},th,td,[role=rowheader],[role=cell]`);
    return accessible(group) || (title && visible(title) ? rendered(title) : "");
  };
  const final =
    /^(send|submit|post|publish|apply|pay|buy|order|confirm|schedule|save|upload|attach|choose files?|delete|purchase|place order|checkout)\b/i;
  const scheduleTime = (el: Element) => {
    const box = el.closest("dialog,[role=dialog]");
    if (location.origin !== "https://www.linkedin.com" || !box || !el.matches("button,[role=button]")) return false;
    if (/^schedule post$/i.test(label(el)) && !rendered(el) && box.querySelector("[contenteditable]")) return true;
    const title = accessible(box) || rendered(box.querySelector(heading) ?? box);
    return (
      /^(?:next|confirm|done)$/i.test(label(el)) &&
      /^schedule post$/i.test(title) &&
      !box.querySelector("[contenteditable],textarea,input[type=file],iframe")
    );
  };
  const review = (node: Element) => {
    for (let el: Element | null = node; el; el = el.parentElement ?? (el.getRootNode() as ShadowRoot).host) {
      if (!el.matches(selector)) continue;
      const field = el instanceof HTMLLabelElement ? el.control : el;
      if (
        field?.matches("input[type=file],input[type=submit],input[type=image],iframe") ||
        (field instanceof HTMLButtonElement && field.form && field.type === "submit")
      )
        return true;
      if (
        !scheduleTime(el) &&
        [
          label(el),
          clean(el.ariaLabel),
          clean(el.textContent),
          rendered(el),
          el instanceof HTMLInputElement ? clean(el.value) : "",
        ].some((text) => final.test(text))
      )
        return true;
    }
    return false;
  };
  const disabled = (node: Element) => node.matches(":disabled") || !!node.closest("[inert],[aria-disabled=true]");
  const textField = (el: Element): el is HTMLInputElement | HTMLTextAreaElement =>
    el instanceof HTMLTextAreaElement ||
    (el instanceof HTMLInputElement && ["text", "email", "search", "tel", "url", "number"].includes(el.type));
  const writable = (el: Element) => !disabled(el) && !el.matches('[aria-readonly="true"],[readonly]') && !review(el);
  const optionLabel = (option: HTMLOptionElement) => clean(option.label);
  const available = (option: HTMLOptionElement) =>
    !disabled(option) && !option.closest("[hidden],[aria-hidden=true]") && getComputedStyle(option).display !== "none";
  const choices = (select: HTMLSelectElement) => Array.from(select.options).filter(available);
  const containingForm = (el: Element) => (el instanceof HTMLSelectElement || textField(el) ? el.form : undefined);
  const kept = (edit: FieldEdit, seen: Map<string, Target>) => {
    const target = seen.get(edit.ref);
    const el = target?.element;
    if (!el?.isConnected || containingForm(el) !== target?.form || !visible(el)) return false;
    return edit.type === "fill"
      ? textField(el) && el.value === edit.text
      : el instanceof HTMLSelectElement &&
          !el.multiple &&
          choices(el).some((option) => option.selected && optionLabel(option) === edit.option);
  };
  const identityOf = (node: Element) =>
    JSON.stringify([
      label(node),
      context(node),
      node.ariaLabel,
      node.getAttribute("href"),
      node.getAttribute("type"),
      node.getAttribute("role"),
      node.getAttribute("form"),
      node.getAttribute("formaction"),
      node.getAttribute("name"),
      node.getAttribute("id"),
      node.getAttribute("aria-controls"),
    ]);
  const state = (node: Element, identity = identityOf(node)) =>
    JSON.stringify([
      identity,
      node.getBoundingClientRect(),
      node.ariaExpanded,
      node.ariaSelected,
      node.ariaChecked,
      node.ariaPressed,
      disabled(node),
      node.getAttribute("readonly"),
      node.getAttribute("aria-readonly"),
      node.getAttribute("maxlength"),
      node.getAttribute("autocomplete"),
      containingForm(node)?.action,
      node instanceof HTMLSelectElement && [
        node.multiple,
        Array.from(node.options, (option) => [optionLabel(option), option.value, option.selected, available(option)]),
      ],
      node instanceof HTMLInputElement && node.checked,
      "value" in node ? node.value : null,
      node.matches("button,[role=button],a,[contenteditable]") ? node.textContent : null,
    ]);
  const hit = (x: number, y: number) => {
    let el = document.elementFromPoint(x, y);
    while (el?.shadowRoot) {
      const child = el.shadowRoot.elementFromPoint(x, y);
      if (!child || child === el || child.getRootNode() !== el.shadowRoot) break;
      el = child;
    }
    return el;
  };
  const searchLabel = (el: Element) => (el.matches(`${heading},${selector}`) ? label(el) : rendered(el));
  if (input) {
    const last = doc.view;
    const stale = { kind: "stale" } as const;
    if (!last || last.id !== id || last.page !== page || last.focus !== focus) return stale;
    if (input.type === "find" && searchFrame) {
      const needle = clean(input.text).toLowerCase();
      const names = `${heading},${selector}`;
      const seen = new Set<Element>();
      let target: Element | undefined;
      for (const root of roots) {
        const nodes = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
        for (let node = nodes.nextNode(); node && seen.size < 101; node = nodes.nextNode()) {
          const el = node instanceof Element ? node : node.parentElement;
          if (!el || seen.has(el)) continue;
          if (node instanceof Element) {
            if (!el.matches(names) || (el instanceof HTMLLabelElement && el.control && visible(el.control))) continue;
          } else if (!clean(node.nodeValue).toLowerCase().includes(needle) || el.closest(names) || !publicText(node))
            continue;
          if (!inModal(el) || el.closest("[contenteditable]") || !visible(el)) continue;
          if (node instanceof Element && !searchLabel(el).toLowerCase().includes(needle)) continue;
          seen.add(el);
          if (seen.size === input.occurrence) target = el;
        }
      }
      doc.search = { frame: searchFrame, matches: seen.size, occurrence: input.occurrence, needle, target };
      target?.scrollIntoView({ behavior: "instant", block: "center", inline: "nearest" });
      return { kind: "searched" } as const;
    }
    if (edited?.some((edit) => !kept(edit, last.targets))) return stale;
    const valid = (target?: Target) =>
      target?.element.isConnected &&
      visible(target.element) &&
      target.state === state(target.element) &&
      (input.type === "scroll" || input.type === "hover" || !disabled(target.element));
    if ("ref" in input) {
      const target = last.targets.get(input.ref);
      if (!target?.listed || !valid(target)) return stale;
      const el = target.element;
      if (input.type !== "hover" && review(el)) return { kind: "review" } as const;
      const rect = el.getBoundingClientRect();
      const left = Math.max(0, rect.left);
      const right = Math.min(innerWidth, rect.right);
      const top = Math.max(0, rect.top);
      const bottom = Math.min(innerHeight, rect.bottom);
      for (const fraction of [0.5, 0.2, 0.8]) {
        const x = left + (right - left) * fraction;
        const y = (top + bottom) / 2;
        const at = hit(x, y);
        if (at?.closest(selector) !== el || (input.type !== "hover" && review(at))) continue;
        const ready = { kind: "ready", point: { x, y }, ref: input.ref } as const;
        if (input.type !== "fill" && input.type !== "select") return ready;
        if (!writable(el) || !(el instanceof HTMLElement)) return stale;
        if (containingForm(el) !== target.form || (first && target.form !== last.targets.get(first)?.form))
          return stale;
        const unchanged = () =>
          pageState() === page &&
          valid(target) &&
          containingForm(el) === target.form &&
          !edited?.some((edit) => !kept(edit, last.targets)) &&
          el.matches(":focus") &&
          hit(x, y)?.closest(selector) === el &&
          !roots.some((root) => root.querySelector(privateField)) &&
          writable(el);
        if (input.type === "fill") {
          if (!textField(el) || (el.maxLength >= 0 && input.text.length > el.maxLength)) return stale;
          if (mode !== "edit") return ready;
          if (el.value === input.text) return { kind: "edited" } as const;
          el.focus({ preventScroll: true });
          if (!unchanged()) return stale;
          const update = { bubbles: true, composed: true, inputType: "insertReplacementText", data: input.text };
          if (!el.dispatchEvent(new InputEvent("beforeinput", { ...update, cancelable: true })) || !unchanged())
            return stale;
          el.value = input.text;
          el.dispatchEvent(new InputEvent("input", update));
        } else {
          if (!(el instanceof HTMLSelectElement) || el.multiple) return stale;
          const match = choices(el).filter((option) => optionLabel(option) === input.option);
          if (match.length !== 1) return stale;
          if (final.test(input.option)) return { kind: "review" } as const;
          if (mode !== "edit") return ready;
          const choice = match[0]!;
          if (choice.selected) return { kind: "edited" } as const;
          el.focus({ preventScroll: true });
          if (!unchanged() || el.options[choice.index] !== choice) return stale;
          el.selectedIndex = choice.index;
          el.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
        }
        if (el.isConnected) el.dispatchEvent(new Event("change", { bubbles: true }));
        last.focus = el;
        return { kind: "edited" } as const;
      }
      return stale;
    }
    if ("x" in input) {
      const el = hit(input.x, input.y);
      if (!el) return stale;
      const target = el.closest(selector);
      if (input.type === "click" && review(el)) return { kind: "review" } as const;
      if (target && !valid(last.targets.get(doc.refs.get(target)?.ref ?? ""))) return stale;
      return {
        kind: "ready",
        point: { x: input.x, y: input.y },
        ref: target ? doc.refs.get(target)?.ref : undefined,
      } as const;
    }
    if (input.type === "text" || input.type === "selectAll" || input.type === "key") {
      if (focus?.matches("iframe,input[type=file]")) return { kind: "review" } as const;
      if (input.type !== "key" && !focus?.matches("input:not([type=file]),textarea,[contenteditable]")) return stale;
      if (focus?.matches(selector) && !valid(last.targets.get(doc.refs.get(focus)?.ref ?? ""))) return stale;
    }
    return { kind: "ready" } as const;
  }

  const targets = new Map<string, Target>();
  const controls = [];
  let truncated = false;
  let optionBudget = 4200;
  let busy = false;
  const progress = '[aria-busy="true"],[role=progressbar]:not([aria-valuenow]),progress:not([value])';
  const loading = /^(loading|searching|fetching|processing|please wait)(?:\b|…)/i;
  const headings: string[] = [];
  const messages: string[] = [];
  const inView = (rect: DOMRect) =>
    rect.width > 0 &&
    rect.height > 0 &&
    rect.top < innerHeight &&
    rect.left < innerWidth &&
    rect.right > 0 &&
    rect.bottom > 0;
  for (const root of roots) {
    for (const el of root.querySelectorAll(
      `${selector},${heading},${progress},output,[role=status],[role=alert],[aria-live]`,
    )) {
      if (!inModal(el)) continue;
      if (!inView(el.getBoundingClientRect()) || !visible(el)) continue;
      if (el.matches(progress)) busy = true;
      if (el.matches(heading) && headings.length < 12) headings.push(rendered(el).slice(0, 160));
      if (el.matches("output,[role=status],[role=alert],[aria-live]") && messages.length < 12) {
        const text = rendered(el);
        if (text) messages.push(text.slice(0, 300));
      }
      if (!el.matches(selector)) continue;
      const identity = identityOf(el);
      const known = doc.refs.get(el);
      const ref = known?.identity === identity ? known.ref : `${doc.id.slice(0, 8)}-${doc.next++}`;
      doc.refs.set(el, { ref, identity });
      const duplicateLabel = el instanceof HTMLLabelElement && el.control && visible(el.control);
      const listed = !duplicateLabel && (controls.length < 80 || el === focus);
      if (!duplicateLabel && !listed) truncated = true;
      targets.set(ref, { element: el, state: state(el, identity), listed, form: containingForm(el) });
      if (!listed) continue;
      const select = el instanceof HTMLSelectElement && !el.multiple ? el : undefined;
      const options: string[] | undefined = select && writable(el) ? [] : undefined;
      let moreOptions = false;
      if (options && select)
        for (const option of choices(select)) {
          const name = optionLabel(option);
          if (!name) continue;
          if (name.length > 200 || options.length >= 80 || name.length > optionBudget) {
            moreOptions = true;
            continue;
          }
          options.push(name);
          optionBudget -= name.length;
        }
      const selected = select?.selectedOptions[0];
      controls.push({
        ref,
        role: el.getAttribute("role") || (el instanceof HTMLInputElement ? el.type : el.localName),
        name: label(el).slice(0, 120),
        context: context(el).slice(0, 100) || undefined,
        focused: el === focus || undefined,
        filled: textField(el) ? !!el.value : undefined,
        fillable: (textField(el) && writable(el)) || undefined,
        options,
        moreOptions: moreOptions || undefined,
        disabled: disabled(el) || undefined,
        review: review(el) || undefined,
        expanded: el.ariaExpanded ?? undefined,
        selected:
          selected && available(selected) ? optionLabel(selected).slice(0, 200) : (el.ariaSelected ?? undefined),
        checked: el.matches("input[type=checkbox],input[type=radio]")
          ? (el as HTMLInputElement).checked
          : (el.ariaChecked ?? undefined),
      });
    }
  }
  const visibleText = (needle: string, labels: string[]) => {
    const matches = (value: string) => value.toLowerCase().includes(needle);
    let matched = !needle || [...headings, ...messages, ...labels].some(matches);
    let text = "";
    let line: Element | null = null;
    let cell: Element | null = null;
    const lines = `${heading},p,li,dt,dd,tr,[role=row],article,section,blockquote,pre,div`;
    const range = document.createRange();
    for (const root of roots) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (matched && text.length >= 2200) return { text, matched, moreText: true };
        const parent = node.parentElement;
        const part = clean(node.nodeValue);
        if (!part || !parent || !inModal(parent) || !publicText(node)) continue;
        const control = parent.closest(`${selector},output,[role=status],[role=alert],[aria-live]`);
        const include = text.length < 2200 && (!control || control.matches("a,[role=link]"));
        if (!include && (matched || !matches(part))) continue;
        range.selectNodeContents(node);
        if (
          !Array.from(range.getClientRects()).some((rect) => {
            if (!inView(rect)) return false;
            const x = (Math.max(0, rect.left) + Math.min(innerWidth, rect.right)) / 2;
            const y = (Math.max(0, rect.top) + Math.min(innerHeight, rect.bottom)) / 2;
            return hit(x, y) === parent;
          })
        )
          continue;
        if (include) {
          if (part.length <= 80 && loading.test(part)) busy = true;
          const nextCell = parent.closest("th,td,[role=cell],[role=rowheader],[role=columnheader],[role=gridcell]");
          const nextLine = nextCell?.closest("tr,[role=row]") ?? parent.closest(lines);
          const separator = !text ? "" : nextLine !== line ? "\n" : nextCell !== cell ? "\t" : " ";
          text = (text + separator + part).slice(0, 2200);
          line = nextLine;
          cell = nextCell;
        }
        if (!matched && (matches(part) || matches(clean(text)))) matched = true;
      }
    }
    return { text, matched, moreText: text.length >= 2200 || undefined };
  };
  if (mode === "verify") {
    const prior = doc.view;
    if (
      !prior ||
      prior.id !== id ||
      prior.page !== page ||
      prior.focus !== focus ||
      prior.targets.size !== targets.size
    )
      return { kind: "stale" } as const;
    for (const [ref, target] of targets)
      if (prior.targets.get(ref)?.state !== target.state) return { kind: "stale" } as const;
  }
  doc.view = { id, page, focus, targets };
  const { text, matched, moreText } = visibleText(
    clean(waitText).toLowerCase(),
    controls.map((control) => control.name),
  );
  const retainedRefs = edited?.filter((edit) => kept(edit, targets)).map(({ ref }) => ref);
  if (doc.search?.frame !== id) doc.search = undefined;
  const search = doc.search;
  const shown = (el: Element, needle: string) => {
    if (!el.isConnected || !inModal(el) || !visible(el) || !searchLabel(el).toLowerCase().includes(needle))
      return false;
    const rect = el.getBoundingClientRect();
    const x = (Math.max(0, rect.left) + Math.min(innerWidth, rect.right)) / 2;
    const y = (Math.max(0, rect.top) + Math.min(innerHeight, rect.bottom)) / 2;
    return inView(rect) && el.contains(hit(x, y));
  };
  return {
    kind: "view",
    find: search && {
      matches: Math.min(100, search.matches),
      more: search.matches > 100 || undefined,
      occurrence: search.target ? search.occurrence : undefined,
      visible: search.target && shown(search.target, search.needle),
    },
    matched: waitText ? matched : undefined,
    text: text || undefined,
    moreText,
    busy: busy || messages.some((message) => loading.test(message)) || undefined,
    retainedRefs,
    documentId: doc.id,
    title: document.title.slice(0, 120),
    origin: location.origin,
    width: innerWidth,
    height: innerHeight,
    scrollX,
    scrollY,
    headings,
    messages,
    controls,
    uploads: discover().options,
    moreControls: truncated || undefined,
  } as const;
}

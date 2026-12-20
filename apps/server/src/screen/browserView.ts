import type { BrowserAction } from "./browserComputer.ts";
import type { uploadFields } from "./uploadFields.ts";

type Target = { element: Element; state: string; listed: boolean };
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
};

export function browserView(
  discover: typeof uploadFields,
  id: string,
  input?: BrowserAction,
  waitText?: string,
  verify = false,
) {
  if (document.visibilityState !== "visible") return { kind: "hidden" } as const;
  if (!["https:", "http:"].includes(location.protocol) || !document.body) return { kind: "loading" } as const;
  const privateField =
    'input[type=password],input[autocomplete~="one-time-code" i],input[autocomplete~="current-password" i],input[autocomplete~="new-password" i]';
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
  const page = JSON.stringify([location.href, innerWidth, innerHeight, scrollX, scrollY, window.devicePixelRatio]);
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
  const review = (node: Element) => {
    for (let el: Element | null = node; el; el = el.parentElement ?? (el.getRootNode() as ShadowRoot).host) {
      if (!el.matches(selector)) continue;
      const field = el instanceof HTMLLabelElement ? el.control : el;
      if (
        field?.matches("input[type=file],input[type=submit],input[type=image],iframe") ||
        (field instanceof HTMLButtonElement && field.form && field.type === "submit")
      )
        return true;
      const final =
        /^(send|submit|post|publish|apply|pay|buy|order|confirm|schedule|save|upload|attach|choose files?|delete|purchase|place order|checkout)\b/i;
      if (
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
  if (input) {
    const last = doc.view;
    const stale = { kind: "stale" } as const;
    if (!last || last.id !== id || last.page !== page || last.focus !== focus) return stale;
    const valid = (target?: Target) =>
      target?.element.isConnected &&
      visible(target.element) &&
      target.state === state(target.element) &&
      (input.type === "scroll" || input.type === "hover" || !disabled(target.element));
    if ("ref" in input) {
      const target = last.targets.get(input.ref);
      if (!target?.listed || !valid(target)) return stale;
      const el = target.element;
      if (input.type === "click" && review(el)) return { kind: "review" } as const;
      const rect = el.getBoundingClientRect();
      const left = Math.max(0, rect.left);
      const right = Math.min(innerWidth, rect.right);
      const top = Math.max(0, rect.top);
      const bottom = Math.min(innerHeight, rect.bottom);
      for (const fraction of [0.5, 0.2, 0.8]) {
        const x = left + (right - left) * fraction;
        const y = (top + bottom) / 2;
        const at = hit(x, y);
        if (at?.closest(selector) === el && (input.type !== "click" || !review(at)))
          return { kind: "ready", point: { x, y }, ref: input.ref } as const;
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
  const headings: string[] = [];
  const messages: string[] = [];
  const inView = (rect: DOMRect) =>
    rect.width > 0 &&
    rect.height > 0 &&
    rect.top < innerHeight &&
    rect.left < innerWidth &&
    rect.right > 0 &&
    rect.bottom > 0;
  const inModal = (el: Element) =>
    !modal || modal.contains(el) || modal.contains((el.getRootNode() as ShadowRoot).host);
  for (const root of roots) {
    for (const el of root.querySelectorAll(`${selector},${heading},output,[role=status],[role=alert],[aria-live]`)) {
      if (!inModal(el)) continue;
      if (!inView(el.getBoundingClientRect()) || !visible(el)) continue;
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
      targets.set(ref, { element: el, state: state(el, identity), listed });
      if (!listed) continue;
      controls.push({
        ref,
        role: el.getAttribute("role") || (el instanceof HTMLInputElement ? el.type : el.localName),
        name: label(el).slice(0, 120),
        context: context(el).slice(0, 100) || undefined,
        focused: el === focus || undefined,
        filled:
          el instanceof HTMLTextAreaElement ||
          (el instanceof HTMLInputElement && ["text", "email", "search", "tel", "url", "number"].includes(el.type))
            ? !!el.value
            : undefined,
        disabled: disabled(el) || undefined,
        review: review(el) || undefined,
        expanded: el.ariaExpanded ?? undefined,
        selected: el.ariaSelected ?? undefined,
        checked: el.matches("input[type=checkbox],input[type=radio]")
          ? (el as HTMLInputElement).checked
          : (el.ariaChecked ?? undefined),
      });
    }
  }
  const containsText = (needle: string, labels: string[]) => {
    const matches = (value: string) => value.toLowerCase().includes(needle);
    if ([...headings, ...messages, ...labels].some(matches)) return true;
    const range = document.createRange();
    for (const root of roots) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const parent = node.parentElement;
        if (!parent || !matches(clean(node.nodeValue)) || !inModal(parent) || !publicText(node)) continue;
        range.selectNodeContents(node);
        if (inView(range.getBoundingClientRect())) return true;
      }
    }
    return false;
  };
  if (verify) {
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
  return {
    kind: "view",
    matched: waitText
      ? containsText(
          waitText.toLowerCase(),
          controls.map((control) => control.name),
        )
      : undefined,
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

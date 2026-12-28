{
  const SECRET_FIELD = /one-time-code|cc-(number|csc|exp)|card[-_ ]?(number|num|no)\b|\bcv[cv]2?\b|security[-_ ]?code/i;
  const HIDDEN_FROM_BOTS = "one-time-code";
  const NAMED_BY = ["autocomplete", "name", "id", "placeholder", "aria-label"];
  const KEY = /AIza[\w-]{6,}|(?<![a-z])sk_[\da-f]{12,}/;
  const WHOLE_KEY = /AIza[\w-]{35}|(?<![a-z])sk_[\da-f]{48}/;
  const KEY_BEGINS = /(?:AIza[\w-]*|(?<![a-z])sk_[\da-f]*)$/;
  const KEY_HIDDEN = "[key hidden by Chitti]";
  const KEY_ROW = "tr,[role=row],li,dialog,[role=dialog],form,section";
  const FIELDS_AGAIN_MS = 200;
  const KEYS_KEPT = 200;
  const CHANGES = {
    childList: true,
    characterData: true,
    subtree: true,
    attributes: true,
    attributeFilter: [...NAMED_BY, "style", "value"],
  };
  const followed = new WeakSet();
  const withoutRoot = new Set();
  const fields = new Set();
  globalThis.chittiHiddenKeys ??= new Map();
  const keys = globalThis.chittiHiddenKeys;

  function forget(node) {
    for (const [ref, key] of keys) if (key.node === node) keys.delete(ref);
  }

  function keep(node, value) {
    if ([...keys.values()].some((key) => key.node === node && key.value === value)) return;
    if (keys.size >= KEYS_KEPT) keys.delete(keys.keys().next().value);
    keys.set(Math.random().toString(36).slice(2, 8), { node, value });
  }

  const elementOf = (node) => (node instanceof Text ? (node.parentElement ?? node.getRootNode().host) : node);

  function textsIn(node) {
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    const texts = [];
    while (walker.nextNode()) texts.push(walker.currentNode);
    return texts;
  }

  function keyFrom(text) {
    const own = KEY.exec(text.data);
    if (own && (WHOLE_KEY.test(own[0]) || !KEY_BEGINS.test(text.data.trimEnd()))) return { pieces: [text], found: own };
    if (!own && !KEY_BEGINS.test(text.data.trimEnd())) return null;
    for (let around = text.parentElement, up = 0; around && up < 3; around = around.parentElement, up++) {
      const found = WHOLE_KEY.exec(around.textContent);
      if (found) return { pieces: textsIn(around), found };
    }
    return own && { pieces: [text], found: own };
  }

  function hideKeyText(text) {
    if (!/AIza|sk_/.test(text.data)) return;
    const parent = text.parentElement;
    if (parent?.closest("script,style,template,textarea")) return;
    const key = keyFrom(text);
    if (!key) return;
    if (parent?.isContentEditable) {
      parent.style.setProperty("-webkit-text-security", "disc", "important");
      return;
    }
    const { pieces, found } = key;
    if (!text.data.includes(KEY_HIDDEN)) for (const piece of pieces) forget(piece);
    const end = found.index + found[0].length;
    let at = 0;
    let held = null;
    for (const piece of pieces) {
      const { data } = piece;
      const from = Math.max(found.index - at, 0);
      const to = end - at;
      at += data.length;
      if (from >= data.length || to <= 0) continue;
      piece.data = data.slice(0, from) + (held ? "" : KEY_HIDDEN) + data.slice(to);
      held ??= piece;
    }
    keep(held, found[0]);
    hideKeyText(held);
  }

  function hide(field) {
    const key = KEY.exec(field.value)?.[0];
    if (key) keep(field, key);
    if (!key && !SECRET_FIELD.test(NAMED_BY.map((name) => field.getAttribute(name) ?? "").join(" "))) return;
    const autocomplete = field.getAttribute("autocomplete") ?? "";
    if (!autocomplete.toLowerCase().includes(HIDDEN_FROM_BOTS))
      field.setAttribute("autocomplete", `${autocomplete} ${HIDDEN_FROM_BOTS}`.trim());
    if (field.style.getPropertyPriority("-webkit-text-security") !== "important")
      field.style.setProperty("-webkit-text-security", "disc", "important");
  }

  function look(element) {
    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
      fields.add(element);
      hide(element);
    } else if (element instanceof HTMLElement) {
      const root = chrome.dom.openOrClosedShadowRoot(element);
      if (root) {
        withoutRoot.delete(element);
        follow(root);
      } else if (element.localName.includes("-")) withoutRoot.add(element);
    }
  }

  function lookInside(node) {
    if (node instanceof Text) return hideKeyText(node);
    look(node);
    for (const text of textsIn(node)) hideKeyText(text);
    for (const element of node.querySelectorAll?.("*") ?? []) look(element);
  }

  function lookAgain() {
    for (const element of withoutRoot) {
      if (!element.isConnected) withoutRoot.delete(element);
      else look(element);
    }
    lookAtFields();
  }

  function lookAtFields() {
    for (const field of fields) {
      if (!field.isConnected) fields.delete(field);
      else if (KEY.test(field.value)) hide(field);
    }
  }

  function follow(root) {
    if (followed.has(root)) return;
    followed.add(root);
    new MutationObserver((changes) => {
      for (const { type, target, addedNodes } of changes) {
        if (type === "attributes") look(target);
        else if (type === "characterData") hideKeyText(target);
        else for (const node of addedNodes) lookInside(node);
      }
      lookAgain();
    }).observe(root, CHANGES);
    for (const event of ["focusin", "input"])
      root.addEventListener(event, ({ target }) => look(target), { capture: true, passive: true });
    lookInside(root);
  }

  function shown({ node, value }) {
    const element = elementOf(node);
    const holds = node instanceof Text ? node.data.includes(KEY_HIDDEN) : node.value.includes(value);
    return holds && element?.isConnected && element.getClientRects().length > 0 && element.checkVisibility();
  }

  function nameOf(node) {
    const element = elementOf(node);
    const named = [element.labels?.[0]?.innerText, element.getAttribute("aria-label"), element.name].find(Boolean);
    const around = (element.closest(KEY_ROW) ?? element.parentElement)?.innerText;
    return [named, around].filter(Boolean).join(" in ").replace(/\s+/g, " ").slice(0, 200);
  }

  globalThis.chittiKeysShown = () =>
    [...keys].flatMap(([ref, key]) =>
      shown(key) ? [{ ref, value: key.value, label: nameOf(key.node), host: location.hostname }] : [],
    );

  follow(document);
  setInterval(lookAtFields, FIELDS_AGAIN_MS);
  document.addEventListener("load", ({ target }) => target instanceof HTMLScriptElement && lookInside(document), true);
  document.addEventListener("DOMContentLoaded", () => lookInside(document));
  window.addEventListener("load", () => lookInside(document));
}

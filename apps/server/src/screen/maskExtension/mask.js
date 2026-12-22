{
  const SECRET_FIELD = /one-time-code|cc-(number|csc|exp)|card[-_ ]?(number|num|no)\b|\bcv[cv]2?\b|security[-_ ]?code/i;
  const HIDDEN_BY_CODEX = "one-time-code";
  const NAMED_BY = ["autocomplete", "name", "id", "placeholder", "aria-label"];
  const CHANGES = { childList: true, subtree: true, attributes: true, attributeFilter: [...NAMED_BY, "style"] };
  const followed = new WeakSet();
  const withoutRoot = new Set();

  function hide(field) {
    if (!SECRET_FIELD.test(NAMED_BY.map((name) => field.getAttribute(name) ?? "").join(" "))) return;
    const autocomplete = field.getAttribute("autocomplete") ?? "";
    if (!autocomplete.toLowerCase().includes(HIDDEN_BY_CODEX))
      field.setAttribute("autocomplete", `${autocomplete} ${HIDDEN_BY_CODEX}`.trim());
    if (field.style.getPropertyPriority("-webkit-text-security") !== "important")
      field.style.setProperty("-webkit-text-security", "disc", "important");
  }

  function look(element) {
    if (element instanceof HTMLInputElement) hide(element);
    else if (element instanceof HTMLElement) {
      const root = chrome.dom.openOrClosedShadowRoot(element);
      if (root) {
        withoutRoot.delete(element);
        follow(root);
      } else if (element.localName.includes("-")) withoutRoot.add(element);
    }
  }

  function lookInside(node) {
    look(node);
    for (const element of node.querySelectorAll?.("*") ?? []) look(element);
  }

  function lookAgain() {
    for (const element of withoutRoot) {
      if (!element.isConnected) withoutRoot.delete(element);
      else look(element);
    }
  }

  function follow(root) {
    if (followed.has(root)) return;
    followed.add(root);
    new MutationObserver((changes) => {
      for (const { type, target, addedNodes } of changes) {
        if (type === "attributes") look(target);
        else for (const node of addedNodes) lookInside(node);
      }
      lookAgain();
    }).observe(root, CHANGES);
    for (const event of ["focusin", "input"])
      root.addEventListener(event, ({ target }) => look(target), { capture: true, passive: true });
    lookInside(root);
  }

  follow(document);
  document.addEventListener("load", ({ target }) => target instanceof HTMLScriptElement && lookInside(document), true);
  document.addEventListener("DOMContentLoaded", () => lookInside(document));
  window.addEventListener("load", () => lookInside(document));
}

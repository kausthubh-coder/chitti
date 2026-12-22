(() => {
  const CONTROLS =
    "a,button,input,select,textarea,label,summary,video,audio,[role=button],[role=tab],[contenteditable],[onclick]";
  const PARTS = "section,article,figure,table,ul,ol,.card,.stat";
  const PICKED = "data-chitti-part";
  let status = null;

  const tell = (message) => {
    const sent = { chitti: 1, ...message };
    if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify(sent));
    else if (window.parent !== window) window.parent.postMessage(sent, "*");
  };
  const picking = () => "picking" in document.documentElement.dataset;
  const words = (element) => (element.innerText || "").replace(/\s+/g, " ").trim();

  function partAt(target) {
    const page = document.getElementById("chitti-page");
    if (!(target instanceof Element) || !page.contains(target) || target === page) return null;
    const named = target.closest("[data-part]") || target.closest(PARTS);
    if (named && page.contains(named) && named !== page) return named;
    let part = target;
    while (part.parentElement !== page) part = part.parentElement;
    return part;
  }

  function nameOf(part) {
    const heading = part.querySelector("h1,h2,h3,caption,b,strong");
    const name = part.dataset.part || part.getAttribute("aria-label") || (heading && words(heading)) || words(part);
    return (name || "This part").slice(0, 80);
  }

  function clear() {
    for (const part of document.querySelectorAll(`[${PICKED}]`)) part.removeAttribute(PICKED);
  }

  function pick(part) {
    const again = !part || part.hasAttribute(PICKED);
    const had = document.querySelector(`[${PICKED}]`);
    clear();
    if (again) {
      if (had) tell({ type: "part", part: null });
      return;
    }
    part.setAttribute(PICKED, "");
    tell({ type: "part", part: { name: nameOf(part), text: words(part).slice(0, 600) } });
  }

  window.chittiPage = (state) => {
    if (state.theme) document.documentElement.dataset.theme = state.theme;
    if (typeof state.status === "string" && status) status.textContent = state.status;
    if (typeof state.scroll === "number") window.scrollTo(0, state.scroll);
    if (typeof state.picking === "boolean") document.documentElement.toggleAttribute("data-picking", state.picking);
    if (state.clear) clear();
  };

  window.addEventListener("message", (event) => {
    if (event.source === window.parent && event.data && event.data.chitti === 1) window.chittiPage(event.data);
  });
  window.addEventListener("click", (event) => {
    if (!picking() || event.defaultPrevented || !(event.target instanceof Element)) return;
    if (event.target.closest(CONTROLS) || String(window.getSelection())) return;
    pick(partAt(event.target));
  });
  window.addEventListener("keydown", (event) => {
    if (!picking()) return;
    if (event.key === "Escape") pick(null);
    if (event.key !== "Enter" || !(event.target instanceof Element) || !event.target.matches("[data-part]")) return;
    event.preventDefault();
    pick(event.target);
  });
  window.addEventListener("scrollend", () => tell({ type: "scroll", y: window.scrollY }));
  window.addEventListener("DOMContentLoaded", () => {
    status = document.getElementById("chitti-status");
    for (const part of document.querySelectorAll("[data-part]")) part.tabIndex = 0;
    tell({ type: "ready" });
  });
})();

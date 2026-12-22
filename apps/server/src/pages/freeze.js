(async () => {
  const GONE = new Set("SCRIPT NOSCRIPT TEMPLATE STYLE LINK META BASE IFRAME OBJECT EMBED".split(" "));
  const SVG_GONE = new Set("script title desc metadata foreignObject".split(" "));
  const HIDDEN_WORDS = /^(?:on|data-|aria-)|^(?:title|name|srcset|action|formaction|ping|xlink:href|placeholder)$/i;
  const SVG = "http://www.w3.org/2000/svg";
  await new Promise((done) => setTimeout(done, 400));
  const page = document.getElementById("chitti-page");
  const links = new Set();

  const outside = (element, style) => {
    const { right, bottom, width, height } = element.getBoundingClientRect();
    const clipped = style.overflow !== "visible" && width <= 1 && height <= 1;
    return clipped || (width > 0 && (right <= 0 || bottom + scrollY <= 0));
  };
  const showWhole = (copy, element, style) => {
    if (style.overflowX === "visible" && style.overflowY === "visible") return;
    if (element.scrollHeight <= element.clientHeight + 1 && element.scrollWidth <= element.clientWidth + 1) return;
    for (const [name, value] of [
      ["overflow", "visible"],
      ["height", "auto"],
      ["max-height", "none"],
      ["white-space", "normal"],
      ["-webkit-line-clamp", "unset"],
    ])
      copy.style.setProperty(name, value, "important");
  };

  function attributes(copy, element) {
    for (const { name, value } of element.attributes) {
      if (HIDDEN_WORDS.test(name)) continue;
      if (name === "href" && element.namespaceURI !== SVG) {
        if (!/^(?:https?|mailto|tel):/i.test(value)) continue;
        links.add(value);
      }
      copy.setAttribute(name, name === "alt" ? "" : value);
    }
  }

  function copyOf(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      const style = getComputedStyle(node.parentElement);
      const seen = style.visibility === "visible" && Number.parseFloat(style.fontSize) > 0;
      return document.createTextNode(seen ? node.data : "");
    }
    if (node.nodeType !== Node.ELEMENT_NODE || GONE.has(node.tagName)) return null;
    const svg = node.namespaceURI === SVG;
    if (svg && SVG_GONE.has(node.localName)) return null;
    const style = getComputedStyle(node);
    if (style.display === "none" || style.opacity === "0") return null;
    if (node.matches("input[type=hidden],input[type=password]")) return null;
    if (!svg && (node.closest("details:not([open]) > :not(summary)") || outside(node, style))) return null;
    if (node.tagName === "CANVAS") {
      const picture = document.createElement("img");
      picture.src = node.toDataURL();
      picture.alt = "";
      picture.style.width = style.width;
      return picture;
    }
    const copy = document.createElementNS(node.namespaceURI, node.localName);
    attributes(copy, node);
    if (!svg) showWhole(copy, node, style);
    if (node.tagName === "INPUT") {
      copy.setAttribute("value", node.value);
      copy.toggleAttribute("checked", node.checked);
      copy.setAttribute("disabled", "");
    }
    for (const child of node.tagName === "DETAILS" && !node.open
      ? node.querySelectorAll(":scope > summary")
      : node.childNodes) {
      const kept = copyOf(child);
      if (kept) copy.append(kept);
    }
    return copy;
  }

  const styles = [...page.querySelectorAll("style")]
    .flatMap(({ sheet }) => [...(sheet?.cssRules ?? [])])
    .map((rule) => rule.cssText)
    .join("\n");
  const body = [...page.childNodes].flatMap((node) => copyOf(node) ?? []);
  const holder = document.createElement("div");
  holder.append(...body);
  page.replaceChildren(holder);
  const typed = [...holder.querySelectorAll("input,textarea")].map((field) => field.value);
  return {
    html: `${styles ? `<style>${styles.replace(/<\/style/gi, "<\\/style")}</style>` : ""}${holder.innerHTML}`,
    words: [holder.innerText, ...typed, ...links, styles].join("\n"),
  };
})();

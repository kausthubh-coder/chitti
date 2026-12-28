export function indexDocument() {
  type Entry = { id: number; identity: string; role: string; ref: WeakRef<Element> };
  const ids = { control: new WeakMap<Element, Entry>(), text: new WeakMap<Element, Entry>() };
  const nodes = new Map<number, Entry>();
  let next = 0;

  const tagRoles: Record<string, string> = {
    a: "link",
    article: "article",
    aside: "complementary",
    button: "button",
    dialog: "dialog",
    fieldset: "group",
    footer: "contentinfo",
    form: "form",
    frame: "frame",
    header: "banner",
    iframe: "frame",
    img: "img",
    canvas: "canvas",
    main: "main",
    nav: "navigation",
    option: "option",
    output: "status",
    progress: "progressbar",
    section: "region",
    select: "combobox",
    summary: "button",
    table: "table",
    textarea: "textbox",
    tr: "row",
  };
  const inputRoles: Record<string, string> = {
    button: "button",
    checkbox: "checkbox",
    file: "file",
    image: "button",
    number: "spinbutton",
    radio: "radio",
    range: "slider",
    reset: "button",
    search: "searchbox",
    submit: "button",
  };
  const landmarks = "article,aside,main,nav,section,[role=article],[role=region],[role=dialog]";
  const controls = new Set(
    "button canvas checkbox clickable combobox file link listbox menuitem menuitemcheckbox menuitemradio option radio searchbox slider spinbutton switch tab textbox treeitem gridcell".split(
      " ",
    ),
  );
  const operable =
    "a[href],button,input:not([type=hidden]),select,textarea,summary,iframe,[contenteditable]:not([contenteditable=false]),[onclick],[tabindex]:not([tabindex='-1']),[role=button],[role=link],[role=checkbox],[role=radio],[role=switch],[role=combobox],[role=option],[role=menuitem],[role=tab],[role=textbox]";
  const clean = (text: string) => text.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim();
  const pointer = (el: Element) => getComputedStyle(el).cursor === "pointer";

  function editor(el: Element) {
    return el instanceof HTMLElement && el.isContentEditable && !el.parentElement?.isContentEditable;
  }
  function roleOf(el: Element) {
    const role = el.getAttribute("role")?.trim().split(/\s+/)[0]?.toLowerCase();
    if (role && /^[a-z]+$/.test(role) && !/^(none|presentation|generic|text)$/.test(role)) return role;
    if (el instanceof HTMLInputElement) return inputRoles[el.type] ?? "textbox";
    if (editor(el)) return "textbox";
    if (/^H[1-6]$/.test(el.tagName)) return "heading";
    if (/^(header|footer)$/.test(el.localName) && el.parentElement?.closest(landmarks)) return "";
    if (el.localName !== "a" || el.hasAttribute("href")) {
      const known = tagRoles[el.localName];
      if (known) return known;
    }
    if (el.hasAttribute("onclick") || el.matches("[draggable=true]")) return "clickable";
    if (el instanceof HTMLElement && el.hasAttribute("tabindex") && el.tabIndex >= 0) return "clickable";
    return el.localName !== "label" &&
      !el.closest("label") &&
      pointer(el) &&
      !(el.parentElement && pointer(el.parentElement))
      ? "clickable"
      : "";
  }

  const secretWords =
    /\b(otp|cvc2?|cvv2?|csc|pass ?(word|code|wd|phrase)|one time (pass)?code|(verification|security|authentication|2fa|mfa|login) code|card ?(number|num|no)|cc ?(num|number|csc|cvc|exp)|ssn|social security)\b/;
  function secret(el: Element) {
    if (!el.matches("input,textarea,[contenteditable]")) return false;
    if (el instanceof HTMLInputElement && el.type === "password") return true;
    const auto = el.getAttribute("autocomplete") ?? "";
    if (/one-time-code|cc-(number|csc|exp)|(current|new)-password/.test(auto)) return true;
    const labels = "labels" in el ? Array.from((el as HTMLInputElement).labels ?? []) : [];
    return secretWords.test(
      ["id", "name", "placeholder", "aria-label"]
        .map((key) => el.getAttribute(key) ?? "")
        .concat(labels.map((label) => label.textContent ?? ""))
        .join(" ; ")
        .replace(/([a-z])([A-Z])/g, "$1 $2")
        .replace(/[^\p{L}\p{N};]+/gu, " ")
        .toLowerCase(),
    );
  }

  function labelText(node: Node): string {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? "";
    if (node instanceof Element && node.matches("input,select,textarea,button,script,style,[aria-hidden=true]"))
      return "";
    return Array.from(node.childNodes, labelText).join(" ");
  }
  function inner(el: Element) {
    return el instanceof HTMLElement ? el.innerText : (el.textContent ?? "");
  }
  function nameOf(el: Element, role: string) {
    const root = el.getRootNode() as Document | ShadowRoot;
    const by = el
      .getAttribute("aria-labelledby")
      ?.split(/\s+/)
      .map((id) => root.getElementById?.(id)?.textContent)
      .join(" ");
    const named = clean(by || el.getAttribute("aria-label") || "");
    if (named) return named.slice(0, 300);
    if (/^(textbox|searchbox|combobox|spinbutton|slider|checkbox|radio|switch|file)$/.test(role)) {
      const labels = "labels" in el ? Array.from((el as HTMLInputElement).labels ?? [], labelText).join(" ") : "";
      const own = el.matches("input,select,textarea") || editor(el) ? "" : inner(el);
      return clean(
        clean(labels) ||
          el.getAttribute("placeholder") ||
          el.getAttribute("title") ||
          own ||
          el.getAttribute("name") ||
          "",
      ).slice(0, 300);
    }
    if (role === "group") return clean(el.querySelector("legend")?.textContent ?? "").slice(0, 160);
    if (role === "table") return clean(el.querySelector("caption")?.textContent ?? "").slice(0, 160);
    if (/^(alert)?dialog$/.test(role))
      return clean(el.querySelector("h1,h2,h3,[role=heading]")?.textContent ?? "").slice(0, 160);
    if (role === "row") return clean(el.textContent ?? "").slice(0, 300);
    if (role === "frame") return clean(el.getAttribute("title") || el.getAttribute("name") || "");
    if (role === "img") return clean(el.getAttribute("alt") || el.getAttribute("title") || "");
    if (controls.has(role) || role === "heading") {
      if (role === "clickable" && el.querySelector(operable)) return "";
      const own = el instanceof HTMLInputElement ? el.value || el.alt : inner(el);
      return clean(
        clean(own) ||
          el.getAttribute("title") ||
          el.querySelector("img[alt]:not([alt=''])")?.getAttribute("alt") ||
          el.querySelector("[aria-label]")?.getAttribute("aria-label") ||
          el.querySelector("svg title")?.textContent ||
          "",
      ).slice(0, 300);
    }
    return "";
  }

  function identityOf(el: Element, role: string) {
    return role === "text"
      ? (el.textContent ?? "")
      : JSON.stringify([roleOf(el), nameOf(el, role), el.getAttribute("href"), el.getAttribute("type")]);
  }
  function identify(el: Element, role = roleOf(el)) {
    const kind = role === "text" ? ids.text : ids.control;
    const identity = identityOf(el, role);
    const known = kind.get(el);
    if (known?.identity === identity && known.role === role) return known.id;
    if (known) nodes.delete(known.id);
    const entry = { id: ++next, identity, role, ref: new WeakRef(el) };
    kind.set(el, entry);
    nodes.set(entry.id, entry);
    return entry.id;
  }
  function get(id: number) {
    const entry = nodes.get(id);
    const el = entry?.ref.deref();
    return entry && el?.isConnected && el.ownerDocument === document && identityOf(el, entry.role) === entry.identity
      ? el
      : null;
  }

  function statesOf(el: Element, role: string) {
    const states: string[] = [];
    if (el.matches(":focus")) states.push("focused");
    if (el.matches(":disabled,[aria-disabled=true]")) states.push("disabled");
    if (el.matches("input:indeterminate,[aria-checked=mixed]") && role === "checkbox") states.push("mixed");
    else if (el.matches("input:checked,[aria-checked=true]")) states.push("checked");
    if (el.matches("option:checked,[aria-selected=true]")) states.push("selected");
    if (el.matches("[aria-pressed=true]")) states.push("pressed");
    if (el.matches("[draggable=true]")) states.push("draggable");
    if (el.matches("[aria-current]:not([aria-current=false])")) states.push("current");
    if (el.matches("[aria-expanded=true]")) states.push("expanded");
    else if (el.matches("[aria-expanded=false]")) states.push("collapsed");
    if (role === "row" && (el.hasAttribute("onclick") || pointer(el))) states.push("clickable");
    if (el.matches("[readonly],[aria-readonly=true]")) states.push("readonly");
    if (role === "heading")
      states.push("l" + (Number(el.getAttribute("aria-level")) || Number(el.localName.slice(1)) || 2));
    if (el instanceof HTMLInputElement && /^(password|date|time|month|week|datetime-local)$/.test(el.type))
      states.push(el.type);
    if (el.matches("[aria-invalid=true]")) states.push("invalid");
    else if (el.matches("input:user-invalid,select:user-invalid,textarea:user-invalid"))
      states.push("invalid " + JSON.stringify((el as HTMLInputElement).validationMessage));
    return states;
  }
  function shownValue(el: Element, role: string) {
    if (secret(el)) return "";
    let value = "";
    if (el instanceof HTMLSelectElement) value = Array.from(el.selectedOptions, (option) => option.label).join(", ");
    else if (el instanceof HTMLInputElement) {
      if (el.type === "file") value = Array.from(el.files ?? [], (file) => file.name).join(", ");
      else if (!/^(button|submit|reset|image|checkbox|radio)$/.test(el.type)) value = el.value;
    } else if (el instanceof HTMLTextAreaElement) value = el.value;
    else if (editor(el)) value = inner(el);
    else if (/^(slider|progressbar|spinbutton)$/.test(role))
      value = el.getAttribute("aria-valuetext") || el.getAttribute("aria-valuenow") || "";
    return clean(value).slice(0, 121);
  }

  function hidden(el: Element) {
    return el.matches(
      "script,style,noscript,template,head,[hidden]:not([hidden=until-found]),[aria-hidden=true],[inert],input[type=hidden]",
    );
  }
  function childrenOf(el: Element) {
    if (el instanceof HTMLSlotElement && el.assignedNodes().length) return el.assignedNodes();
    if (el instanceof HTMLDetailsElement && !el.open)
      return Array.from(el.childNodes).filter((child) => child instanceof Element && child.localName === "summary");
    return Array.from((el.shadowRoot ?? el).childNodes);
  }

  function scan() {
    for (const [id, entry] of nodes) if (!entry.ref.deref()?.isConnected) nodes.delete(id);
    const rows: {
      id: number;
      role: string;
      name: string;
      depth: number;
      states: string[];
      value?: string;
      options?: { shown: string; count: number } | undefined;
      operable: boolean;
      joined: boolean;
    }[] = [];
    let visited = 0;
    let limited = false;
    let joined = false;
    let text = "";
    let owner: Element | undefined;
    function beside() {
      const was = joined;
      joined = true;
      return was;
    }
    function flush(depth: number) {
      const name = clean(text);
      if (name && owner && /[\p{L}\p{N}\p{S}]/u.test(name))
        rows.push({
          id: identify(owner, "text"),
          role: "text",
          name: name.slice(0, 8000),
          depth,
          states: [],
          operable: false,
          joined: beside(),
        });
      text = "";
      owner = undefined;
    }
    function push(el: Element, role: string, name: string, depth: number) {
      const states = statesOf(el, role);
      if (secret(el) && ("value" in el ? (el as HTMLInputElement).value : el.textContent)) states.push("filled");
      const labels =
        el instanceof HTMLSelectElement ? Array.from(el.options, (option) => clean(option.label)) : undefined;
      rows.push({
        id: identify(el, role),
        role,
        name,
        depth,
        states,
        value: shownValue(el, role),
        options: labels && {
          shown: labels.slice(0, 30).join(" | ").slice(0, 401),
          count: labels.length,
        },
        operable: controls.has(role) || role === "frame",
        joined: beside(),
      });
    }
    function cells(row: Element) {
      return Array.from(row.children).filter((cell) =>
        cell.matches("td,th,[role=cell],[role=gridcell],[role=columnheader],[role=rowheader]"),
      );
    }
    function visit(el: Element, depth: number, inline: boolean): void {
      if (++visited > 40000 || rows.length >= 8000 || depth > 60) {
        limited = true;
        return;
      }
      const style = getComputedStyle(el);
      if (hidden(el) || style.display === "none") {
        if (
          el instanceof HTMLInputElement &&
          /^(file|checkbox|radio)$/.test(el.type) &&
          (el.type === "file" || Array.from(el.labels ?? []).some((l) => l.checkVisibility()))
        ) {
          flush(depth);
          push(el, roleOf(el), nameOf(el, roleOf(el)), depth);
        }
        return;
      }
      if (style.visibility !== "visible") {
        for (const child of childrenOf(el)) if (child instanceof Element) visit(child, depth, inline);
        return;
      }
      const parent = el.parentElement && getComputedStyle(el.parentElement);
      const block =
        !/^(inline|contents|none)/.test(style.display) &&
        !(parent && /flex/.test(parent.display) && parent.flexDirection.startsWith("row"));
      let role = roleOf(el);
      if (
        (!role || role === "region") &&
        el.scrollHeight > el.clientHeight + 8 &&
        el.clientHeight > 40 &&
        /auto|scroll/.test(style.overflowY) &&
        el !== document.body &&
        el !== document.documentElement
      )
        role = "scrollable";
      if (role === "img" && !nameOf(el, role)) return;
      if (role === "canvas" && (el.clientWidth < 32 || el.clientHeight < 32)) return;
      if (role) {
        flush(depth);
        if (block) joined = false;
        if (role === "row") {
          const all = cells(el);
          if (all.length) {
            const own = (cell: Element) => cell.matches(operable) || (pointer(cell) && !pointer(el));
            const busy = all.filter((cell) => cell.querySelector(operable) || own(cell));
            const name = all
              .filter((cell) => !busy.includes(cell))
              .map((cell) => clean(inner(cell)))
              .join(" | ")
              .slice(0, 600);
            push(el, role, /[^\s|]/.test(name) ? name : "", depth);
            for (const cell of busy) {
              if (own(cell) && !cell.querySelector(operable))
                push(cell, "gridcell", nameOf(cell, "gridcell"), depth + 1);
              else visit(cell, depth + 1, true);
              flush(depth + 1);
            }
            joined = false;
            return;
          }
        }
        const name = nameOf(el, role);
        push(el, role, name, depth);
        const leaf =
          editor(el) ||
          el.matches("input,textarea,select,option,iframe") ||
          ((controls.has(role) || role === "heading") && !el.querySelector(operable));
        if (leaf) {
          if (block) joined = false;
          return;
        }
        const spoken = controls.has(role) && !!name;
        for (const child of childrenOf(el)) {
          if (child instanceof Element) visit(child, depth + 1, false);
          else if (!spoken && child.nodeType === Node.TEXT_NODE) add(child, el);
        }
        flush(depth + 1);
        if (spoken)
          for (let i = rows.length - 1; i >= 0 && rows[i]!.depth > depth; i--)
            if (rows[i]!.role === "text") rows.splice(i, 1);
        if (block) joined = false;
        return;
      }
      if (block && !inline) {
        flush(depth);
        joined = false;
      }
      const control = el instanceof HTMLLabelElement ? el.control : null;
      const said =
        control instanceof HTMLInputElement && /^(file|checkbox|radio)$/.test(control.type)
          ? true
          : !!control?.checkVisibility();
      for (const child of childrenOf(el)) {
        if (said && !(child instanceof Element && (child.matches(operable) || child.querySelector(operable)))) continue;
        if (child.nodeType === Node.TEXT_NODE) add(child, el);
        else if (child instanceof HTMLBRElement) text += " ";
        else if (child instanceof Element) visit(child, depth, inline);
      }
      if (block && !inline) {
        flush(depth);
        joined = false;
      }
    }
    function add(node: Node, el: Element) {
      if (!node.textContent?.trim()) {
        text += " ";
        return;
      }
      owner ??= el;
      text += node.textContent;
    }
    if (document.body) visit(document.body, 0, false);
    flush(0);
    return { rows, limited };
  }

  function markdown() {
    const mains = Array.from(document.querySelectorAll("main,[role=main]")).filter(
      (el) => clean(inner(el)).length > 200 || !document.querySelector("article"),
    );
    const roots: Element[] = mains.length
      ? mains.filter((el) => !mains.some((other) => other !== el && other.contains(el)))
      : document.body
        ? [document.body]
        : [];
    const skipLandmarks = !mains.length;
    let out = "";
    let visited = 0;
    const oneLine = (value: string) => value.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ");
    const block = (gap = "\n\n") => {
      out = out.replace(/[ \t]+$/, "");
      if (out && !out.endsWith("\n")) out += gap;
      else if (gap === "\n\n" && out && !out.endsWith("\n\n")) out += "\n";
    };
    function walk(node: Node, list: number): void {
      if (++visited > 60000 || out.length > 400000) return;
      if (node.nodeType === Node.TEXT_NODE) {
        const value = oneLine(node.textContent ?? "");
        out += /(\s|^)$/.test(out) ? value.trimStart() : value;
        return;
      }
      if (!(node instanceof Element) || hidden(node)) return;
      if (node.matches("button,input,select,textarea,svg,[role=button],[role=navigation]")) return;
      if (skipLandmarks && node.matches("nav,header,footer,aside") && !node.closest("article")) return;
      const style = getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden") return;
      const tag = node.localName;
      const inside = (depth = list) => {
        for (const child of childrenOf(node)) walk(child, depth);
      };
      if (/^h[1-6]$/.test(tag)) {
        const heading = clean(inner(node));
        if (!heading) return;
        block();
        out += "#".repeat(Number(tag[1])) + " " + heading;
        block();
      } else if (tag === "br") out += "\n";
      else if (tag === "pre") {
        block();
        out += "```\n" + inner(node).trimEnd() + "\n```";
        block();
      } else if (tag === "a" && node instanceof HTMLAnchorElement) {
        const start = out.length;
        inside();
        const label = out.slice(start);
        const said = clean(label);
        if (said && !label.includes("\n") && /^https?:$/.test(node.protocol) && !node.hash)
          out =
            out.slice(0, start) +
            (/^\s/.test(label) ? " " : "") +
            "[" +
            said +
            "](" +
            node.href +
            ")" +
            (/\s$/.test(label) ? " " : "");
      } else if (tag === "img") {
        const alt = clean(node.getAttribute("alt") ?? "");
        if (alt && alt.length < 1000) out += "[image: " + alt + "]";
      } else if (tag === "table") {
        block();
        for (const row of node.querySelectorAll("tr")) {
          if (row.closest("table") !== node || hidden(row)) continue;
          const values = Array.from(row.children, (cell) => clean(inner(cell)));
          if (values.some(Boolean)) out += "| " + values.join(" | ") + " |\n";
        }
        block();
      } else if (tag === "li") {
        block("\n");
        out += "  ".repeat(Math.max(0, list - 1)) + "- ";
        inside();
        block("\n");
      } else if (tag === "ul" || tag === "ol") {
        block(list ? "\n" : "\n\n");
        inside(list + 1);
        block(list ? "\n" : "\n\n");
      } else if (/^(inline|contents)/.test(style.display)) inside();
      else {
        block(list ? "\n" : "\n\n");
        inside();
        block(list ? "\n" : "\n\n");
      }
    }
    for (const root of roots) {
      walk(root, 0);
      block();
    }
    return out.trim();
  }

  return { scan, get, identify, markdown };
}

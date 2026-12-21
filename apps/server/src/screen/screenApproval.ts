import { APPS, type ApprovalCard, type ScreenApproval } from "@chitti/core/protocol";
import { z } from "zod";
import type { ProfileSkills } from "../cards/cards.ts";
import { actionDigest, approvalOrigin, CHANGED, claimApproval, EXPIRED } from "../cards/execution.ts";
import type { EventLog } from "../events/eventLog.ts";
import type { Leases } from "../leases/leases.ts";
import type { ChittiChrome } from "../logins/chittiChrome.ts";
import { defineTool } from "../tools/gateway.ts";
import type { BrowserAttachments } from "./browserAttachments.ts";
import { checkFile, type FileAction } from "./fileControl.ts";
import { pressNativeControl } from "./nativeApproval.ts";
import { uploadFields } from "./uploadFields.ts";

const USED = "This approval was already used. Ask again for another action.";
const BROWSER_CLOSED =
  "The reviewed browser closed before dispatch. No action was sent. Check the page before requesting a new approval.";
const CONTROL = "The approved control is missing or ambiguous. Check the screen before trying again.";
const UNKNOWN =
  "The click may have happened. Check the receipt or resulting record. Never repeat this action without confirming the outcome.";

async function inspectControl(
  origin: string,
  control: string,
  documentId: string,
  approval: { review?: string; expiresAt: number } | null,
  shown: string[],
  file: FileAction | null,
  plan: ProfileSkills | null,
  menu: string | null,
  trusted: boolean,
  when: string | null,
  verifyFile: typeof checkFile,
  discover: typeof uploadFields,
) {
  const choosing = file?.step === "select";
  const expiresAt = approval?.expiresAt ?? Infinity;
  if (location.origin !== origin) return "changed";
  if (document.visibilityState !== "visible") return "hidden";
  if (Date.now() >= expiresAt) return "expired";
  if (document.querySelector("input[type=password], input[autocomplete~=one-time-code i]")) return "secret";
  const modal = document.activeElement?.closest("dialog:modal");
  if (!modal && document.querySelector("dialog:modal")) return "unfocused";
  const normalize = (value: string) => value.trim().replace(/\s+/g, " ");
  const renderedText = (element: Element) =>
    element instanceof HTMLElement ? element.innerText : (element.textContent ?? "");
  const accessibleLabel = (el: HTMLElement) =>
    normalize((el.ariaLabelledByElements ?? []).map(renderedText).join(" ")) ||
    normalize(el.getAttribute("aria-label") ?? "");
  const choiceLabel = (field: HTMLInputElement) => {
    const widget = field.closest<HTMLElement>("[role=checkbox],[role=radio],[role=switch]");
    return (
      (field.labels?.[0] && normalize(renderedText(field.labels[0]))) ||
      accessibleLabel(field) ||
      (widget ? accessibleLabel(widget) || normalize(renderedText(widget)) : "")
    );
  };
  const controlLabel = (el: HTMLElement) =>
    accessibleLabel(el) || normalize(el instanceof HTMLInputElement ? el.value : renderedText(el));
  const fileFields = () => [...document.querySelectorAll<HTMLInputElement>("input[type=file]")];
  const usable = (node: HTMLElement) =>
    (!modal || node.closest("dialog:modal") === modal) &&
    !node.closest("a[href], [inert], [aria-hidden=true], [hidden]") &&
    !node.matches(":disabled, [aria-disabled=true]") &&
    node.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
    getComputedStyle(node).pointerEvents !== "none";
  let opener: HTMLElement | undefined;
  const finalAction =
    /^(send|submit|post|publish|apply|pay|buy|order|confirm|schedule|save|delete|purchase|place order|checkout)\b/i;
  if (menu) {
    if (!choosing) return "menu";
    const openers = [...document.querySelectorAll<HTMLElement>('button,[role="button"]')].filter(
      (node) =>
        usable(node) &&
        !node.parentElement?.closest("button") &&
        !node.hasAttribute("formaction") &&
        !node.hasAttribute("formtarget") &&
        !(node instanceof HTMLButtonElement && node.type !== "button" && (node.form || node.type === "reset")) &&
        ((node.getAttribute("aria-haspopup") ?? "false") !== "false" || node.hasAttribute("aria-expanded")) &&
        controlLabel(node) === menu &&
        !finalAction.test(menu),
    );
    if (openers.length > 1) return "menu-ambiguous";
    opener = openers[0];
    if (!opener) return "menu";
    const itemShowing = () =>
      [
        ...document.querySelectorAll<HTMLElement>('button,[role="button"],[role^="menuitem"],label,input[type=file]'),
      ].some((node) => usable(node) && controlLabel(node) === control);
    if (!itemShowing()) {
      opener.click();
      for (let wait = 0; wait < 20 && !itemShowing(); wait++) await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  const uploads = choosing ? discover() : null;
  const candidates = uploads?.matching(control) ?? [];
  const target = candidates[0];
  const picker = choosing && !target;
  const refusal = (reason: "control" | "ambiguous") =>
    !approval && uploads?.options.length ? { refusal: reason, options: uploads.options } : reason;
  if (
    picker &&
    !/^(?:(?:upload|browse|choose file|attach)|(?:upload|choose|select|attach|browse|add) (?:(?:an?|single|new|your|from|from your|profile|cover|background|local) )?(?:photos?|images?|files?|videos?|media|documents?|picture|computer|device|résumé|resume|attachment|pdf|cv|banner)|photos?|images?|videos?|media)(?:…|\.\.\.)?$/i.test(
      control,
    )
  )
    return refusal("control");
  const controls = () => [
    ...document.querySelectorAll<HTMLElement>(
      picker
        ? 'button,[role="button"],[role="menuitem"]'
        : choosing
          ? "input[type=file]"
          : "button, input[type=submit], input[type=button], a[href], [role=button]",
    ),
  ];
  const matchingControls = () =>
    controls().filter((el) => {
      if (modal && el.closest("dialog:modal") !== modal) return false;
      if (choosing && !picker && el instanceof HTMLInputElement) return candidates.some((field) => field.input === el);
      if (
        picker &&
        (el.closest("a[href], [inert], [aria-hidden=true], input") ||
          el.parentElement?.closest("button") ||
          el.hasAttribute("formaction") ||
          el.hasAttribute("formtarget") ||
          (el instanceof HTMLButtonElement && el.type !== "button" && (el.form || el.type === "reset")))
      )
        return false;
      if (el.matches(":disabled, [aria-disabled=true]") || el.closest("[hidden], [inert]")) return false;
      if (
        !el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) ||
        getComputedStyle(el).pointerEvents === "none"
      )
        return false;
      return controlLabel(el) === control;
    });
  const matches = matchingControls();
  const el = matches[0];
  if (matches.length > 1) return refusal("ambiguous");
  if (
    !el &&
    !choosing &&
    controls().some(
      (node) =>
        (!modal || node.closest("dialog:modal") === modal) &&
        node.matches(":disabled, [aria-disabled=true]") &&
        node.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
        controlLabel(node) === control,
    )
  )
    return "disabled";
  if (!el || el.closest("[aria-hidden=true]")) return opener ? "menu-item" : refusal("control");
  if (el.closest("[aria-disabled=true]")) return "disabled";
  const controlled = opener && document.getElementById(opener.getAttribute("aria-controls") ?? "");
  const menuRoot = opener
    ? (el.closest('[role="menu"],[role="listbox"]') ?? (controlled?.contains(el) ? controlled : null))
    : null;
  if (
    opener &&
    (!menuRoot ||
      menuRoot.contains(opener) ||
      menuRoot.querySelector("input:not([type=file]),textarea,select,[contenteditable]"))
  )
    return "menu-item";
  const anchor = opener ?? el;
  const ownForm = el instanceof HTMLButtonElement || el instanceof HTMLInputElement ? el.form : null;
  if (opener && ownForm && ownForm !== opener.closest("form")) return "destination";
  const form = opener
    ? opener.closest("form")
    : el instanceof HTMLButtonElement || el instanceof HTMLInputElement
      ? el.form
      : picker
        ? el.closest("form")
        : null;
  const destination =
    el.getAttribute("formaction") ?? form?.getAttribute("action") ?? (el instanceof HTMLAnchorElement ? el.href : null);
  if (destination && URL.parse(destination, document.baseURI)?.origin !== origin) return "destination";

  const customModal = '[role="dialog"][aria-modal="true"],[role="alertdialog"][aria-modal="true"]';
  const dialog = modal ?? anchor.closest(customModal);
  const pickerScope = dialog ?? form ?? document.body;
  const pickerInputs = () => fileFields().filter((input) => input.form === form && pickerScope.contains(input));
  const detachedPickerInputs = () =>
    fileFields().filter(
      (input) =>
        !input.form &&
        input.parentElement === document.body &&
        !pickerScope.contains(input) &&
        !input.checkVisibility(),
    );
  if (picker && el.closest("form") && form !== el.closest("form")) return "destination";
  if (picker && pickerInputs().length > 1) return refusal("ambiguous");
  const linked = picker ? pickerInputs()[0] : undefined;
  const dynamic = picker && !linked;
  const spent = (globalThis as typeof globalThis & { spent?: WeakMap<HTMLInputElement, File> }).spent;
  if (
    dynamic &&
    (file.transfer !== "immediate" || fileFields().some((f) => f.files?.[0] && spent?.get(f) !== f.files[0]))
  )
    return "attachment";
  const attachment = dynamic
    ? null
    : verifyFile(file, linked ?? el, form, dialog, origin, renderedText, control, picker, target?.section, trusted);
  if (typeof attachment === "string") return attachment;
  const reachable = () => {
    if (choosing && !picker) return true;
    const rect = el.getBoundingClientRect();
    const x = (Math.max(0, rect.left) + Math.min(innerWidth, rect.right)) / 2;
    const y = (Math.max(0, rect.top) + Math.min(innerHeight, rect.bottom)) / 2;
    return rect.width > 0 && rect.height > 0 && el.contains(document.elementFromPoint(x, y));
  };
  const activeDialog = () =>
    (dialog?.contains(document.activeElement) || menuRoot?.contains(document.activeElement)) &&
    anchor.closest(modal ? "dialog:modal" : customModal) === dialog;
  if (dialog && !activeDialog()) return "unfocused";
  if (dialog && !reachable()) return modal ? "control" : "dialog-covered";
  if (!modal && [...document.querySelectorAll(customModal)].some((node) => node !== dialog && node.checkVisibility()))
    return "control";
  const siteWidget = (node: Element) => {
    if (!(node instanceof HTMLIFrameElement)) return false;
    const { width, height } = node.getBoundingClientRect();
    if (node.title === "LinkedIn Embedded Content" && node.closest(".IN-widget") && width <= 320 && height <= 48)
      return true;
    const source = URL.parse(node.src);
    return (
      source?.protocol === "https:" &&
      (source.hostname === "www.google.com" || source.hostname === "www.recaptcha.net") &&
      /^\/recaptcha\/(api2|enterprise)\/anchor$/.test(source.pathname) &&
      source.searchParams.get("size") === "invisible"
    );
  };
  const unreadable = [...document.querySelectorAll("iframe,canvas")].find((node) => {
    const { width, height, top, bottom, left, right } = node.getBoundingClientRect();
    if (siteWidget(node) || (trusted && form && !form.contains(node)) || attachment?.preview(node)) return false;
    if (target?.section && !target.section.contains(node)) {
      const rect = target.section.getBoundingClientRect();
      if (bottom <= rect.top || top >= rect.bottom || right <= rect.left || left >= rect.right) return false;
    }
    if (modal && (!form || modal.contains(form)) && node instanceof HTMLIFrameElement && !modal.contains(node)) {
      if (top >= innerHeight || bottom <= 0 || left >= innerWidth || right <= 0) return false;
      const x = (Math.max(0, left) + Math.min(innerWidth, right)) / 2;
      const y = (Math.max(0, top) + Math.min(innerHeight, bottom)) / 2;
      if (modal.contains(document.elementFromPoint(x, y))) return false;
    }
    return width > 0 && height > 0 && node.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  });
  if (unreadable) return unreadable.tagName === "IFRAME" ? "frame" : "canvas";
  const fields = () => [
    ...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("input,textarea,select"),
  ];
  const editors = () =>
    [...document.querySelectorAll<HTMLElement>("[contenteditable]")].filter(
      (node) => node.isContentEditable && !node.parentElement?.isContentEditable,
    );
  const scope = dialog ?? form ?? document.body;
  const visible = (node: Element) =>
    node.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && node.getClientRects().length > 0;
  const relevant = (node: Element) => scope.contains(node) || (form && "form" in node && node.form === form);
  const choiceGroup = (node: Element) =>
    node instanceof HTMLInputElement && node.name && (node.type === "checkbox" || node.type === "radio")
      ? [...document.querySelectorAll<HTMLInputElement>("input")].filter(
          (other) => other.name === node.name && other.type === node.type && other.form === node.form,
        )
      : null;
  const chosenOptions = (node: Element) =>
    [
      ...(node
        .closest('[class*="value-container"]')
        ?.querySelectorAll('[class*="__single-value"],[class*="__multi-value__label"]') ?? []),
    ]
      .map((chosen) => normalize(renderedText(chosen)))
      .filter(Boolean);
  const filled = (node: Element) => {
    const group = choiceGroup(node);
    if (group) return group.some((choice) => choice.checked);
    if (node instanceof HTMLSelectElement) return [...node.selectedOptions].some((option) => option.value);
    if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement)
      return Boolean(node.value.trim()) || (node.getAttribute("role") === "combobox" && chosenOptions(node).length > 0);
    return Boolean(node.querySelector("input:checked,[aria-checked=true]"));
  };
  const required = (node: Element) =>
    ((node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement || node instanceof HTMLSelectElement) &&
      node.required) ||
    node.getAttribute("aria-required") === "true" ||
    node.parentElement?.closest("fieldset,[role=group],[role=radiogroup]")?.getAttribute("aria-required") === "true";
  const errorMessages = (node: Element) => {
    const errorLike = '[role=alert],[aria-live],[class*="error" i]';
    const referenced = (attribute: string) =>
      (node.getAttribute(attribute) ?? "")
        .split(/\s+/)
        .filter(Boolean)
        .map((id) => document.getElementById(id));
    const linked = [
      ...referenced("aria-errormessage"),
      ...referenced("aria-describedby").filter((message) => message?.matches(errorLike)),
    ].filter((message): message is HTMLElement => !!message);
    let nearby: Element[] = [];
    if (!linked.length) {
      const group = choiceGroup(node);
      let wrapper: Element | null = null;
      for (let up = node.parentElement, depth = 0; up && up !== scope && depth < 4; up = up.parentElement, depth++) {
        const others = [...up.querySelectorAll("input,textarea,select")].filter(
          (other) =>
            other !== node &&
            !group?.includes(other as HTMLInputElement) &&
            !(other instanceof HTMLInputElement && other.type === "hidden") &&
            other.getAttribute("aria-hidden") !== "true",
        );
        if (others.length) break;
        wrapper = up;
      }
      nearby = [...(wrapper?.querySelectorAll('[role=alert],[class*="error" i]') ?? [])].filter(
        (message) => !message.matches("label,legend") && !message.contains(node),
      );
    }
    return [...linked, ...nearby]
      .filter(visible)
      .map((message) => normalize(renderedText(message)))
      .filter(Boolean);
  };
  const onlyRequired = (message: string) =>
    (/\brequired\b/i.test(message) || /^(?:please )?(?:select|choose|pick) (?:a|an|one|your)\b/i.test(message)) &&
    !/\b(?:valid|invalid|format|must|match|least|most|long|short|characters?|allowed|only)\b/i.test(message);
  const staleRequired = (node: Element) => {
    if (
      node.matches(":invalid") &&
      !(choiceGroup(node) && (node as HTMLInputElement).validity.valueMissing && filled(node))
    )
      return false;
    if (node.getAttribute("aria-invalid") !== "true") return true;
    const messages = errorMessages(node);
    return required(node) && filled(node) && messages.length > 0 && messages.every(onlyRequired);
  };
  const invalid = () =>
    Boolean(dialog || form) &&
    [...document.querySelectorAll('[aria-invalid="true"],input:invalid,textarea:invalid,select:invalid')].some(
      (node) => relevant(node) && visible(node) && !staleRequired(node),
    );
  const picking = () =>
    [
      ...document.querySelectorAll('[role="combobox"][aria-expanded="true"],[aria-autocomplete][aria-expanded="true"]'),
    ].some((node) => relevant(node) && visible(node));
  if (!reachable()) return "covered";
  if (picking()) return "picking";
  if (!choosing && invalid()) return "invalid";
  let skill: string | undefined;
  if (plan) {
    const base = new URL(plan.profile).pathname.replace(/\/$/, "");
    if (location.pathname !== base && !location.pathname.startsWith(`${base}/`)) return "not-skill";
    const { skills } = plan;
    if (
      !dialog ||
      file ||
      control !== "Save" ||
      ![...dialog.querySelectorAll("h1,h2,h3,[role=heading]")].some(
        (heading) => visible(heading) && /^add (?:a )?skill$/i.test(normalize(renderedText(heading))),
      )
    )
      return "not-skill";
    if (editors().some(relevant) || dialog.querySelector("[aria-checked=true],[aria-pressed=true]"))
      return "skill-options";
    for (const field of fields().filter(relevant)) {
      if (!(field instanceof HTMLInputElement)) return "skill-options";
      if (field.type === "checkbox" || field.type === "radio") {
        if (field.checked) return "skill-options";
        continue;
      }
      if (["submit", "button", "reset"].includes(field.type)) continue;
      if (field.type === "hidden" && !field.value) continue;
      if (
        skill ||
        !visible(field) ||
        field.disabled ||
        !["text", "search"].includes(field.type) ||
        !skills.includes(field.value) ||
        !/\bskill\b/i.test(choiceLabel(field) || field.placeholder || field.name)
      )
        return "skill-options";
      skill = field.value;
    }
    if (!skill) return "skill-options";
  }
  let post: { text: string; links: string[] } | undefined;
  if (when !== null) {
    const composers = editors().filter((editor) => dialog?.contains(editor) && visible(editor));
    const composer = composers[0];
    if (!dialog || control !== "Schedule" || file?.step !== "submit" || composers.length !== 1 || !composer)
      return "not-post";
    const outside: string[] = [];
    const walker = document.createTreeWalker(dialog, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const parent = walker.currentNode.parentElement;
      if (parent && !composer.contains(parent) && visible(parent)) outside.push(walker.currentNode.textContent ?? "");
    }
    if (!normalize(outside.join(" ")).includes(normalize(when))) return "post-when";
    post = {
      text: renderedText(composer).trim(),
      links: [...composer.querySelectorAll<HTMLAnchorElement>("a[href]")].map((link) => link.href),
    };
    if (!post.text) return "not-post";
    shown = [...shown, post.text, ...post.links];
  }
  const contactEmails: string[] = [];
  if (!approval && !choosing) {
    const values = shown.map(normalize);
    const covered = (value: string) =>
      !normalize(value) || values.some((line) => line === normalize(value) || line.endsWith(`: ${normalize(value)}`));
    for (const editor of editors()) {
      if (modal && !modal.contains(editor) && !form?.contains(editor)) continue;
      if (!editor.getClientRects().length && getComputedStyle(editor).display !== "contents") continue;
      const text = renderedText(editor);
      if (
        editor.querySelector("img,video,audio,object,embed,svg") ||
        text.replace(/\s/g, "") !== editor.textContent.replace(/\s/g, "")
      )
        return "embed";
      if (!covered(text)) return "unshown-rich";
      for (const link of editor.querySelectorAll<HTMLAnchorElement>("a[href]")) {
        if (!["http:", "https:"].includes(link.protocol)) return "embed";
        if (!covered(link.href)) return "unshown-rich";
      }
    }
    let fieldNumber = 0;
    for (const field of fields()) {
      if (!field.getClientRects().length || field.disabled) continue;
      const inScope = (!form && !modal) || (form && field.form === form) || dialog?.contains(field);
      if (!inScope) continue;
      if (field instanceof HTMLInputElement && ["button", "reset", "submit", "image", "file"].includes(field.type))
        continue;
      fieldNumber++;
      if (field.getAttribute("aria-invalid") === "true" && chosenOptions(field).some((option) => !covered(option)))
        return "unshown";
      if (field instanceof HTMLInputElement) {
        if (
          !file &&
          control === "Save" &&
          origin.startsWith("https://") &&
          (dialog?.contains(field) || (form && field.form === form)) &&
          visible(field) &&
          !field.closest("[inert],[aria-hidden=true]") &&
          (field.type === "email" ||
            (field.type === "text" &&
              (field.autocomplete === "email" ||
                field.name.toLowerCase() === "email" ||
                /\be-?mail\b/i.test(choiceLabel(field))))) &&
          field.value.length <= 254 &&
          /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(field.value)
        ) {
          if (contactEmails.length >= 4) return "unshown";
          contactEmails.push(field.value);
          continue;
        }
        if (field.type === "radio" || field.type === "checkbox") {
          if (!field.checked) continue;
          const label = choiceLabel(field);
          if (!label || !covered(label)) return `unshown-choice-${fieldNumber}`;
          continue;
        }
      }
      if (field instanceof HTMLSelectElement) {
        if ([...field.selectedOptions].some((o) => o.value && !covered(o.text))) return `unshown-select-${fieldNumber}`;
      } else if (!covered(field.value)) {
        if (modal && field instanceof HTMLTextAreaElement) return "unshown-textarea";
        if (field instanceof HTMLInputElement && field.type === "url") return `unshown-url-${fieldNumber}`;
        return "unshown";
      }
    }
  }
  const pageText = () => {
    const text: (string | { badge: string })[] = [];
    const references = new Set<string>();
    if (dialog) {
      for (const node of [
        dialog,
        ...dialog.querySelectorAll("[aria-labelledby],[aria-describedby],[aria-details],[aria-controls],[aria-owns]"),
      ]) {
        for (const key of ["aria-labelledby", "aria-describedby", "aria-details", "aria-controls", "aria-owns"])
          for (const id of node.getAttribute(key)?.split(/\s+/) ?? []) references.add(id);
      }
    }
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const parent = node.parentElement;
      if (
        parent &&
        !parent.closest("script,style,noscript,[role=timer]") &&
        parent.getClientRects().length &&
        getComputedStyle(parent).visibility === "visible"
      ) {
        const value = node.textContent ?? "";
        const badge =
          dialog &&
          (modal || parent.closest("[inert]")) &&
          !dialog.contains(parent) &&
          !parent.closest("form,label,button,a,[contenteditable],[role=button],[role=dialog],dialog") &&
          ![...references].some((id) => document.getElementById(id)?.contains(parent)) &&
          parent.childNodes.length === 1 &&
          /^(inbox|notifications?|unread messages?)\s+\d+\+?$/i.test(value.trim());
        text.push(badge ? { badge: value.replace(/\d+\+?/, "#") } : value);
      }
    }
    return text;
  };
  const identity = (node: Element) => {
    const world = globalThis as typeof globalThis & { identities?: WeakMap<Element, string> };
    world.identities ??= new WeakMap();
    if (!world.identities.has(node)) world.identities.set(node, crypto.randomUUID());
    return world.identities.get(node);
  };
  const controlMarkup = () => {
    if (opener) return JSON.stringify([el.tagName, el.getAttribute("role"), controlLabel(el)]);
    if (!picker) return el.outerHTML;
    const copy = el.cloneNode(true) as HTMLElement;
    copy.removeAttribute("class");
    return copy.outerHTML;
  };
  const outsideMenu = (node: Element) => !menuRoot?.contains(node);
  const snapshot = (settled = false) =>
    JSON.stringify([
      documentId,
      ...(picker ? [[identity(opener ?? el), identity(pickerScope), form && identity(form)]] : []),
      attachment?.snapshot(),
      !settled &&
        target &&
        discover()
          .matching(control)
          .map((f) => [identity(f.input), f.section && identity(f.section), f.control]),
      !settled && file && matchingControls().length,
      location.href,
      !settled && pageText(),
      document.baseURI,
      dialog?.getAttribute("id"),
      dialog?.getAttribute("aria-label"),
      form?.getAttribute("id"),
      form?.target,
      form?.enctype,
      picking(),
      invalid(),
      !settled && controlMarkup(),
      !settled && controls().indexOf(el),
      !settled && controlLabel(el),
      modal ? "native" : dialog ? "custom" : null,
      !settled && dialog && activeDialog(),
      !settled && reachable(),
      editors()
        .filter(outsideMenu)
        .map((editor) => [
          dialog?.contains(editor),
          form?.contains(editor),
          !!editor.getClientRects().length,
          editor.outerHTML,
          renderedText(editor),
          [...editor.querySelectorAll<HTMLAnchorElement>("a[href]")].map((link) => link.href),
        ]),
      form?.action,
      form?.method,
      fields()
        .filter(
          (field) =>
            outsideMenu(field) &&
            !(
              dynamic &&
              field instanceof HTMLInputElement &&
              field.type === "file" &&
              (pickerInputs().includes(field) || detachedPickerInputs().includes(field))
            ),
        )
        .map((field) => {
          const scope = [
            dialog?.contains(field),
            form && field.form === form,
            !!field.getClientRects().length,
            field.disabled,
          ];
          if (field instanceof HTMLSelectElement)
            return [scope, field.name, [...field.selectedOptions].map((o) => [o.value, o.text])];
          if (field instanceof HTMLInputElement)
            return [scope, field.name, field.type, field.value, field.checked, field.checked && choiceLabel(field)];
          return [scope, field.name, field.value];
        }),
      [...document.querySelectorAll("[aria-checked],[aria-selected],[aria-pressed]")]
        .filter(outsideMenu)
        .map((node) => [
          node.getAttribute("aria-checked"),
          node.getAttribute("aria-selected"),
          node.getAttribute("aria-pressed"),
        ]),
    ]);
  if (!crypto.subtle) return "insecure";
  const before = snapshot();
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(before));
  const review = Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, "0")).join("");
  if (!approval) {
    if (snapshot() !== before) return "changed";
    return skill || contactEmails.length || post ? { review, contactEmails, skill, post } : review;
  }
  const prepared = await attachment?.prepare();
  if (review !== approval.review || !el.isConnected || document.visibilityState !== "visible" || snapshot() !== before)
    return "changed";
  if (Date.now() >= expiresAt) return "expired";
  if (picker) {
    const settledBefore = snapshot(true);
    const accept = async (input: HTMLInputElement) => {
      const moved = () => {
        if (
          !(input instanceof HTMLInputElement) ||
          input.type !== "file" ||
          !input.isConnected ||
          input.ownerDocument !== document
        )
          return "field";
        if (
          dynamic && detachedPickerInputs().includes(input)
            ? pickerInputs().length
            : input.form !== form || pickerInputs().length !== 1 || pickerInputs()[0] !== input
        )
          return "place";
        if (!dynamic && input !== linked) return "place";
        if (
          opener
            ? !opener.isConnected || snapshot(true) !== settledBefore
            : !dynamic && (!el.isConnected || snapshot() !== before)
        )
          return "page";
        if (document.visibilityState !== "visible" || location.origin !== origin || Date.now() >= expiresAt)
          return "tab";
        return null;
      };
      const early = moved();
      if (early) return `changed:${early}`;
      const verified = attachment ?? verifyFile(file, input, form, dialog, origin, renderedText, control, true);
      if (!verified || typeof verified === "string") return `changed:${verified || "file"}`;
      const identity = JSON.stringify(verified.snapshot());
      const bytes = prepared ?? (await verified.prepare());
      if (!bytes) return "changed:bytes";
      const late = moved();
      if (late) return `changed:${late}`;
      if (JSON.stringify(verified.snapshot()) !== identity) return "changed:file";
      return verified.select(bytes);
    };
    Object.assign(globalThis, { chittiPicker: accept });
    el.click();
    return "picker";
  }
  if (choosing) return prepared && attachment ? attachment.select(prepared) : "changed";
  const feedback = () =>
    [...scope.querySelectorAll('output,[role="status"],[role="alert"],[aria-live]')].filter(visible);
  const previous = new Map(feedback().map((node) => [node, renderedText(node)]));
  const observe = async () => {
    for (let attempt = 0; attempt < 8; attempt++) {
      if (dialog && (!dialog.isConnected || !visible(dialog))) return "closed";
      if (invalid()) return "validation";
      const changes = feedback().filter(
        (node) => renderedText(node).trim() && previous.get(node) !== renderedText(node),
      );
      if (
        scope.querySelector('[role="combobox"],[aria-autocomplete]') &&
        changes.some((node) =>
          /\b(?:select|choose|pick) (?:a |an |one |from |one of )?(?:suggestion|option|item|result|the list)\b/i.test(
            renderedText(node),
          ),
        )
      )
        return "selection";
      if (changes.some((node) => node.getAttribute("role") === "alert")) return "alert";
      if (changes.length) return "feedback";
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
    return "unconfirmed";
  };
  attachment?.consume();
  el.click();
  Object.assign(globalThis, { chittiObservation: observe().catch(() => "unconfirmed") });
  return "observing";
}

type ChromeFor = (botId: string) => Promise<ChittiChrome | null>;
type TabAction = Extract<ScreenApproval, { kind: "tab" }>;
const OPAQUE = "Chitti cannot verify this page. Use need_you to hand over the final action.";
const REFUSED_AFTER_REVIEW = new Set([
  "changed",
  "hidden",
  "destination",
  "secret",
  "file",
  "file-context",
  "unfocused",
  "disabled",
  "dialog-covered",
  "attachment",
  "format",
  "progress",
  "failed",
  "unverified",
  "frame",
  "canvas",
  "insecure",
  "invalid",
  "picking",
  "covered",
]);

function reviewRefusal(value: string | undefined, action: TabAction) {
  const { control, menu } = action;
  const handOver = (why: string) =>
    `Chitti cannot verify this page: ${why}. Use need_you to hand over the final action.`;
  const missing = value?.match(/^unshown-(select|choice|url)-(\d+)$/);
  if (missing) {
    const part =
      missing[1] === "select"
        ? "selected option text"
        : missing[1] === "choice"
          ? "checked choice label"
          : "URL including its scheme and trailing slash if present";
    return `A visible field differs from the card. Check field ${missing[2]} in form order (visible enabled inputs, text areas and selects, excluding buttons and files). Put the exact ${part} in a separate detail and request approval again. No card was posted.`;
  }
  switch (value) {
    case "unfocused":
      return "No visible, enabled control in the active dialog. Focus a field inside the dialog without pressing the final button, then check the page and request approval again.";
    case "disabled":
      return "The matching control is disabled. Check required fields and picker selections, then wait for the control to become enabled before requesting approval.";
    case "dialog-covered":
      return "No visible, enabled control is reachable in the dialog. Scroll the control into view or dismiss the overlay and check again.";
    case "file-context":
      return "There is a file chosen through Chitti. Check the original selection receipt, then request approval with screen_action.file using the same id and transfer and the appropriate confirm or submit step. Do not upload again.";
    case "covered":
      return "The control is covered or off screen. Scroll it into view or dismiss the overlay and check the page again.";
    case "picking":
      return "A suggestion picker is open. Select the intended option, confirm the selection in the form and request approval again.";
    case "invalid":
      return "The form marks a field invalid. Check the field and its validation message before requesting approval.";
    case "embed":
      return handOver("the editor contains media or text Chitti cannot verify");
    case "unshown-rich":
      return "The card is missing rich text or a link. Put the full public text and each link destination in separate details. Use need_you if they are sensitive.";
    case "unshown-textarea":
      return "The dialog has a text area missing from the card. Put its full public text in a separate detail, even if it appears inside a longer preview, then request approval again. Use need_you if it is sensitive.";
    case "unshown":
      return "A visible field differs from the card. Review the page and put each exact value in its own detail. Use need_you if the values are sensitive.";
    case "control":
      return `No visible, enabled control is labeled exactly "${control}". Read the control's label on the screen and ask again with that exact text.${action.file?.step === "select" && !menu ? " A button that opens the file picker itself needs an upload name, such as Upload, Attach, Add photo, Photo or Media. If it sits in a popup menu that closes by itself, pass screen_action.menu with the exact label of the button that opens that menu." : ""}`;
    case "menu":
      return `No single visible, enabled menu button is labeled exactly "${menu}". Use menu only to choose a file through a popup menu, and copy the label of the button that opens it.`;
    case "menu-ambiguous":
      return handOver(`more than one visible menu button is labeled exactly "${menu}"`);
    case "menu-item":
      return `Chitti opened "${menu}", but its menu shows no item labeled exactly "${control}". Look at the open menu and copy the item's exact label.`;
    case "ambiguous":
      return handOver(`more than one visible control is labeled exactly "${control}"`);
    case "changed":
      return "The active tab is not on the approval's origin. Open the page with the control and ask again.";
    case "hidden":
      return "The approved tab is in the background. Bring that tab to the front and ask again, or use need_you if it stays hidden.";
    case "destination":
      return handOver("the control sends the form to a different site than the approval's origin");
    case "secret":
      return handOver("it has a password or one-time code field");
    case "attachment":
      return handOver("the file, field or destination does not match the approved selection");
    case "format":
      return "This field does not accept the attachment type.";
    case "progress":
      return "Upload in progress. Wait for completion before requesting the next approval. Do not upload again.";
    case "failed":
      return "The site reports an upload error. Stop and check the site. Do not submit or retry.";
    case "unverified":
      return "Upload completion is unverified. Check the site without retrying. Use need_you if no confirmation appears.";
    case "file":
      return handOver("it has a file chosen for upload");
    case "frame":
      return handOver("it shows an embedded frame Chitti cannot read");
    case "canvas":
      return handOver("it shows a canvas Chitti cannot read");
    case "insecure":
      return handOver("it is not a secure HTTPS page");
    case "not-post":
      return "This tab is not a staged post: it needs one open post dialog with its text in one editor, the image attached and its Schedule button showing.";
    case "post-when":
      return "The post dialog does not show the scheduled time you gave. Copy the time exactly as the dialog shows it, or set it in the schedule dialog first.";
    default:
      return OPAQUE;
  }
}

async function tabControl(
  chromeFor: ChromeFor,
  botId: string,
  action: TabAction,
  permit: ReturnType<Leases["holdScreen"]>,
  approval?: { claim: () => void; review?: string; requestDigest?: string; expiresAt: number },
  shown: string[] = [],
  attachments?: BrowserAttachments,
  report?: (line: string) => void,
  skillTab?: { id?: string; skills: string[]; profile: string },
  trusted = false,
  when?: string,
) {
  const diagnose = (reason: string) =>
    report?.(`chrome bot=${botId} stage=${approval ? "dispatch" : "review"} outcome=${reason}`);
  if (action.file) approval?.claim();
  const source = action.file
    ? await attachments?.read(botId, action.file.id).catch((error) => {
        if (approval) throw new Error(CHANGED);
        throw error;
      })
    : null;
  if (action.file && !source) throw new Error(CHANGED);
  const chrome = await chromeFor(botId);
  if (!chrome) {
    diagnose("browser-closed");
    throw new Error(approval?.requestDigest ? BROWSER_CLOSED : CHANGED);
  }
  const pages = (await chrome.pages()).filter(
    (page) => approvalOrigin(page.url) === action.origin && (!action.tabId || action.tabId === page.id),
  );
  const tabDigest = (id: string) => actionDigest({ action, targetId: id });
  const candidates = skillTab?.id
    ? pages.filter((page) => page.id === skillTab.id)
    : approval?.requestDigest
      ? pages.filter((page) => tabDigest(page.id) === approval.requestDigest)
      : pages;
  const visible =
    candidates.length > 1
      ? (await Promise.all(candidates.map((page) => chrome.activePage([page])))).filter((page) => page !== null)
      : candidates;
  if (visible.length > 1)
    throw new Error(
      "Multiple windows show this site. Use browser_computer tabs, then look at the intended tab and pass its tabId in screen_action. No click was made.",
    );
  const target = visible[0];
  if (!target) {
    diagnose("tab-missing");
    throw new Error(approval ? CHANGED : "Bring the tab with the requested site into view and request approval again.");
  }
  const cdp = await chrome.connect(target, permit.signal, permit.check);
  let stagingContext: number | undefined;
  const pickers: number[] = [];
  let onPicker: (() => void) | undefined;
  try {
    if ((skillTab || action.tabId || approval?.requestDigest) && !(await chrome.activePage([target]))) {
      permit.check();
      await cdp.send("Page.bringToFront", {}, undefined, permit.signal);
    }
    const { frameTree } = await cdp.send<{ frameTree: { frame: { id: string; loaderId: string } } }>(
      "Page.getFrameTree",
      {},
      undefined,
      permit.signal,
    );
    const { executionContextId } = await cdp.send<{ executionContextId: number }>(
      "Page.createIsolatedWorld",
      { frameId: frameTree.frame.id, worldName: "Chitti screen approvals" },
      undefined,
      permit.signal,
    );
    const args = [
      action.origin,
      action.control,
      [target.id, frameTree.frame.id, frameTree.frame.loaderId].join(":"),
      approval ?? null,
      shown,
      source ? { ...source.info, ...action.file } : null,
      skillTab ? { skills: skillTab.skills, profile: skillTab.profile } : null,
      action.menu ?? null,
      trusted,
      when ?? null,
    ];
    if (approval && source && action.file?.step === "select") {
      stagingContext = executionContextId;
      cdp.on("Page.fileChooserOpened", (event) => {
        onPicker?.();
        pickers.push(
          event.frameId === frameTree.frame.id && typeof event.backendNodeId === "number" ? event.backendNodeId : 0,
        );
      });
      await cdp.send("Page.enable", {}, undefined, permit.signal);
      await cdp.send("Page.setInterceptFileChooserDialog", { enabled: true }, undefined, permit.signal);
      const chunkSize = 1024 * 1024;
      for (let i = 0; i < source.bytes.length; i += chunkSize) {
        const chunk = source.bytes.subarray(i, i + chunkSize).toString("base64");
        const result = await cdp
          .send<{ result: { value?: number } }>(
            "Runtime.callFunctionOn",
            {
              functionDeclaration: `function(origin, first, bytes) {
                if (location.origin !== origin || document.visibilityState !== "visible") return 0;
                if (first) globalThis.chunks = [];
                return globalThis.chunks.push(Uint8Array.fromBase64(bytes));
              }`,
              arguments: [{ value: action.origin }, { value: i === 0 }, { value: chunk }],
              executionContextId,
              returnByValue: true,
            },
            undefined,
            permit.signal,
          )
          .catch(() => null);
        if (result?.result.value !== i / chunkSize + 1) throw new Error(CHANGED);
      }
    }
    if (!action.file) approval?.claim();
    const response = await cdp.send<{
      result: {
        value?:
          | string
          | {
              review: string;
              contactEmails: string[];
              skill?: string;
              post?: { text: string; links: string[] };
            }
          | { refusal: string; options: ReturnType<typeof uploadFields>["options"] };
      };
    }>(
      "Runtime.evaluate",
      {
        expression: `(${inspectControl.toString()})(...${JSON.stringify(args)},${checkFile.toString()},${uploadFields.toString()})`,
        contextId: executionContextId,
        userGesture: stagingContext !== undefined,
        awaitPromise: true,
        returnByValue: true,
      },
      undefined,
      permit.signal,
    );
    const result = response.result.value;
    if (typeof result === "object" && result && "refusal" in result) {
      diagnose(result.refusal);
      const reason = result.refusal === "ambiguous" ? "more than one matching control" : "no matching control";
      throw new Error(
        `No file selected or card posted: ${reason}. Choose the intended field from browser_computer look and copy its exact control and transfer. Available fields: ${JSON.stringify(result.options)}`,
      );
    }
    const contactEmails = !approval && typeof result === "object" && result ? result.contactEmails : [];
    let value = typeof result === "string" ? result : !approval ? result?.review : undefined;
    if (
      value &&
      (REFUSED_AFTER_REVIEW.has(value) ||
        /^unshown-(select|choice|url)-\d+$/.test(value) ||
        [
          "control",
          "ambiguous",
          "menu",
          "menu-ambiguous",
          "menu-item",
          "expired",
          "unshown",
          "unshown-rich",
          "unshown-textarea",
          "embed",
          "not-post",
          "post-when",
        ].includes(value))
    )
      diagnose(value);
    if (approval && value === "picker" && stagingContext !== undefined) {
      if (!pickers.length)
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 1200);
          onPicker = () => {
            clearTimeout(timer);
            resolve();
          };
        });
      if (pickers.length !== 1 || !pickers[0]) {
        diagnose(pickers.length ? "picker-ambiguous" : "picker-missing");
        throw new Error(CHANGED);
      }
      const { object } = await cdp.send<{ object: { objectId: string } }>(
        "DOM.resolveNode",
        {
          backendNodeId: pickers[0],
          executionContextId,
        },
        undefined,
        permit.signal,
      );
      if (!object.objectId || pickers.length !== 1) throw new Error(CHANGED);
      const selection = await cdp.send<{ result: { value?: string } }>(
        "Runtime.callFunctionOn",
        {
          objectId: object.objectId,
          functionDeclaration: "function(){return globalThis.chittiPicker(this)}",
          returnByValue: true,
          awaitPromise: true,
        },
        undefined,
        permit.signal,
      );
      value = selection.result.value;
      if (value?.startsWith("changed:")) {
        diagnose(`picker-${value.replace(":", "-")}`);
        value = "changed";
      }
    }
    if (approval && value === "observing") {
      const feedback = await cdp
        .send<{ result: { value?: string } }>(
          "Runtime.evaluate",
          {
            expression: "globalThis.chittiObservation",
            contextId: executionContextId,
            awaitPromise: true,
            returnByValue: true,
          },
          undefined,
          permit.signal,
        )
        .catch(() => undefined);
      const observed = feedback?.result?.value;
      value = observed && observations.has(observed) ? observed : "unconfirmed";
    }
    return {
      value,
      requestDigest: tabDigest(target.id),
      info: source?.info,
      linkedinProfile:
        botId === "jobs" &&
        action.origin === "https://www.linkedin.com" &&
        (action.file
          ? action.file.step === "select" &&
            source?.info.source === "jobs workspace" &&
            source.info.mime.startsWith("image/")
          : action.control === "Save")
          ? new URL(target.url).pathname.match(/^\/in\/([a-zA-Z0-9-]+)(?:\/|$)/)?.[1]
          : undefined,
      contactEmails,
      skill: typeof result === "object" ? result?.skill : undefined,
      post: typeof result === "object" && result && "post" in result ? result.post : undefined,
    };
  } finally {
    if (stagingContext !== undefined)
      await cdp
        .send(
          "Runtime.evaluate",
          { expression: "delete globalThis.chunks; delete globalThis.chittiPicker", contextId: stagingContext },
          undefined,
          permit.signal,
        )
        .catch(() => {});
    cdp.close();
  }
}

async function stagedSkills(
  chromeFor: ChromeFor,
  botId: string,
  action: TabAction,
  permit: ReturnType<Leases["holdScreen"]>,
  plan: ProfileSkills,
) {
  const { profile, skills } = plan;
  const url = new URL(profile);
  if (
    url.protocol !== "https:" ||
    url.origin !== action.origin ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !/^\/(in|profile)\/[a-z0-9._-]+\/?$/i.test(url.pathname) ||
    new Set(skills.map((s) => s.toLowerCase())).size !== skills.length
  )
    throw new Error("Use the exact HTTPS profile URL without query or fragment and distinct skill names.");
  const chrome = await chromeFor(botId);
  if (!chrome) throw new Error(BROWSER_CLOSED);
  const base = url.pathname.replace(/\/$/, "");
  const pages = (await chrome.pages()).filter((page) => {
    const current = URL.parse(page.url);
    return current?.origin === url.origin && (current.pathname === base || current.pathname.startsWith(`${base}/`));
  });
  const matches = new Map<string, { review: string; requestDigest: string }>();
  for (const page of pages) {
    const candidate = await tabControl(chromeFor, botId, action, permit, undefined, skills, undefined, undefined, {
      id: page.id,
      skills,
      profile,
    });
    if (!candidate.skill || !candidate.value || !/^[0-9a-f]{64}$/.test(candidate.value)) continue;
    if (matches.has(candidate.skill)) throw new Error("The same skill is staged twice. Close the duplicate tab.");
    matches.set(candidate.skill, { review: candidate.value, requestDigest: candidate.requestDigest });
  }
  permit.check();
  const tabs = skills.map((skill) => {
    const tab = matches.get(skill);
    if (!tab)
      throw new Error(
        "Stage each listed skill in its own Add skill dialog on the same profile. Leave optional boxes off and close suggestion lists. No card was posted.",
      );
    return tab;
  });
  const reviewRows: [string, string][] = [["Profile", profile], ...skills.map((s): [string, string] => ["Skill", s])];
  return { tabs, reviewRows, review: actionDigest(tabs), requestDigest: actionDigest({ profileSkills: reviewRows }) };
}

export type ScheduledPost = { tabId: string; file: string; when: string };
type StagedPost = NonNullable<ApprovalCard["stagedPosts"]>[number];

function postAction(action: TabAction, post: ScheduledPost): TabAction {
  return {
    kind: "tab",
    origin: action.origin,
    control: action.control,
    tabId: post.tabId,
    file: { id: post.file, step: "submit", transfer: "immediate" },
  };
}

const postDigest = (action: TabAction, post: ScheduledPost) =>
  actionDigest({ action: postAction(action, post), targetId: post.tabId });

export function startOf(text: string, length = 140) {
  const characters = [...text.replace(/\s+/g, " ").trim()];
  return characters.length > length ? `${characters.slice(0, length).join("").trimEnd()}…` : characters.join("");
}

async function stagedPosts(
  chromeFor: ChromeFor,
  botId: string,
  action: TabAction,
  permit: ReturnType<Leases["holdScreen"]>,
  posts: ScheduledPost[],
  attachments?: BrowserAttachments,
  report?: (line: string) => void,
) {
  if (new Set(posts.map((post) => post.tabId)).size !== posts.length)
    throw new Error("Stage each post in its own tab and give each tabId once. No card was posted.");
  const reviewed: StagedPost[] = [];
  const reviewRows: [string, string][] = [];
  for (const [index, post] of posts.entries()) {
    const step = postAction(action, post);
    const number = index + 1;
    const candidate = await tabControl(
      chromeFor,
      botId,
      step,
      permit,
      undefined,
      [],
      attachments,
      report,
      undefined,
      false,
      post.when,
    ).catch((error) => {
      throw new Error(`Post ${number}: ${error instanceof Error ? error.message : String(error)} No card was posted.`);
    });
    permit.check();
    if (!candidate.value || !/^[0-9a-f]{64}$/.test(candidate.value) || !candidate.post || !candidate.info)
      throw new Error(`Post ${number}: ${reviewRefusal(candidate.value, step)} No card was posted.`);
    reviewed.push({ ...post, review: candidate.value });
    reviewRows.push(
      [`Post ${number}`, post.when],
      [`Text ${number}`, startOf(candidate.post.text)],
      [
        `${candidate.info.mime.startsWith("video/") ? "Video" : "Image"} ${number}`,
        `${candidate.info.name} · SHA-256 ${candidate.info.digest.slice(0, 16)}`,
      ],
      ...candidate.post.links.map((link): [string, string] => [`Link ${number}`, link]),
    );
  }
  return {
    stagedPosts: reviewed,
    reviewRows,
    review: actionDigest(reviewed),
    requestDigest: actionDigest({ stagedPosts: posts }),
  };
}

export async function reviewTab(
  leases: Leases,
  chromeFor: ChromeFor,
  botId: string,
  action: TabAction,
  signal: AbortSignal,
  shown: string[],
  profileSkills?: ProfileSkills,
  trusted = false,
  scheduledPosts?: ScheduledPost[],
  attachments?: BrowserAttachments,
  report?: (line: string) => void,
) {
  const permit = await leases.holdBrowser(botId, signal);
  try {
    if (scheduledPosts) return await stagedPosts(chromeFor, botId, action, permit, scheduledPosts, attachments, report);
    if (profileSkills) {
      const { review, requestDigest, reviewRows } = await stagedSkills(chromeFor, botId, action, permit, profileSkills);
      return { review, requestDigest, reviewRows };
    }
    const { value, requestDigest, info, contactEmails, linkedinProfile } = await tabControl(
      chromeFor,
      botId,
      action,
      permit,
      undefined,
      shown,
      attachments,
      report,
      undefined,
      trusted,
    );
    permit.check();
    if (!value || !/^[0-9a-f]{64}$/.test(value)) throw new Error(reviewRefusal(value, action));
    const reviewRows: [string, string][] = info
      ? [
          ["Attachment", info.name],
          ["Source", info.source],
          ["File identity", `${info.size} bytes · SHA-256 ${info.digest.slice(0, 16)}`],
          ["File transfer", "The site can receive it immediately"],
        ]
      : contactEmails.map((address) => ["Email", address]);
    if (linkedinProfile) reviewRows.push(["LinkedIn profile", linkedinProfile]);
    return { review: value, requestDigest, reviewRows, linkedinProfile };
  } finally {
    permit.close();
  }
}

const observations = new Map([
  ["closed", "The dialog closed. Reopen the record read-only to verify the change."],
  [
    "selection",
    "The page may be asking you to choose an option. Read the feedback and verify whether the selection was saved. Typing a value alone can leave a picker unset.",
  ],
  ["validation", "The form shows a validation problem. Check invalid fields and confirm any picker selection."],
  ["alert", "An alert appeared. Inspect the alert and the record before continuing."],
  ["feedback", "The page reports new feedback. Read it and verify the resulting record."],
  ["unconfirmed", "No immediate confirmation was detected. Check the record or receipt before continuing."],
]);

export function hasPendingTabApproval(log: EventLog, botId: string, now: number) {
  const state = log.state();
  if (!state.bots[botId]) return false;
  return Object.values(state.cards).some(
    (item) =>
      item.botId === botId &&
      !item.reviewEnded &&
      item.card.type === "approval" &&
      item.card.screenAction?.kind === "tab" &&
      item.card.execution?.review &&
      item.card.execution.requestDigest &&
      item.card.execution.expiresAt > now &&
      (item.status === "open" || (item.close?.answer?.type === "approve" && !log.approvalRun(item.id))),
  );
}

export function screenRecovery(log: EventLog, botId: string) {
  const recent = Object.values(log.state().cards)
    .filter(
      (item) =>
        item.botId === botId &&
        item.card.type === "approval" &&
        item.card.screenAction &&
        item.card.execution &&
        (!item.reviewEnded || !!log.approvalRun(item.id)) &&
        item.card.execution.expiresAt > Date.now() &&
        (item.status === "open" || item.close?.answer?.type === "approve"),
    )
    .sort((a, b) => (b.closedSeq ?? b.postedSeq) - (a.closedSeq ?? a.postedSeq))
    .slice(0, 8)
    .map((item) => {
      const run = log.approvalRun(item.id);
      const status =
        item.status === "open"
          ? "awaiting decision"
          : !run
            ? "no dispatch recorded"
            : run.result
              ? item.card.type === "approval" &&
                item.card.screenAction?.kind === "tab" &&
                item.card.screenAction.file?.step === "select"
                ? "selection dispatched, check site"
                : "clicked, effect unverified"
              : run.error && run.error !== UNKNOWN
                ? "stopped before click"
                : "dispatch outcome unknown";
      return `${item.id} (${status})`;
    });
  return recent.length
    ? "\nRecent screen actions for this bot, possibly from other requests. Match the task before continuing. Use screen_action_status with the approval_id to check its record. Do not reissue a pending card or repeat an uncertain click.\n" +
        recent.join("\n")
    : "";
}

export function screenActionStatus(log: EventLog) {
  return defineTool({
    name: "screen_action_status",
    description:
      "Read the saved dispatch result for a browser or Mac approval after interruption. Never clicks. Verify the effect on the site or in the app separately.",
    input: z.object({ approval_id: z.string().min(1).max(128) }),
    async run({ approval_id: id }, { botId }) {
      const item = log.state().cards[id];
      if (item?.botId !== botId || item.card.type !== "approval" || !item.card.screenAction || !item.card.execution)
        throw new Error(CHANGED);
      const run = log.approvalRun(id);
      if (run) return run.result ?? run.error ?? UNKNOWN;
      if (item.reviewEnded)
        return "The screen or instructions changed. No click recorded. Check what happened before asking again.";
      if (item.status === "open") return "Waiting for a decision. No click recorded.";
      if (item.close?.answer?.type !== "approve") return "Not approved. No click recorded.";
      if (item.card.execution.expiresAt <= Date.now()) return EXPIRED;
      return "Approved, with no dispatch recorded. Check the current state before using perform_screen_approval.";
    },
  });
}

export function screenApprovalTool(
  log: EventLog,
  leases: Leases,
  chromeFor: ChromeFor,
  pressNative = pressNativeControl,
  attachments?: BrowserAttachments,
  report?: (line: string) => void,
) {
  return defineTool({
    name: "perform_screen_approval",
    description:
      "Perform one approved file selection or control click. Pass the approval ID from his answer. Leave the approved tab or app active. After the click, inspect the page or app to confirm the outcome.",
    input: z.object({ approval_id: z.string().min(1).max(128) }),
    async run({ approval_id: id }, { botId, signal }) {
      const item = log.state().cards[id];
      if (!item || item.botId !== botId || item.card.type !== "approval") throw new Error(CHANGED);
      const { execution, screenAction, origin: _, ...card } = item.card;
      if (!execution || !screenAction) throw new Error("Ask for approval with the exact screen action.");
      const prior = log.approvalRun(id);
      if (prior) throw new Error(prior.error ?? (prior.result === null ? UNKNOWN : USED));
      if (execution.expiresAt <= Date.now()) throw new Error(EXPIRED);
      if (item.close?.answer?.type !== "approve") throw new Error("This action needs your approval.");

      const granted =
        screenAction.kind === "tab"
          ? await leases.holdBrowser(botId, signal)
          : await leases.holdAction(APPS, botId, signal);
      const revoked = new AbortController();
      const unsubscribe = log.subscribe(() => {
        const current = log.state().cards[id];
        if (!current || current.reviewEnded) revoked.abort(new Error(CHANGED));
      });
      const permit = {
        ...granted,
        signal: AbortSignal.any([granted.signal, revoked.signal]),
        check() {
          granted.check();
          const current = log.state().cards[id];
          if (!current || current.reviewEnded) throw new Error(CHANGED);
        },
      };
      let claimed = false;
      const claim = () => {
        permit.check();
        const { previous } = claimApproval(
          log,
          botId,
          id,
          actionDigest({ ...card, screenAction, review: execution.review, requestDigest: execution.requestDigest }),
          (answer) => answer?.type === "approve",
        );
        if (previous) throw new Error(USED);
        claimed = true;
      };

      try {
        permit.check();
        let result: string | undefined;
        if (screenAction.kind === "tab" && card.stagedPosts) {
          const posts = card.stagedPosts;
          if (
            screenAction.file ||
            screenAction.tabId ||
            screenAction.control !== "Schedule" ||
            card.action !== "send" ||
            !card.reviewInChat ||
            execution.review !== actionDigest(posts)
          )
            throw new Error(CHANGED);
          claim();
          const scheduled: string[] = [];
          const stopped: number[] = [];
          const unclear: number[] = [];
          for (const [index, post] of posts.entries()) {
            const number = index + 1;
            try {
              permit.check();
            } catch {
              stopped.push(...posts.slice(index).map((_, later) => number + later));
              break;
            }
            const value = await tabControl(
              chromeFor,
              botId,
              postAction(screenAction, post),
              permit,
              {
                review: post.review,
                requestDigest: postDigest(screenAction, post),
                expiresAt: execution.expiresAt,
                claim: permit.check,
              },
              [],
              attachments,
              report,
              undefined,
              false,
              post.when,
            ).then(
              (outcome) => outcome.value,
              (error) =>
                error instanceof Error && [CHANGED, BROWSER_CLOSED].includes(error.message) ? "changed" : "unknown",
            );
            if (value && observations.has(value))
              scheduled.push(`post ${number} (${value === "closed" ? "dialog closed" : value})`);
            else if (value === "unknown") unclear.push(number);
            else stopped.push(number);
          }
          if (!scheduled.length && !unclear.length) throw new Error(CHANGED);
          const receipt = [
            `Clicked Schedule on ${scheduled.length} of ${posts.length} posts in card order: ${scheduled.join(", ") || "none"}.`,
            stopped.length
              ? `Stopped post ${stopped.join(", ")}: its tab changed since his review or was gone, so nothing was clicked there. Stage it again and ask for it in a new request.`
              : "",
            unclear.length
              ? `Post ${unclear.join(", ")} may have been scheduled. Check LinkedIn's scheduled posts before anything else.`
              : "",
            "Check each post in the scheduled list. Never repeat the batch.",
          ]
            .filter(Boolean)
            .join(" ");
          log.finishApproval(id, receipt, null);
          return receipt;
        }
        if (screenAction.kind === "tab") {
          const rows = card.rows.slice(0, -2);
          if (execution.requestDigest === actionDigest({ profileSkills: rows })) {
            const profile = rows[0]?.[1];
            if (
              !profile ||
              screenAction.file ||
              screenAction.control !== "Save" ||
              card.action !== "submit" ||
              !card.reviewInChat
            )
              throw new Error(CHANGED);
            const skills = rows.slice(1).map((row) => row[1]);
            const batch = await stagedSkills(chromeFor, botId, screenAction, permit, { profile, skills }).catch(
              () => null,
            );
            if (!batch || batch.review !== execution.review || batch.requestDigest !== execution.requestDigest)
              throw new Error(CHANGED);
            claim();
            let clicks = 0;
            for (const target of batch.tabs) {
              const { value } = await tabControl(
                chromeFor,
                botId,
                screenAction,
                permit,
                { ...target, expiresAt: execution.expiresAt, claim: permit.check },
                [],
                attachments,
                report,
                { skills, profile },
              );
              if (!value || !observations.has(value)) {
                if (!clicks && value && REFUSED_AFTER_REVIEW.has(value)) throw new Error(CHANGED);
                throw new Error(UNKNOWN);
              }
              clicks++;
              if (["validation", "alert", "selection"].includes(value)) break;
            }
            const receipt = `Clicked Save for ${clicks} of ${skills.length} skills in card order. Verify every entry on the profile before continuing. Never repeat the batch.`;
            log.finishApproval(id, receipt, null);
            return receipt;
          }
          ({ value: result } = await tabControl(
            chromeFor,
            botId,
            screenAction,
            permit,
            {
              claim,
              review: execution.review,
              requestDigest: execution.requestDigest,
              expiresAt: execution.expiresAt,
            },
            [],
            attachments,
            report,
            undefined,
            item.close?.by === "chitti",
          ));
          if (screenAction.file?.step === "select") {
            const message = new Map([
              ["selected", "File selected. Check the form and get separate approval to submit."],
              ["uploaded", "The site reports upload completion. Verify the attachment before the next approval."],
              ["progress", "Upload in progress. Wait and check the site before the next approval."],
              ["failed", "The site reports an upload error. Stop and check the site."],
              ["lost", "Selection dispatched but the file can no longer be verified. Use need_you."],
              ["unverified", "Selection dispatched. Upload completion is unverified. Check the site."],
            ]).get(result ?? "");
            if (message) {
              const continuation =
                result === "selected" || result === "uploaded" || result === "progress" || result === "unverified"
                  ? ` After verification, use screen_action.file with id ${screenAction.file.id} and transfer ${screenAction.file.transfer} for each separate confirm or submit approval.`
                  : "";
              const receipt = `${message} Never repeat file selection to test the outcome.${continuation}`;
              log.finishApproval(id, receipt, null);
              return receipt;
            }
          }
        } else {
          claim();
          result = await pressNative(
            screenAction.bundleId,
            screenAction.control,
            execution.expiresAt,
            permit.signal,
            execution.review,
          );
        }
        const observation = result && observations.get(result);
        if (!observation && result !== "clicked")
          throw new Error(
            result && REFUSED_AFTER_REVIEW.has(result)
              ? CHANGED
              : result === "expired"
                ? EXPIRED
                : result && ["control", "ambiguous", "menu", "menu-ambiguous", "menu-item"].includes(result)
                  ? CONTROL
                  : UNKNOWN,
          );
        const receipt = `Clicked "${screenAction.control}" on the approved screen. ${observation ? `${observation} Never repeat a click to test whether it worked.` : "Check the result there."}`;
        log.finishApproval(id, receipt, null);
        return receipt;
      } catch (error) {
        if (claimed) {
          const message =
            error instanceof Error && [CHANGED, EXPIRED, CONTROL, BROWSER_CLOSED].includes(error.message)
              ? error.message
              : UNKNOWN;
          log.finishApproval(id, null, message);
          throw new Error(message);
        }
        throw error;
      } finally {
        unsubscribe();
        permit.close();
      }
    },
  });
}

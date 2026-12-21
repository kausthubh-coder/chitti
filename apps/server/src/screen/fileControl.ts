import type { ScreenApproval } from "@chitti/core/protocol";
import type { AttachmentInfo } from "./browserAttachments.ts";

export type FileAction = NonNullable<Extract<ScreenApproval, { kind: "tab" }>["file"]> & AttachmentInfo;

type Selection = {
  input: HTMLInputElement;
  file: File;
  id: string;
  transfer: FileAction["transfer"];
  destination: string;
  form: HTMLFormElement | null;
  scope: Element;
  section?: Element | null;
  feedback: Element;
  field: string;
  confirmed?: string;
  confirmControl?: HTMLElement;
  confirmDialog?: Element;
  submitted?: boolean;
  initial: string[];
  named: boolean;
  confirmedValues?: string;
  confirmedOutside?: string;
  confirmedTitle?: string;
  failed?: boolean;
  drawn: WeakSet<Element>;
  previewed?: boolean;
};

export function checkFile(
  action: FileAction | null,
  el: HTMLElement,
  form: HTMLFormElement | null,
  dialog: Element | null,
  origin: string,
  renderedText: (node: Element) => string,
  control: string,
  picker = false,
  section?: Element | null,
  trusted = false,
) {
  const world = globalThis as typeof globalThis & {
    selected?: Selection;
    spent?: WeakMap<HTMLInputElement, File>;
    identities?: WeakMap<Element, string>;
    chunks?: Uint8Array<ArrayBuffer>[];
  };
  const selected = world.selected;
  const choosing = action?.step === "select";
  const inputs = () =>
    [...document.querySelectorAll<HTMLInputElement>("input[type=file]")].filter(
      (input) => !form || !input.form || input.form === form || form.contains(input) || dialog?.contains(input),
    );
  const spent = (field: HTMLInputElement) => !!field.files?.[0] && world.spent?.get(field) === field.files[0];
  const populated = () => inputs().filter((field) => field.files?.length && !spent(field));
  const visible = (node: Element) =>
    node.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && node.getClientRects().length > 0;
  const status = (scope: Element, feedback: Element) => {
    const messages = [...scope.querySelectorAll("output,[role=status],[role=alert],[aria-live]")]
      .filter(visible)
      .map((node) => ({ text: renderedText(node).trim().toLowerCase(), local: feedback.contains(node) }));
    const busy = [...scope.querySelectorAll("progress,[role=progressbar],[aria-busy=true]")].some(
      (node) => visible(node) && !(node instanceof HTMLProgressElement && node.position === 1),
    );
    return { messages, busy };
  };
  const takenBySite = (record: Selection) =>
    record.transfer === "immediate" && (!record.input.isConnected || !record.input.files?.length);
  const named = (place: Element, file: File) =>
    place.isConnected && renderedText(place).toLowerCase().includes(file.name.toLowerCase());
  const pictures = () => [...document.querySelectorAll('canvas,img[src^="blob:"],img[src^="data:"],video')];
  const playable = (node: Element) =>
    node instanceof HTMLVideoElement && Number.isFinite(node.duration) && node.duration > 0 && !node.error;
  const previewed = (record: Selection) => {
    const video = record.file.type.startsWith("video/");
    if (
      (video || record.file.type.startsWith("image/")) &&
      pictures().some(
        (node) =>
          !record.drawn.has(node) &&
          record.scope.contains(node) &&
          visible(node) &&
          (video ? playable(node) : !(node instanceof HTMLVideoElement)),
      )
    )
      record.previewed = true;
    return record.previewed;
  };
  const ready = (record: Selection) => {
    const { messages, busy } = status(record.scope, record.feedback);
    if (
      messages.some(({ text }) =>
        /\b(fail(?:ed|ure)?|error|rejected|unsupported|cancelled|canceled|too large|invalid|not uploaded|incomplete)\b/i.test(
          text,
        ),
      )
    )
      record.failed = true;
    if (record.failed) return "failed";
    if (busy || messages.some(({ text }) => /\b(uploading|processing|pending|scanning)\b/i.test(text)))
      return "progress";
    if (record.transfer === "form") return "selected";
    if (
      inputs().some(
        (node) => node !== record.input && !spent(node) && node.form === record.form && record.feedback.contains(node),
      )
    )
      return "unverified";
    const completed = messages.filter(
      ({ text, local }) =>
        local &&
        !record.initial.includes(text) &&
        /^(?:upload (?:complete|completed|successful)|(?:file |video |image |document )?uploaded(?: successfully)?)[.!]?$/.test(
          text,
        ),
    );
    return completed.length === 1 ||
      (!record.named && named(record.section ?? record.feedback, record.file)) ||
      previewed(record)
      ? "uploaded"
      : "unverified";
  };
  const finishedBySite = (record: Selection) => takenBySite(record) && !record.submitted && ready(record);
  if (!action) {
    if (
      selected &&
      !selected.submitted &&
      (!form || !selected.form || form === selected.form || !selected.input.isConnected)
    ) {
      const finished = finishedBySite(selected);
      if (finished) return finished === "uploaded" ? null : finished;
      if (selected.input.isConnected && !selected.failed && selected.input.files?.[0] === selected.file)
        return "file-context";
      return "file";
    }
    return inputs().some(
      (field) => field.files?.length && (!spent(field) || (form && field.form === form) || dialog?.contains(field)),
    )
      ? "file"
      : null;
  }
  if (!choosing && selected && takenBySite(selected)) {
    if (selected.id !== action.id || selected.transfer !== action.transfer || selected.form !== form)
      return "attachment";
    const finished = finishedBySite(selected);
    return finished === "uploaded" ? null : finished || "attachment";
  }
  const input = choosing ? el : selected?.input;
  if (
    !(input instanceof HTMLInputElement) ||
    input.type !== "file" ||
    input.form !== form ||
    input.matches(":disabled") ||
    input.webkitdirectory
  )
    return "attachment";
  const region = choosing ? section : selected?.section;
  const standalone =
    !form &&
    inputs().length === 1 &&
    input.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
    input.getClientRects().length > 0;
  const scope =
    form ??
    input.closest("dialog,[role=dialog]") ??
    ((picker || standalone || region || selected?.scope === document.body) && action.transfer === "immediate"
      ? document.body
      : null);
  if (!scope || (!form && !scope.contains(el))) return "attachment";
  const destination = () =>
    JSON.stringify([location.href, document.baseURI, form?.action, form?.method, form?.target, form?.enctype]);
  if (form && (URL.parse(form.action)?.origin !== origin || (form.target && form.target !== "_self")))
    return "destination";
  if (el.hasAttribute("formtarget") || el.hasAttribute("formaction") || el instanceof HTMLAnchorElement)
    return "destination";
  if (
    action.transfer === "form" &&
    (form?.method !== "post" ||
      form.enctype !== "multipart/form-data" ||
      !input.name ||
      el.hasAttribute("formmethod") ||
      el.hasAttribute("formenctype"))
  )
    return "attachment";
  if (action.step === "confirm" && (!(el instanceof HTMLButtonElement) || (el.type !== "button" && el.form)))
    return "attachment";
  if (
    action.transfer === "form" &&
    action.step === "submit" &&
    (!(el instanceof HTMLButtonElement || el instanceof HTMLInputElement) ||
      (el.type !== "submit" && el.type !== "button") ||
      el.form !== form)
  )
    return "attachment";
  const accepted = input.accept
    .toLowerCase()
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (
    accepted.length &&
    !accepted.some((rule) =>
      rule.startsWith(".")
        ? action.name.toLowerCase().endsWith(rule)
        : rule === action.mime || rule === `${action.mime.split("/")[0]}/*`,
    )
  )
    return "format";
  const identity = (node: Element) => {
    world.identities ??= new WeakMap();
    const ids = world.identities;
    if (!ids.has(node)) ids.set(node, crypto.randomUUID());
    return ids.get(node);
  };
  const field = () =>
    JSON.stringify([
      input.outerHTML,
      input.name,
      input.accept,
      input.disabled,
      input.matches(":disabled"),
      input.form && identity(input.form),
    ]);
  const formValues = (outside?: Element) =>
    JSON.stringify(
      [...scope.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("input,select,textarea")]
        .filter((node) => !outside?.contains(node))
        .map((node) => [node.name, node.value, node instanceof HTMLInputElement && node.checked]),
    );
  const title = (box: Element | null) =>
    box instanceof HTMLElement
      ? (box.ariaLabelledByElements ?? []).map(renderedText).join(" ").trim() || (box.getAttribute("aria-label") ?? "")
      : "";
  const sameStep = (record: Selection) =>
    title(dialog) === record.confirmedTitle &&
    (record.confirmControl === el ||
      (!!record.confirmDialog && record.confirmDialog === dialog) ||
      record.confirmed === control);
  const editedSinceConfirm = (record: Selection) =>
    !trusted &&
    record.confirmedValues !== undefined &&
    (record.confirmDialog && (!visible(record.confirmDialog) || title(record.confirmDialog) !== record.confirmedTitle)
      ? formValues(record.confirmDialog) !== record.confirmedOutside
      : formValues() !== record.confirmedValues);
  const feedback =
    (choosing ? undefined : selected?.feedback) ??
    (region && inputs().filter((node) => node.form === form).length > 1 ? region : scope);
  const matches = (record: Selection) =>
    record.input === input &&
    input.isConnected &&
    input.form === record.form &&
    scope === record.scope &&
    (!region || region.contains(input)) &&
    record.id === action.id &&
    record.transfer === action.transfer &&
    record.destination === destination() &&
    record.field === field() &&
    input.files?.length === 1 &&
    input.files[0] === record.file &&
    populated().length === 1 &&
    !record.submitted;
  const check = () => {
    if (choosing)
      return (world.selected && !world.selected.submitted && finishedBySite(world.selected) !== "uploaded") ||
        populated().length
        ? "attachment"
        : null;
    if (
      !selected ||
      !matches(selected) ||
      (selected.confirmed !== undefined && sameStep(selected)) ||
      editedSinceConfirm(selected) ||
      (action.step === "confirm" && selected.confirmed)
    )
      return "attachment";
    const result = ready(selected);
    return result === "selected" || result === "uploaded" ? null : result;
  };
  const problem = check();
  if (problem) return problem;
  return {
    snapshot: () => [
      action,
      identity(el),
      identity(scope),
      identity(input),
      field(),
      destination(),
      selected?.confirmed,
      check(),
    ],
    preview: (node: Element) =>
      !choosing &&
      node instanceof HTMLCanvasElement &&
      !!selected?.file.type.startsWith("image/") &&
      !selected.drawn.has(node),
    async prepare() {
      if (!choosing) return;
      const chunks = world.chunks;
      delete world.chunks;
      if (!chunks) return;
      const file = new File(chunks, action.name, { type: action.mime });
      const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
      if (
        file.size === action.size &&
        Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, "0")).join("") === action.digest
      )
        return file;
    },
    select(file: File) {
      const data = new DataTransfer();
      data.items.add(file);
      const record: Selection = {
        input,
        file,
        id: action.id,
        transfer: action.transfer,
        destination: destination(),
        form,
        scope,
        section: region,
        feedback,
        field: field(),
        initial: status(scope, feedback).messages.map(({ text }) => text),
        named: named(region ?? feedback, file),
        drawn: new WeakSet(pictures()),
      };
      world.selected = record;
      input.files = data.files;
      input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      input.addEventListener(
        "change",
        () => {
          record.failed = true;
        },
        { once: true },
      );
      return matches(record) || takenBySite(record) ? ready(record) : "lost";
    },
    consume() {
      if (!selected) throw new Error();
      if (action.step === "confirm") {
        selected.confirmed = control;
        selected.confirmControl = el;
        selected.confirmDialog = dialog ?? undefined;
        selected.confirmedValues = formValues();
        selected.confirmedOutside = formValues(dialog ?? undefined);
        selected.confirmedTitle = title(dialog);
      } else {
        selected.submitted = true;
        world.spent ??= new WeakMap();
        world.spent.set(selected.input, selected.file);
      }
    },
  };
}

import { sharedByEmployers } from "@chitti/core/jobSites.logic";
import type { Cdp } from "./cdp.ts";
import { type CodeHints, codePage } from "./codePage.logic.ts";
import { hostOf } from "./hosts.logic.ts";
import { passwordRules } from "./newPassword.logic.ts";

export type FieldName = "username" | "password" | "code";
export type StepField = FieldName | "repeat" | "submit";
export type LoginValues = Partial<Record<FieldName, string>>;
export type FillResult = "submitted" | "filled" | "changed" | "disabled" | "not held";
export type PageControl = { ref: string; host: string; kind: "field" | "button"; type: string; label: string };
export type PageFields = { controls: PageControl[]; text: string; settled: boolean; botCheck: boolean };
export type FoundControl = { sessionId: string | undefined; objectId: string; host: string; address: string };
export type FoundControls = Partial<Record<StepField, FoundControl>>;

export type DomNode = {
  backendNodeId: number;
  nodeName: string;
  attributes?: string[];
  children?: DomNode[];
  shadowRoots?: DomNode[];
  contentDocument?: DomNode;
};
type PageDocument = { sessionId: string | undefined; loaderId: string };

const FIELD_TYPES = ["text", "email", "tel", "number", "password"];
const CARD_FIELD_TYPES = [...FIELD_TYPES, "month", "select"];
const MAX_CONTROLS = 60;
const BOT_CHECK_FRAME =
  "recaptcha|hcaptcha|challenges\\.cloudflare|turnstile|arkoselabs|funcaptcha|captcha-delivery|px-captcha";
const BOT_CHECK_WORDS =
  /\bnot a robot\b|\b(?:verify|confirm|check(?:ing)?|make sure)\b[^.\n]{0,40}\b(?:you are|you're|you’re) (?:a )?human\b|\bsecurity check\b|\bpress (?:and|&) hold\b/i;

export async function followFrames(cdp: Cdp, signal: AbortSignal) {
  const sessions = new Set<string | undefined>([undefined]);
  const follow = (sessionId?: string) =>
    cdp.send(
      "Target.setAutoAttach",
      { autoAttach: true, waitForDebuggerOnStart: false, flatten: true },
      sessionId,
      signal,
    );
  cdp.on("Target.attachedToTarget", (event) => {
    if ((event.targetInfo as { type: string }).type !== "iframe") return;
    const sessionId = event.sessionId as string;
    sessions.add(sessionId);
    follow(sessionId).catch(() => {});
  });
  cdp.on("Target.detachedFromTarget", (event) => sessions.delete(event.sessionId as string));
  await follow();
  return async () => {
    const documents: PageDocument[] = [];
    for (const sessionId of [...sessions]) {
      try {
        const { frameTree } = await cdp.send<{ frameTree: { frame: { loaderId: string } } }>(
          "Page.getFrameTree",
          {},
          sessionId,
          signal,
        );
        documents.push({ sessionId, loaderId: frameTree.frame.loaderId.slice(0, 8) });
      } catch (error) {
        if (sessionId === undefined) throw error;
      }
    }
    return documents;
  };
}

function controlsIn(root: DomNode) {
  const found: DomNode[] = [];
  const visit = (node: DomNode) => {
    const attributes = node.attributes ?? [];
    const role = attributes[attributes.indexOf("role") + 1];
    if (["INPUT", "BUTTON", "SELECT"].includes(node.nodeName) || (attributes.includes("role") && role === "button"))
      found.push(node);
    for (const child of [...(node.children ?? []), ...(node.shadowRoots ?? [])]) visit(child);
    if (node.contentDocument) visit(node.contentDocument);
  };
  visit(root);
  return found;
}

function describeControl(this: HTMLElement, fieldTypes: string[]) {
  const page = this.ownerDocument.defaultView;
  if (
    !page ||
    !this.getClientRects().length ||
    this.closest("[inert]") ||
    !this.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
  )
    return null;
  const input = this.tagName === "INPUT" ? (this as HTMLInputElement) : null;
  const select = this.tagName === "SELECT" ? (this as HTMLSelectElement) : null;
  const button = !select && (!input || ["submit", "button", "image"].includes(input.type));
  const type = button ? "button" : select ? "select" : input!.type;
  if (!button && (!fieldTypes.includes(type) || (input ?? select)!.disabled || input?.readOnly)) return null;
  const labelledBy = (this.getAttribute("aria-labelledby") ?? "")
    .split(/\s+/)
    .map((id) => (id ? this.ownerDocument.getElementById(id)?.innerText : ""))
    .join(" ");
  const label = [
    input?.labels?.[0]?.innerText,
    [...(select?.labels?.[0]?.childNodes ?? [])]
      .filter((node) => !node.contains(select))
      .map((node) => node.textContent)
      .join(" "),
    button ? (input ? input.value : this.innerText) : "",
    this.getAttribute("aria-label"),
    labelledBy,
    input?.placeholder,
    this.title,
    (input ?? select)?.name,
    this.id,
  ].find((text) => text?.trim());
  return {
    host: page.location.hostname,
    kind: button ? ("button" as const) : ("field" as const),
    type,
    label: (label ?? "").replace(/\s+/g, " ").trim().slice(0, 80),
    text: button ? "" : this.ownerDocument.body.innerText.slice(0, 800),
    value: input && !button ? input.value : "",
  };
}

function lookForBotCheck(checks: string) {
  const inside = (root: Document | ShadowRoot): boolean =>
    [...root.querySelectorAll("*")].some((element) => {
      if (element.shadowRoot && inside(element.shadowRoot)) return true;
      if (element.tagName !== "IFRAME") return false;
      const { src } = element as HTMLIFrameElement;
      const { width, height } = element.getBoundingClientRect();
      return (
        new RegExp(checks, "i").test(src) &&
        !src.includes("size=invisible") &&
        width > 100 &&
        height > 40 &&
        element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
      );
    });
  return { frame: inside(document), words: `${document.title}\n${document.body?.innerText.slice(0, 4000) ?? ""}` };
}

function passwordHints(this: HTMLElement) {
  const field = this as HTMLInputElement;
  const form = field.form ?? this.closest("form, [role=dialog], main, section") ?? this.ownerDocument.body;
  const described = (this.getAttribute("aria-describedby") ?? "")
    .split(/\s+/)
    .map((id) => (id ? this.ownerDocument.getElementById(id)?.textContent : ""));
  return {
    text: [...described, field.title, field.placeholder, (form as HTMLElement).innerText].join("\n").slice(0, 6000),
    min: field.minLength,
    max: field.maxLength,
  };
}

function hideSecret(this: HTMLElement) {
  this.style.setProperty("-webkit-text-security", "disc", "important");
  this.setAttribute("autocomplete", `${this.getAttribute("autocomplete") ?? ""} one-time-code`.trim());
}

export function hideField(
  cdp: Cdp,
  { sessionId, objectId }: Pick<FoundControl, "sessionId" | "objectId">,
  signal: AbortSignal,
) {
  return readFrom(cdp, sessionId, objectId, hideSecret, [], signal);
}

async function readFields(
  cdp: Cdp,
  documentsOf: () => Promise<PageDocument[]>,
  fieldTypes: string[],
  signal: AbortSignal,
  typedSecrets: string[],
): Promise<PageFields> {
  const withoutSecrets = (text: string) => typedSecrets.reduce((kept, secret) => kept.replaceAll(secret, "••••"), text);
  const controls: PageControl[] = [];
  const texts = new Set<string>();
  let botCheck = false;
  const ready = await cdp.send<{ result: { value?: string } }>(
    "Runtime.evaluate",
    { expression: "document.readyState", returnByValue: true },
    undefined,
    signal,
  );
  for (const { sessionId, loaderId } of await documentsOf()) {
    const check = await cdp.send<{ result: { value?: { frame: boolean; words: string } } }>(
      "Runtime.evaluate",
      { expression: `(${lookForBotCheck})(${JSON.stringify(BOT_CHECK_FRAME)})`, returnByValue: true },
      sessionId,
      signal,
    );
    botCheck ||= check.result.value?.frame === true || BOT_CHECK_WORDS.test(check.result.value?.words ?? "");
    const { root } = await cdp.send<{ root: DomNode }>(
      "DOM.getDocument",
      { depth: -1, pierce: true },
      sessionId,
      signal,
    );
    for (const node of controlsIn(root).slice(0, 300)) {
      const seen = await objectFor(cdp, sessionId, node.backendNodeId, signal)
        .then(async (objectId) => {
          const control = await readFrom(cdp, sessionId, objectId, describeControl, [{ value: fieldTypes }], signal);
          if (control?.value && typedSecrets.some((secret) => secret.includes(control.value)))
            await hideField(cdp, { sessionId, objectId }, signal);
          return control;
        })
        .catch(() => null);
      if (!seen) continue;
      const { text, value: _value, ...control } = seen;
      controls.push({ ref: `${loaderId}-${node.backendNodeId}`, ...control, label: withoutSecrets(control.label) });
      if (text) texts.add(withoutSecrets(text));
      if (controls.length === MAX_CONTROLS) break;
    }
  }
  const hosts = new Set(controls.filter((control) => control.kind === "field").map((control) => control.host));
  const text = [...texts].join("\n").slice(0, 1600);
  return {
    controls: controls.filter((control) => hosts.has(control.host)),
    text,
    settled: ready.result.value !== "loading",
    botCheck,
  };
}

export async function objectFor(cdp: Cdp, sessionId: string | undefined, backendNodeId: number, signal: AbortSignal) {
  const { object } = await cdp.send<{ object: { objectId: string } }>(
    "DOM.resolveNode",
    { backendNodeId },
    sessionId,
    signal,
  );
  return object.objectId;
}

const withHelpers = (run: (...given: never[]) => unknown, ...helpers: ((...given: never[]) => unknown)[]) =>
  `function (...given) { ${helpers.join("; ")}; return (${run}).apply(this, given); }`;

export async function readFrom<T>(
  cdp: Cdp,
  sessionId: string | undefined,
  objectId: string,
  read: ((this: HTMLElement, ...args: never[]) => T) | string,
  args: { value: unknown }[],
  signal: AbortSignal,
) {
  const { result } = await cdp.send<{ result: { value?: T } }>(
    "Runtime.callFunctionOn",
    { objectId, functionDeclaration: read.toString(), arguments: args, returnByValue: true },
    sessionId,
    signal,
  );
  return result.value ?? null;
}

function securePage(this: HTMLElement) {
  const page = this.isConnected ? this.ownerDocument.defaultView : null;
  if (!page) return null;
  const { hostname, protocol, href } = page.location;
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(hostname) || hostname.endsWith(".localhost");
  return protocol === "https:" || (local && protocol === "http:") ? { host: hostname, address: href } : null;
}

async function findControl(
  cdp: Cdp,
  documentsOf: () => Promise<PageDocument[]>,
  ref: string,
  signal: AbortSignal,
): Promise<FoundControl | null> {
  const [loaderId, node] = ref.split("-");
  const document = (await documentsOf()).find((entry) => entry.loaderId === loaderId);
  if (!document || !/^\d+$/.test(node ?? "")) return null;
  try {
    const objectId = await objectFor(cdp, document.sessionId, Number(node), signal);
    const page = await readFrom(cdp, document.sessionId, objectId, securePage, [], signal);
    return page ? { sessionId: document.sessionId, objectId, ...page } : null;
  } catch {
    signal.throwIfAborted();
    return null;
  }
}

function codeBoxes(field: HTMLInputElement) {
  const { top } = field.getBoundingClientRect();
  const isBox = (input: HTMLInputElement) =>
    ["text", "tel", "number", "password"].includes(input.type) &&
    input.getClientRects().length > 0 &&
    Math.abs(input.getBoundingClientRect().top - top) < 4 &&
    (input.maxLength === 1 || input.offsetWidth < 90);
  for (let around = field.parentNode; around; around = around.parentNode) {
    const boxes = [...(around as ParentNode).querySelectorAll("input")].filter(isBox);
    if (boxes.length >= 4 && boxes.length <= 10 && boxes.includes(field)) return boxes;
  }
  return [field];
}

function codeHints(this: HTMLElement): CodeHints {
  const field = this as HTMLInputElement;
  const boxes = codeBoxes(field);
  let around: HTMLElement = field;
  while (around.parentElement && around.innerText.trim().length < 80) around = around.parentElement;
  const named = boxes.map((box) => `${box.getAttribute("aria-label") ?? ""} ${box.placeholder} ${box.title}`);
  return {
    boxes: boxes.length,
    maxLength: field.maxLength,
    pattern: field.pattern,
    inputMode: field.inputMode,
    type: field.type,
    near: [...named, around.innerText].join("\n").slice(0, 1500),
    title: this.ownerDocument.title,
  };
}

async function typeCode(boxes: HTMLInputElement[], code: string) {
  const pause = () => new Promise((resolve) => setTimeout(resolve, 30));
  const plain = (text: string) => text.replace(/[^A-Za-z0-9]/g, "").toLowerCase();
  const holds = (box: HTMLInputElement, text: string) => !box.isConnected || plain(box.value) === plain(text);
  const parts = boxes.length > 1 ? [...code.replace(/[\s-]/g, "")] : [code];
  if (parts.length !== boxes.length) return false;
  for (const [index, box] of boxes.entries()) {
    const part = parts[index]!;
    hideSecret.call(box);
    box.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box, part);
    box.dispatchEvent(new Event("input", { bubbles: true }));
    box.dispatchEvent(new Event("change", { bubbles: true }));
    await pause();
    if (holds(box, part)) continue;
    box.focus();
    box.select();
    box.ownerDocument.execCommand("insertText", false, part);
    await pause();
    if (!holds(box, part)) return false;
  }
  return boxes.some((box) => !box.isConnected) || boxes.every((box, index) => holds(box, parts[index]!));
}

async function typeLogin(
  host: string,
  values: LoginValues,
  username: HTMLInputElement | null,
  password: HTMLInputElement | null,
  repeat: HTMLInputElement | null,
  code: HTMLInputElement | null,
  submit: HTMLButtonElement | null,
) {
  const boxes = code ? codeBoxes(code) : [];
  const fields = [
    [username, values.username, false],
    [password, values.password, true],
    [repeat, values.password, true],
  ] as const;
  for (const [field, secret] of [
    ...fields.map(([field, , secret]) => [field, secret] as const),
    ...boxes.map((box) => [box, false] as const),
  ])
    if (
      field &&
      (field.ownerDocument.defaultView?.location.hostname !== host ||
        field.tagName !== "INPUT" ||
        !field.getClientRects().length ||
        !field.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) ||
        field.disabled ||
        field.readOnly ||
        (secret && field.type !== "password"))
    )
      return "changed";
  for (const [field, value, secret] of fields) {
    if (!field || value === undefined) continue;
    if (secret && field.form?.method === "get") field.form.method = "post";
    field.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.dispatchEvent(new Event("change", { bubbles: true }));
  }
  if (values.code !== undefined && !(await typeCode(boxes, values.code))) return "not held";
  if (!submit) return "filled";
  for (let wait = 0; wait < 20; wait++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    if (submit.matches(":disabled,[aria-disabled=true]")) continue;
    submit.click();
    return "submitted";
  }
  return "disabled";
}

async function fillFields(
  cdp: Cdp,
  host: string,
  values: LoginValues,
  found: FoundControls,
  signal: AbortSignal,
): Promise<FillResult> {
  const first = found.username ?? found.password ?? found.code;
  if (!first) return "changed";
  for (const field of [found.password, found.repeat, found.code]) if (field) await hideField(cdp, field, signal);
  const { result, exceptionDetails } = await cdp.send<{ result: { value?: FillResult }; exceptionDetails?: unknown }>(
    "Runtime.callFunctionOn",
    {
      objectId: first.objectId,
      functionDeclaration: withHelpers(typeLogin, hideSecret, codeBoxes, typeCode),
      arguments: [
        { value: host },
        { value: values },
        ...([found.username, found.password, found.repeat, found.code, found.submit] as const).map((control) =>
          control ? { objectId: control.objectId } : { value: null },
        ),
      ],
      awaitPromise: true,
      returnByValue: true,
    },
    first.sessionId,
  );
  if (exceptionDetails || !result.value) throw new Error("The sign-in step could not be confirmed.");
  return result.value;
}

export async function signInPage(cdp: Cdp, signal: AbortSignal) {
  const documentsOf = await followFrames(cdp, signal);
  const typedSecrets: string[] = [];
  return {
    async openedAt() {
      const { result } = await cdp.send<{ result: { value: number } }>(
        "Runtime.evaluate",
        { expression: "performance.timeOrigin", returnByValue: true },
        undefined,
        signal,
      );
      return result.value;
    },
    read: () => readFields(cdp, documentsOf, FIELD_TYPES, signal, typedSecrets),
    readCardForm: () => readFields(cdp, documentsOf, CARD_FIELD_TYPES, signal, typedSecrets),
    find: (ref: string) => findControl(cdp, documentsOf, ref, signal),
    async loadedAt() {
      const { frameTree } = await cdp.send<{ frameTree: { frame: { id: string } } }>(
        "Page.getFrameTree",
        {},
        undefined,
        signal,
      );
      const { executionContextId: contextId } = await cdp.send<{ executionContextId: number }>(
        "Page.createIsolatedWorld",
        { frameId: frameTree.frame.id, worldName: "chitti" },
        undefined,
        signal,
      );
      const { result } = await cdp.send<{ result: { value?: string } }>(
        "Runtime.evaluate",
        { expression: "performance.getEntriesByType('navigation')[0]?.name", contextId, returnByValue: true },
        undefined,
        signal,
      );
      return result.value ?? null;
    },
    async codePage({ sessionId, objectId, host, address }: FoundControl, ownHost: string) {
      const hints = await readFrom<CodeHints>(cdp, sessionId, objectId, withHelpers(codeHints, codeBoxes), [], signal);
      if (!hints) throw new Error("The code field is gone.");
      return codePage({ host, address, loadedAt: await this.loadedAt(), ownTab: host === ownHost }, hints);
    },
    async passwordRules({ sessionId, objectId }: FoundControl) {
      const hints = await readFrom(cdp, sessionId, objectId, passwordHints, [], signal);
      return passwordRules(hints ?? { text: "", min: -1, max: -1 });
    },
    async addresses({ address, host }: FoundControl) {
      if (!sharedByEmployers(host)) return [address];
      const { currentIndex, entries } = await cdp.send<{ currentIndex: number; entries: { url: string }[] }>(
        "Page.getNavigationHistory",
        {},
        undefined,
        signal,
      );
      const visited = entries.slice(0, currentIndex + 1).map(({ url }) => url);
      return [address, ...visited.reverse()];
    },
    async visited() {
      const { currentIndex, entries } = await cdp.send<{
        currentIndex: number;
        entries: { id: number; url: string }[];
      }>("Page.getNavigationHistory", {}, undefined, signal);
      return {
        host: hostOf(entries[currentIndex]?.url ?? "") ?? "",
        entries: entries.map(({ id, url }) => ({ id, host: hostOf(url) ?? "" })),
      };
    },
    async fill(host: string, values: LoginValues, found: FoundControls) {
      typedSecrets.push(...[values.password, values.code].filter((value) => value !== undefined));
      await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true }, undefined, signal);
      return fillFields(cdp, host, values, found, signal);
    },
  };
}

export type SignInPage = Awaited<ReturnType<typeof signInPage>>;

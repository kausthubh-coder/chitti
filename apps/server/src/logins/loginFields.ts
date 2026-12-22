import type { Cdp } from "./cdp.ts";

export type FieldName = "username" | "password" | "code";
export type LoginValues = Partial<Record<FieldName, string>>;
export type FillResult = "submitted" | "filled" | "changed" | "disabled";
export type PageControl = { ref: string; host: string; kind: "field" | "button"; type: string; label: string };
export type PageFields = { controls: PageControl[]; text: string; settled: boolean };
export type FoundControl = { sessionId: string | undefined; objectId: string; host: string };
export type FoundControls = Partial<Record<FieldName | "submit", FoundControl>>;

type DomNode = {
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

function hideSecret(this: HTMLElement) {
  this.style.setProperty("-webkit-text-security", "disc", "important");
  this.setAttribute("autocomplete", `${this.getAttribute("autocomplete") ?? ""} one-time-code`.trim());
}

export function hideField(cdp: Cdp, { sessionId, objectId }: Omit<FoundControl, "host">, signal: AbortSignal) {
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
  const ready = await cdp.send<{ result: { value?: string } }>(
    "Runtime.evaluate",
    { expression: "document.readyState", returnByValue: true },
    undefined,
    signal,
  );
  for (const { sessionId, loaderId } of await documentsOf()) {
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
  return {
    controls: controls.filter((control) => hosts.has(control.host)),
    text: [...texts].join("\n").slice(0, 1600),
    settled: ready.result.value !== "loading",
  };
}

async function objectFor(cdp: Cdp, sessionId: string | undefined, backendNodeId: number, signal: AbortSignal) {
  const { object } = await cdp.send<{ object: { objectId: string } }>(
    "DOM.resolveNode",
    { backendNodeId },
    sessionId,
    signal,
  );
  return object.objectId;
}

async function readFrom<T>(
  cdp: Cdp,
  sessionId: string | undefined,
  objectId: string,
  read: (this: HTMLElement, ...args: never[]) => T,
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

function secureHost(this: HTMLElement) {
  const page = this.isConnected ? this.ownerDocument.defaultView : null;
  if (!page) return null;
  const { hostname, protocol } = page.location;
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(hostname) || hostname.endsWith(".localhost");
  return protocol === "https:" || (local && protocol === "http:") ? hostname : null;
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
    const host = await readFrom(cdp, document.sessionId, objectId, secureHost, [], signal);
    return host ? { sessionId: document.sessionId, objectId, host } : null;
  } catch {
    signal.throwIfAborted();
    return null;
  }
}

async function typeLogin(
  host: string,
  values: LoginValues,
  username: HTMLInputElement | null,
  password: HTMLInputElement | null,
  code: HTMLInputElement | null,
  submit: HTMLButtonElement | null,
) {
  const fields = [
    [username, values.username, false],
    [password, values.password, true],
    [code, values.code, false],
  ] as const;
  for (const [field, , secret] of fields)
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
  for (const field of [found.password, found.code]) if (field) await hideField(cdp, field, signal);
  const { result, exceptionDetails } = await cdp.send<{ result: { value?: FillResult }; exceptionDetails?: unknown }>(
    "Runtime.callFunctionOn",
    {
      objectId: first.objectId,
      functionDeclaration: typeLogin.toString(),
      arguments: [
        { value: host },
        { value: values },
        ...([found.username, found.password, found.code, found.submit] as const).map((control) =>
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
    fill(host: string, values: LoginValues, found: FoundControls) {
      typedSecrets.push(...[values.password, values.code].filter((value) => value !== undefined));
      return fillFields(cdp, host, values, found, signal);
    },
  };
}

export type SignInPage = Awaited<ReturnType<typeof signInPage>>;

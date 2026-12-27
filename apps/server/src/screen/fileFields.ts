import type { Cdp } from "../logins/cdp.ts";
import { type DomNode, followFrames, objectFor, readFrom } from "../logins/loginFields.ts";

type TreeNode = DomNode & { nodeValue?: string; shadowRootType?: string };
type Control = { sessionId: string | undefined; backendNodeId: number };
type Described = {
  file: boolean;
  label: string;
  near: string;
  host: string;
  accept: string;
  multiple: boolean;
  holds: string[];
};
export type FileControl = Described & { ref: string };
export type FoundFileControl = Described & Control & { objectId: string };
export type Attached = { result: "attached"; holds: string[] } | { result: "no-chooser" | "no-field" | "one-file" };

const MAX_LOOKED_AT = 400;
const MAX_BUTTONS = 40;
const CHOOSER_WAIT_MS = 5000;
const PRESSED_ROLES = ["button", "menuitem", "link", "option"];
const ABOUT_FILES = /attach|upload|browse|choose|select|file|resume|résumé|\bcv\b|photo|image|document|import|drop/i;
const REF = /^([0-9A-F]+)-(\d+)$/i;

const attribute = ({ attributes = [] }: TreeNode, name: string) => {
  const at = attributes.findIndex((entry, index) => index % 2 === 0 && entry.toLowerCase() === name);
  return at < 0 ? null : attributes[at + 1]!;
};
const isFileField = (node: TreeNode) => node.nodeName === "INPUT" && attribute(node, "type")?.toLowerCase() === "file";

function isPressed(node: TreeNode) {
  if (node.nodeName === "INPUT")
    return ["button", "submit", "image"].includes(attribute(node, "type")?.toLowerCase() ?? "");
  if (node.nodeName === "A") return /^(#|javascript:|$)/i.test(attribute(node, "href") ?? "");
  return (
    node.nodeName === "BUTTON" ||
    PRESSED_ROLES.includes(attribute(node, "role") ?? "") ||
    attribute(node, "onclick") !== null ||
    attribute(node, "tabindex") !== null
  );
}

function walk(root: TreeNode, visit: (node: TreeNode, parent: TreeNode | null) => void) {
  const go = (node: TreeNode, parent: TreeNode | null) => {
    if (node.shadowRootType === "user-agent") return;
    visit(node, parent);
    for (const child of [...(node.children ?? []), ...(node.shadowRoots ?? [])] as TreeNode[]) go(child, node);
    if (node.contentDocument) go(node.contentDocument, null);
  };
  go(root, null);
}

const plain = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();

function wearing(root: TreeNode, words: string) {
  const wanted = plain(words);
  const exact = new Set<TreeNode>();
  const partly = new Set<TreeNode>();
  walk(root, (node, parent) => {
    const own = node.nodeName === "#text" ? parent : node;
    if (!own || ["SCRIPT", "STYLE", "TITLE"].includes(own.nodeName)) return;
    const texts =
      node.nodeName === "#text"
        ? [node.nodeValue]
        : ["aria-label", "title", "alt", "value", "data-tooltip"].map((name) => attribute(node, name));
    for (const text of texts.map((entry) => plain(entry ?? ""))) {
      if (text === wanted) exact.add(own);
      else if (text.includes(wanted)) partly.add(own);
    }
  });
  return { exact: [...exact], partly: [...partly] };
}

function describe(this: HTMLElement): Omit<FileControl, "ref"> | null {
  const page = this.ownerDocument.defaultView;
  if (!page) return null;
  const field = this.matches("input[type=file]") ? (this as HTMLInputElement) : null;
  if (field ? field.disabled : !this.getClientRects().length || !this.checkVisibility({ checkVisibilityCSS: true }))
    return null;
  const short = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
  const shownIn = (root: Node) => {
    const texts = this.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let shown = "";
    while (shown.length < 400 && texts.nextNode())
      if (texts.currentNode.parentElement?.checkVisibility()) shown += ` ${texts.currentNode.nodeValue}`;
    return shown;
  };
  const labelledBy = (this.getAttribute("aria-labelledby") ?? "")
    .split(/\s+/)
    .map((id) => (id ? this.ownerDocument.getElementById(id)?.textContent : ""))
    .join(" ");
  const label =
    [
      field?.labels?.[0]?.textContent,
      this.getAttribute("aria-label"),
      labelledBy,
      field ? "" : this.textContent,
      this.title,
      field ? "" : this.getAttribute("value"),
      this.querySelector("img")?.alt,
      this.getAttribute("name"),
      this.id,
    ]
      .map(short)
      .find(Boolean) ?? "";
  let near = "";
  for (let around: Node | null = this.parentNode; around && !near; around = around.parentNode) {
    if (around instanceof ShadowRoot) around = around.host;
    const text = short(shownIn(around));
    if (text.length > label.length + 2) near = text;
  }
  return {
    file: !!field,
    label,
    near,
    host: page.location.hostname,
    accept: field?.accept.slice(0, 80) ?? "",
    multiple: field?.multiple ?? false,
    holds: [...(field?.files ?? [])].map(({ name }) => name),
  };
}

function press(this: HTMLElement) {
  this.scrollIntoView({ block: "center", behavior: "instant" });
  const { x, y, width, height } = this.getBoundingClientRect();
  const at = {
    bubbles: true,
    cancelable: true,
    composed: true,
    view: this.ownerDocument.defaultView,
    clientX: x + width / 2,
    clientY: y + height / 2,
    button: 0,
  };
  const pointer = { ...at, pointerId: 1, pointerType: "mouse", isPrimary: true };
  this.dispatchEvent(new PointerEvent("pointerdown", { ...pointer, buttons: 1 }));
  this.dispatchEvent(new MouseEvent("mousedown", { ...at, buttons: 1 }));
  this.dispatchEvent(new PointerEvent("pointerup", pointer));
  this.dispatchEvent(new MouseEvent("mouseup", at));
  this.click();
}

function namesHeld(this: HTMLElement) {
  return [...((this as HTMLInputElement).files ?? [])].map(({ name }) => name);
}

export async function filePage(cdp: Cdp, signal: AbortSignal) {
  const documentsOf = await followFrames(cdp, signal);

  async function lookAt(sessionId: string | undefined, loaderId: string, backendNodeId: number) {
    try {
      const objectId = await objectFor(cdp, sessionId, backendNodeId, signal);
      const seen = await readFrom(cdp, sessionId, objectId, describe, [], signal);
      return seen && { ...seen, ref: `${loaderId}-${backendNodeId}`, sessionId, backendNodeId, objectId };
    } catch {
      signal.throwIfAborted();
      return null;
    }
  }

  async function treeOf(sessionId: string | undefined) {
    const { root } = await cdp.send<{ root: TreeNode }>(
      "DOM.getDocument",
      { depth: -1, pierce: true },
      sessionId,
      signal,
    );
    return root;
  }

  async function chooserFrom(control: FoundFileControl) {
    const opened = Promise.withResolvers<{ sessionId?: string; backendNodeId?: number; mode: string } | null>();
    const stop = cdp.on("Page.fileChooserOpened", (event, sessionId) =>
      opened.resolve({ ...(event as { backendNodeId?: number; mode: string }), sessionId }),
    );
    const timer = setTimeout(() => opened.resolve(null), CHOOSER_WAIT_MS);
    try {
      for (const { sessionId } of await documentsOf()) {
        await cdp.send("Page.enable", {}, sessionId, signal);
        await cdp.send("Page.setInterceptFileChooserDialog", { enabled: true }, sessionId, signal);
      }
      cdp
        .send(
          "Runtime.callFunctionOn",
          { objectId: control.objectId, functionDeclaration: press.toString(), userGesture: true },
          control.sessionId,
          signal,
        )
        .catch(() => {});
      return await opened.promise;
    } finally {
      clearTimeout(timer);
      stop();
    }
  }

  return {
    async list(): Promise<{ fields: FileControl[]; buttons: FileControl[]; more: number }> {
      const fields: FileControl[] = [];
      const buttons: FileControl[] = [];
      for (const { sessionId, loaderId } of await documentsOf()) {
        const nodes: TreeNode[] = [];
        walk(await treeOf(sessionId), (node) => {
          if (isFileField(node) || isPressed(node)) nodes.push(node);
        });
        nodes.sort((a, b) => Number(isFileField(b)) - Number(isFileField(a)));
        for (const { backendNodeId } of nodes.slice(0, MAX_LOOKED_AT)) {
          const seen = await lookAt(sessionId, loaderId, backendNodeId);
          if (seen) (seen.file ? fields : buttons).push(seen);
        }
      }
      const isLikely = (control: FileControl) => ABOUT_FILES.test(control.label);
      buttons.sort((a, b) => Number(isLikely(b)) - Number(isLikely(a)));
      const shown = (fields.length ? buttons.filter(isLikely) : buttons).slice(0, MAX_BUTTONS);
      return { fields, buttons: shown, more: buttons.length - shown.length };
    },

    async find(field: string): Promise<FoundFileControl[]> {
      const [, loaderId, node] = REF.exec(field) ?? [];
      const documents = await documentsOf();
      if (loaderId) {
        const document = documents.find((entry) => entry.loaderId === loaderId);
        const seen = document && (await lookAt(document.sessionId, loaderId, Number(node)));
        return seen ? [seen] : [];
      }
      const exact: FoundFileControl[] = [];
      const partly: FoundFileControl[] = [];
      for (const { sessionId, loaderId } of documents) {
        const matches = wearing(await treeOf(sessionId), field);
        for (const [nodes, found] of [
          [matches.exact, exact],
          [matches.partly, partly],
        ] as const)
          for (const { backendNodeId } of nodes.slice(0, MAX_BUTTONS)) {
            const seen = await lookAt(sessionId, loaderId, backendNodeId);
            if (seen) found.push(seen);
          }
      }
      return exact.length ? exact : partly;
    },

    async attach(control: FoundFileControl, files: string[]): Promise<Attached> {
      let target: Control = control;
      let { multiple } = control;
      if (!control.file) {
        const chooser = await chooserFrom(control);
        if (!chooser) return { result: "no-chooser" };
        if (!chooser.backendNodeId) return { result: "no-field" };
        target = { sessionId: chooser.sessionId, backendNodeId: chooser.backendNodeId };
        multiple = chooser.mode === "selectMultiple";
      }
      if (files.length > 1 && !multiple) return { result: "one-file" };
      const { sessionId, backendNodeId } = target;
      const objectId = await objectFor(cdp, sessionId, backendNodeId, signal);
      await cdp.send("DOM.setFileInputFiles", { backendNodeId, files }, sessionId, signal);
      const holds = await readFrom(cdp, sessionId, objectId, namesHeld, [], signal).catch(() => null);
      return { result: "attached", holds: holds ?? [] };
    },
  };
}

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chittiChrome } from "../logins/chittiChrome.ts";
import { keysShown } from "../logins/keyPage.ts";
import { browserProfile } from "./browsers.logic.ts";
import { createBrowsers } from "./browsers.ts";

const CARD = "4242 4242 4242 4242";
const KEY = `${"AIza"}SyTestOnly-never-real_0123456789abc`;
const pages: Record<string, string> = {
  "/key": `<table><tr><td>Chitti</td><td>${KEY}</td></tr></table>`,
  "/light": `<input id=secret name=cardnumber value="${CARD}"><input id=plain name=city value=Boston>`,
  "/frame": `<iframe src="/light" width=600 height=200></iframe>`,
  "/open": `<pay-card></pay-card><script>customElements.define("pay-card", class extends HTMLElement {
    constructor() { super(); this.attachShadow({ mode: "open" }).innerHTML = '<input id=secret autocomplete=cc-number value="${CARD}"><input id=plain name=city value=Boston>'; }
  })</script>`,
  "/closed": `<div id=outer></div><script>
    const inner = document.createElement("div");
    outer.attachShadow({ mode: "closed" }).append(inner);
    inner.attachShadow({ mode: "closed" }).innerHTML = '<input id=secret autocomplete=one-time-code value="${CARD}"><input id=plain name=city value=Boston>';
  </script>`,
  "/late": `<pay-card></pay-card><script>setTimeout(() => {
    const script = document.createElement("script");
    script.src = "/late.js";
    document.head.append(script);
  }, 300)</script>`,
  "/typed": `<div id=host></div><script>setTimeout(() => {
    const root = host.attachShadow({ mode: "closed" });
    root.innerHTML = '<input id=secret name=cvc><input id=plain name=city value=Boston>';
    root.getElementById("secret").focus();
    root.getElementById("secret").value = "123";
  }, 300)</script>`,
  "/restyled": `<input id=secret name=cardnumber value="${CARD}"><input id=plain name=city value=Boston><script>
    setTimeout(() => secret.setAttribute("style", "border:1px solid red"), 300)</script>`,
};
const site = Bun.serve({
  port: 0,
  fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/late.js")
      return new Response(
        `customElements.define("pay-card", class extends HTMLElement {
          connectedCallback() { this.attachShadow({ mode: "open" }).innerHTML = '<input id=secret name=cardnumber value="${CARD}"><input id=plain name=city value=Boston>'; }
        })`,
        { headers: { "content-type": "text/javascript" } },
      );
    return new Response(
      `<!doctype html><title>${pathname}</title><style>input{font:28px system-ui}</style>${pages[pathname] ?? ""}`,
      {
        headers: { "content-type": "text/html" },
      },
    );
  },
});
const base = `http://127.0.0.1:${site.port}`;

type Chrome = Awaited<ReturnType<ReturnType<typeof createBrowsers>["chromeFor"]>>;
type Node = {
  nodeId: number;
  attributes?: string[];
  children?: Node[];
  shadowRoots?: Node[];
  contentDocument?: Node;
};

async function look(chrome: Chrome, path: string, shot?: string) {
  const target = (await chrome.pages()).find((page) => page.url === `${base}${path}`);
  if (!target) throw new Error(`No tab on ${path}`);
  const cdp = await chrome.connect(target);
  try {
    await cdp.send("DOM.enable");
    await cdp.send("CSS.enable");
    const { root } = await cdp.send<{ root: Node }>("DOM.getDocument", { depth: -1, pierce: true });
    const found: Record<string, { nodeId: number; attributes: string[] }> = {};
    const visit = (node: Node) => {
      const id = node.attributes?.[node.attributes.indexOf("id") + 1];
      if (id === "secret" || id === "plain") found[id] = { nodeId: node.nodeId, attributes: node.attributes! };
      for (const child of [...(node.children ?? []), ...(node.shadowRoots ?? [])]) visit(child);
      if (node.contentDocument) visit(node.contentDocument);
    };
    visit(root);
    const hidden = async (id: string) => {
      const { computedStyle } = await cdp.send<{ computedStyle: { name: string; value: string }[] }>(
        "CSS.getComputedStyleForNode",
        { nodeId: found[id]!.nodeId },
      );
      return computedStyle.find(({ name }) => name === "-webkit-text-security")?.value === "disc";
    };
    const { object } = await cdp.send<{ object: { objectId: string } }>("DOM.resolveNode", {
      nodeId: found.secret!.nodeId,
    });
    const { result } = await cdp.send<{ result: { value: string } }>("Runtime.callFunctionOn", {
      objectId: object.objectId,
      functionDeclaration: "function () { return this.value }",
      returnByValue: true,
    });
    if (shot) {
      const { data } = await cdp.send<{ data: string }>("Page.captureScreenshot", { format: "png" });
      await writeFile(shot, Buffer.from(data, "base64"));
    }
    return {
      secretHidden: await hidden("secret"),
      markedForCodex: /one-time-code/.test(found.secret!.attributes.join(" ")),
      plainHidden: await hidden("plain"),
      value: result.value,
    };
  } finally {
    cdp.close();
  }
}

let failed = 0;
function check(ok: unknown, label: string) {
  console.log(`${ok ? "ok" : "FAILED"}: ${label}`);
  if (!ok) failed++;
}

const home = await mkdtemp(join(tmpdir(), "chitti-mask-"));
const shots = process.env.MASK_SHOTS;
const before = chittiChrome({ profileDir: browserProfile(home, "school"), headless: true });
await before.launch();
await before.open(`${base}/light?open`);
await before.open(`${base}/open?open`);
await before.open(`${base}/key`);
await Bun.sleep(1000);
{
  const tab = (await before.pages()).find((page) => page.url.endsWith("/light?open"))!;
  const cdp = await before.connect(tab);
  await cdp.send("Runtime.evaluate", { expression: 'secret.value = "4000 0000 0000 0002"' });
  cdp.close();
}
const browsers = createBrowsers({ home, headless: true });
try {
  const chrome = await browsers.chromeFor("school");
  check(chrome.pid === before.pid, "Chitti adopts the Chrome that was already running");
  const kept = await look(chrome, "/light?open", shots && join(shots, "mask-open-tab.png"));
  check(kept.secretHidden && kept.markedForCodex, "a card field in a tab that was already open is hidden");
  check(kept.value === "4000 0000 0000 0002", "that tab keeps the form he had half filled");
  check((await look(chrome, "/open?open")).secretHidden, "a web component in a tab that was already open is hidden");
  for (let restart = 1; restart <= 3; restart++) {
    const next = createBrowsers({ home, headless: true });
    const started = Date.now();
    const adopted = await next.chromeFor("school");
    check(
      adopted.pid === before.pid && Date.now() - started < 5000,
      `after restart ${restart} Chitti hides fields again without getting stuck`,
    );
    const keyTab = (await adopted.pages()).find((page) => page.url.endsWith("/key"))!;
    const cdp = await adopted.connect(keyTab);
    const shown = await keysShown(cdp, ["127.0.0.1"], AbortSignal.timeout(5000));
    cdp.close();
    check(
      shown.length === 1 && shown[0]!.value === KEY && !(await adopted.textOf(keyTab)).includes(KEY),
      "and a key on an open page stays hidden, and Chitti can still read it",
    );
    const again = await look(adopted, "/light?open");
    check(again.secretHidden && again.value === "4000 0000 0000 0002", "and the card field stays hidden and filled");
    await next.close(["school"]);
  }
  for (const path of Object.keys(pages).filter((path) => path !== "/key")) {
    await chrome.open(`${base}${path}`);
    await Bun.sleep(900);
    const seen = await look(chrome, path, shots && join(shots, `mask${path.replace("/", "-")}.png`));
    check(seen.secretHidden && seen.markedForCodex, `${path}: the secret field is hidden`);
    check(!seen.plainHidden, `${path}: the city next to it stays readable`);
  }
} finally {
  await browsers.close();
  site.stop(true);
  await rm(home, { recursive: true, force: true });
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);

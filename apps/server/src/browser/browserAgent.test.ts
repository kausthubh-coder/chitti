import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type BrowserContext, chromium, type Page } from "playwright-core";
import { BrowserAgent } from "./browserAgent.ts";
import { chromeTabs } from "./chromeTabs.ts";
import { createDownloads } from "./downloads.ts";
import type { Action, ToolName } from "./tools.ts";

let folder: string;
let context: BrowserContext;
let nextSite = 0;
const sites = new Map<string, Record<string, string>>();
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch(request) {
    const { pathname, host } = new URL(request.url);
    const [, site = "", ...rest] = pathname.split("/");
    if (rest[0] === "stock.csv")
      return new Response("part,stock", { headers: { "content-disposition": "attachment; filename=stock.csv" } });
    const html = sites.get(site)?.[`/${rest.join("/")}`]?.replaceAll("OTHER", host.replace("127.0.0.1", "localhost"));
    return new Response(`<!doctype html>${html ?? "Missing"}`, {
      status: html === undefined ? 404 : 200,
      headers: { "content-type": "text/html" },
    });
  },
});

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "chitti-browser-agent-"));
  context = await chromium.launchPersistentContext(join(folder, "profile"), {
    channel: "chrome",
    headless: true,
    args: ["--remote-debugging-port=0"],
  });
  context.on("dialog", () => {});
}, 60_000);
afterAll(async () => {
  await context?.close();
  await server.stop(true);
  await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}, 60_000);

type Reply = { content: { type: string; text?: string; data?: string }[]; isError?: boolean };

async function setup(
  body: string | Record<string, string>,
  { allow = true, ...limits }: { allow?: boolean; settleMs?: number; checkMs?: number } = {},
) {
  const name = `s${++nextSite}`;
  sites.set(name, typeof body === "string" ? { "/": body } : body);
  const asked: string[] = [];
  const chrome = chromeTabs(join(folder, "profile"));
  const downloads = createDownloads(chrome, folder, async (origin) => {
    asked.push(origin);
    return allow;
  });
  const agent = new BrowserAgent(chrome, downloads, folder, limits);
  const call = async (tool: ToolName, args: object = {}, signal?: AbortSignal) => {
    const reply = (await agent.call(tool, args, signal)) as Reply;
    return { ...reply, text: reply.content.map(({ text }) => text ?? "").join("\n") };
  };
  const url = `${server.url}${name}/`;
  const opened = (await call("browser_open", { url })).text;
  const page = context.pages().findLast((candidate) => candidate.url() === url)!;
  return {
    asked,
    call,
    chrome,
    opened,
    page,
    url,
    act: async (...actions: Action[]) => (await call("browser_act", { actions })).text,
    snapshot: async (options: object = {}) => (await call("browser_snapshot", options)).text,
    run: async (code: string) => (await call("browser_run", { code })).text,
    async [Symbol.asyncDispose]() {
      await chrome.disconnect();
      await Promise.all(
        context
          .pages()
          .slice(1)
          .map((open) => open.close().catch(() => {})),
      );
    },
  };
}

function ref(snapshot: string, name: string) {
  const id = snapshot.match(new RegExp(`(e\\d+) \\w+ "${name}"`))?.[1];
  if (!id) throw new Error(`Missing ${name} in ${snapshot}`);
  return id;
}
const value = (page: Page, selector: string) => page.locator(selector).inputValue();

test("keeps refs for unchanged elements and rejects ones that were replaced", async () => {
  await using app = await setup(`<h1>Preferences</h1><input aria-label="Name"><button>Replace</button>
    <button onclick="this.remove()">Archive</button>
    <script>document.querySelector("button").onclick=()=>{
      const b=document.querySelectorAll("button")[1]; b.replaceWith(b.cloneNode(true))
    }</script>`);
  const archive = ref(app.opened, "Archive");
  const name = ref(app.opened, "Name");
  const result = await app.act(
    { type: "fill", ref: name, text: "Sam Rivera" },
    { type: "click", ref: ref(app.opened, "Replace") },
    { type: "click", ref: archive },
    { type: "fill", ref: name, text: "Wrong" },
  );
  expect(result).toContain(`stopped at click ${archive}. 1 later action not run. Stale ref`);
  expect(await value(app.page, "input")).toBe("Sam Rivera");
  const second = await app.snapshot();
  expect(ref(second, "Name")).toBe(name);
  expect(ref(second, "Archive")).not.toBe(archive);
});

test("works inside shadow roots and frames, shows ordinary values and hides secret ones", async () => {
  await using app = await setup({
    "/": `<input type=password aria-label="Password" value="hunter2"><input aria-label="Verification code" autocomplete="one-time-code" value="991122">
      <input aria-label="Laptop model" value="Air 13"><input name="cardNumber" value="4111">
      <iframe src="same"></iframe><iframe src="http://OTHER/s${nextSite + 1}/away"></iframe>
      <div id=host></div><script>host.attachShadow({mode:"open"}).innerHTML='<button onclick="this.textContent=123">Show</button>'</script>`,
    "/same": '<input aria-label="Same">',
    "/away": '<input aria-label="Other">',
  });
  const snap = await app.snapshot({ mode: "full" });
  for (const secret of ["hunter2", "991122", "4111"]) expect(snap).not.toContain(secret);
  expect(snap.match(/filled/g)).toHaveLength(3);
  expect(snap).toContain('textbox "Laptop model" = "Air 13"');
  const reply = await app.act(
    { type: "fill", ref: ref(snap, "Same"), text: "A" },
    { type: "fill", ref: ref(snap, "Other"), text: "B" },
    { type: "fill", ref: ref(snap, "Password"), text: "typed-by-bot" },
    { type: "click", ref: ref(snap, "Show") },
  );
  expect(reply).toContain('button "123"');
  expect(reply).toContain('textbox "Other" = "B"');
  expect(reply).not.toContain("typed-by-bot");
  expect(await value(app.page, "[type=password]")).toBe("typed-by-bot");
  expect(await app.page.frame({ url: /same/ })?.locator("input").inputValue()).toBe("A");
  expect(await app.page.frame({ url: /away/ })?.locator("input").inputValue()).toBe("B");
});

test("one batch opens a site-made dropdown, waits for its options and picks one by name", async () => {
  await using app = await setup(`<div id=box style="cursor:pointer">Delivery window</div><p id=said>Not set</p>
    <button disabled id=go onclick="said.textContent='Booked '+box.textContent">Book</button>
    <script>box.addEventListener("click",()=>setTimeout(()=>{
      const list=document.body.appendChild(document.createElement("div"));
      for(const t of ["Morning","Evening","Evening express"]){const o=list.appendChild(document.createElement("div"));
        o.textContent=t;o.style.cursor="pointer";o.onclick=()=>{box.textContent=t;list.remove();setTimeout(()=>go.disabled=false,200)}}
    },300))</script>`);
  expect(
    await app.act({ type: "select", name: "Delivery window", text: "evening" }, { type: "click", name: "Book" }),
  ).toContain('"Booked Evening"');
});

test("a menu that closes when its page loses focus stays open between calls, in a tab behind another", async () => {
  await using app = await setup(`<button onclick="menu.hidden=false">Menu</button><div id=menu hidden>
    <button onclick="document.title='Picked'">Rename</button></div>
    <script>addEventListener("blur",()=>menu.hidden=true);document.addEventListener("visibilitychange",()=>menu.hidden=true)</script>`);
  await context.newPage();
  await app.act({ type: "click", name: "Menu" });
  await app.act({ type: "click", name: "Rename" });
  expect(await app.page.title()).toBe("Picked");
});

test("says what covers a target, then carries on once it is closed", async () => {
  await using app = await setup(`<button onclick="this.textContent='Started'">Start</button>
    <div role=dialog aria-label="Cookie choices" style="position:fixed;inset:0;background:#fff">
    <button onclick="this.parentNode.remove()">Reject</button></div>`);
  expect(await app.act({ type: "click", name: "Start" })).toMatch(
    /Covered by dialog "Cookie choices"\. Close or answer that first, with e\d+ button "Reject"\./,
  );
  expect(await app.act({ type: "click", name: "Reject" }, { type: "click", name: "Start" })).toContain('"Started"');
});

test("says when a reply is the whole page, and never when something is missing", async () => {
  const whole = "All text and controls on this page:";
  await using app = await setup({
    "/": `<h1>Billing</h1><p>One switch.</p><a href="#save">Jump</a><button id=save>Save</button><a href="long">Archive</a>`,
    "/long": `<h1>Archive</h1>${"<p>A long line about the garden shed.</p>".repeat(200)}<button>Next</button>`,
  });
  expect(app.opened).toContain(`${whole}\n<page`);
  expect(await app.snapshot({ mode: "interactive" })).not.toContain(whole);
  expect(await app.snapshot({ within: ref(app.opened, "Save") })).not.toContain(whole);
  const jump = await app.act({ type: "click", name: "Jump" });
  expect(jump).toContain("#save");
  expect(jump).toContain("Nothing visible changed.");
  expect(await app.act({ type: "click", name: "Archive" })).not.toContain(whole);
  expect(await app.snapshot({ mode: "full" })).not.toContain(whole);
});

test("follows a new tab, answers a dialog, uploads a file by path and saves a download", async () => {
  await using app = await setup({
    "/": `<a href="receipt" target=_blank>Receipt</a><button onclick="if(confirm('Archive?'))this.textContent='Archived'">Archive</button>
      <label style="cursor:pointer">Attach CV<input type=file hidden onchange="this.files[0].text().then(t=>out.textContent=t)"></label><p id=out></p>
      <a href="stock.csv">Export</a>`,
    "/receipt": "<title>Receipt 7</title><button>Mark reviewed</button>",
  });
  await writeFile(join(folder, "cv.txt"), "Portfolio");
  expect(await app.act({ type: "click", name: "Archive" })).toContain('dialog confirm "Archive?"');
  expect(await app.act({ type: "dialog", accept: true })).toContain('button "Archived"');
  expect(await app.act({ type: "upload", name: "Attach CV", files: ["cv.txt"] })).toContain('"Portfolio"');
  expect(await app.act({ type: "upload", name: "Attach CV", files: ["gone.txt"] })).toContain("There is no file at");
  const saved = join(folder, "downloads", "stock.csv");
  expect(await app.act({ type: "click", name: "Export" })).toContain(`Downloaded "stock.csv" to ${saved}`);
  expect(await readFile(saved, "utf8")).toBe("part,stock");
  expect((await app.call("browser_open", { url: `${app.url}stock.csv` })).text).toContain("stock (2).csv");
  expect(app.asked).toEqual([server.url.origin, server.url.origin]);
  const opened = await app.act({ type: "click", name: "Receipt" });
  expect(opened).toMatch(/opened t\d+, now current/);
  expect(opened).toContain('button "Mark reviewed"');
});

const pickerPage = `<button onclick="pick()">Add video</button><button onclick="later()">Add later</button>
  <button>Plain</button><p id=state>Ready</p><p id=seen></p>
  <script>
    const input = document.createElement("input");
    input.type = "file";
    input.oncancel = () => {
      seen.textContent += " cancel";
      state.textContent = "Ready";
    };
    input.onchange = () => {
      seen.textContent += " change";
      input.files[0].text().then((text) => (state.textContent = "Attached " + text));
    };
    function pick() {
      state.textContent = "Loading";
      input.click();
    }
    function later() {
      state.textContent = "Loading";
      setTimeout(() => input.click(), 400);
    }
  </script>`;
const closedPicker = "That opened a file picker, and Chitti closed it. To attach a file, use upload with the same ref.";

test("a click that opens a file picker closes it, so the page stops waiting and says so", async () => {
  await using app = await setup(pickerPage);
  expect(await app.act({ type: "click", name: "Add video" })).toContain(closedPicker);
  expect(await app.page.textContent("#state")).toBe("Ready");
  await app.act({ type: "click", name: "Add later" });
  await app.page.waitForFunction(() => document.querySelector("#state")?.textContent === "Ready");
  expect(await app.act({ type: "click", name: "Plain" })).toContain(closedPicker);
  expect(await app.act({ type: "click", name: "Plain" })).not.toContain(closedPicker);
});

test("upload fills the picker its click opens, without a cancel first, again and again", async () => {
  await using app = await setup(pickerPage);
  await writeFile(join(folder, "clip.txt"), "walkthrough");
  await writeFile(join(folder, "take2.txt"), "second take");
  await app.act({ type: "click", name: "Add video" });
  await app.page.evaluate(() => {
    document.querySelector("#seen")!.textContent = "";
  });
  const first = await app.act({ type: "upload", name: "Add video", files: ["clip.txt"] });
  expect(first).toContain("Attached walkthrough");
  expect(first).not.toContain(closedPicker);
  expect(await app.page.textContent("#seen")).toBe(" change");
  expect(await app.act({ type: "upload", name: "Add later", files: ["take2.txt"] })).toContain("Attached second take");
  expect(await app.page.textContent("#seen")).toBe(" change change");
});

test("upload on a control that opens no picker says so and leaves pickers closing", async () => {
  await using app = await setup(pickerPage);
  await writeFile(join(folder, "clip.txt"), "walkthrough");
  expect(await app.act({ type: "upload", name: "Plain", files: ["clip.txt"] })).toContain(
    "That did not open a file picker.",
  );
  expect(await app.act({ type: "click", name: "Add video" })).toContain(closedPicker);
  expect(await app.page.textContent("#state")).toBe("Ready");
}, 15_000);

test("a download he doesn't allow leaves nothing behind", async () => {
  await using app = await setup({ "/": '<a href="stock.csv">Export</a>' }, { allow: false });
  const saved = async () =>
    (await readdir(join(folder, "downloads")).catch(() => [])).filter((name) => name !== ".arriving");
  const before = await saved();
  expect(await app.act({ type: "click", name: "Export" })).toContain('Download of "stock.csv" was not allowed');
  await Bun.sleep(200);
  expect(await saved()).toEqual(before);
  expect(await readdir(join(folder, "downloads", ".arriving"))).toEqual([]);
});

test("a dialog answered elsewhere no longer blocks the tab", async () => {
  await using app = await setup(`<button onclick="alert('Saved');this.textContent='Done'">Save</button>`);
  const seen = Promise.withResolvers<void>();
  app.page.once("dialog", (dialog) => void dialog.accept().then(seen.resolve));
  await app.act({ type: "click", name: "Save" });
  await seen.promise;
  await Bun.sleep(100);
  expect(await app.snapshot()).toContain('button "Done"');
});

test("two workers share one Chrome and keep to their own tabs", async () => {
  const form = '<input aria-label="Name"><button onclick="this.textContent=\'Saved\'">Save</button>';
  await using one = await setup(form);
  await using two = await setup(form);
  const fill = (app: typeof one, text: string) =>
    app.act({ type: "fill", name: "Name", text }, { type: "click", name: "Save" });
  await Promise.all([fill(one, "Ada"), fill(two, "Rowan")]);
  expect(await value(one.page, "input")).toBe("Ada");
  expect(await value(two.page, "input")).toBe("Rowan");
  const chrome = chromeTabs(join(folder, "profile"));
  const newcomer = new BrowserAgent(
    chrome,
    createDownloads(chrome, folder, async () => true),
    folder,
  );
  const lost = (await newcomer.call("browser_snapshot")) as Reply;
  await chrome.disconnect();
  expect(lost.isError).toBe(true);
  expect(lost.content[0]!.text).toContain("You have no tab open yet.");
  expect(lost.content[0]!.text).toContain(one.url);
});

test("only the tab the bot went back to has focus, so the live view follows it", async () => {
  await using app = await setup("<button>First</button>");
  const first = app.opened.split(" ", 1)[0]!;
  await app.call("browser_open", { url: `${app.url}?second` });
  const second = context.pages().at(-1)!;
  const focus = (page: Page) => page.evaluate(() => document.hasFocus());
  expect([await focus(app.page), await focus(second)]).toEqual([false, true]);
  await app.call("browser_snapshot", { tabId: first });
  expect([await focus(app.page), await focus(second)]).toEqual([true, false]);
});

test("a stopped call does nothing more, and the next one still finds the tab", async () => {
  await using app = await setup(`<button onclick="n.textContent=+n.textContent+1">Add</button><p id=n>0</p>`);
  const stop = new AbortController();
  const cut = app.call(
    "browser_act",
    {
      actions: [
        { type: "wait", text: "Never" },
        { type: "click", name: "Add" },
      ],
    },
    stop.signal,
  );
  await Bun.sleep(300);
  stop.abort();
  const startedAt = Date.now();
  expect((await cut).isError).toBe(true);
  expect(Date.now() - startedAt).toBeLessThan(2000);
  expect(await app.page.locator("#n").innerText()).toBe("0");
  expect(await app.act({ type: "click", name: "Add" })).toContain('"1"');
});

test("reads and clicks on a page whose embed only loads when scrolled into view", async () => {
  await using app = await setup({
    "/": `<p>Software Engineer</p><button onclick="this.textContent='Applied'">Apply</button>
      <div style="height:9000px"></div><iframe loading=lazy title="Map" src="http://OTHER/s${nextSite + 1}/map"></iframe>`,
    "/map": "<p>Seoul office</p>",
  });
  expect(app.opened).toMatch(/^t\d+ settled/);
  expect((await app.call("browser_read")).text).toContain("Software Engineer");
  expect(await app.act({ type: "click", name: "Apply" })).toMatch(/ settled \d+ ms[\s\S]*button "Applied"/);
  expect(await app.act({ type: "click", name: "Applied" }, { type: "press", key: "Control+F" })).toContain(
    "no such shortcut",
  );
  expect(await app.run('return read().includes("Software Engineer")')).toContain("true");
  expect(await app.act({ type: "scroll", deltaY: 9000 })).toContain("ok scroll");
  await app.page.frameLocator("iframe").getByText("Seoul office").waitFor();
  expect((await app.call("browser_read")).text).toContain("Seoul office");
});

function stuckChrome() {
  const chrome = chromeTabs(join(folder, "profile"));
  let answer: Promise<void> | undefined;
  return {
    chrome: {
      ...chrome,
      async list() {
        await answer;
        return chrome.list();
      },
    },
    stick() {
      const { promise, resolve } = Promise.withResolvers<void>();
      answer = promise;
      return () => {
        answer = undefined;
        resolve();
      };
    },
  };
}

test("a call Chrome never answers ends when stopped or out of time, and does nothing once Chrome is back", async () => {
  await using app = await setup(`<button onclick="n.textContent=+n.textContent+1">Add</button><p id=n>0</p>`);
  const { chrome, stick } = stuckChrome();
  const downloads = createDownloads(chrome, folder, async () => true);
  const agent = new BrowserAgent(chrome, downloads, folder, { settleMs: 600, silentMs: 1500 });
  const call = async (name: ToolName, args: object, signal?: AbortSignal) =>
    ((await agent.call(name, args, signal)) as Reply).content[0]!.text;
  const tabId = /^(t\d+) .*$/m.exec(
    (await call("browser_tabs", {}))!.split("\n").find((line) => line.includes(app.url))!,
  )![1]!;
  const add = { tabId, actions: [{ type: "click", name: "Add" }] };

  for (const [name, args] of [
    ["browser_act", add],
    ["browser_run", { tabId, code: 'try { click("Add") } catch {} click("Add")' }],
  ] as const) {
    let free = stick();
    const stop = new AbortController();
    const stopped = call(name, args, stop.signal);
    await Bun.sleep(200);
    stop.abort();
    expect(await stopped).toBe("Stopped.");
    free();

    free = stick();
    expect(await call(name, args)).toContain("Chrome did not answer for 2 s");
    free();
  }

  expect(await call("browser_tabs", {})).toContain(app.url);
  await Bun.sleep(500);
  expect(await app.page.locator("#n").innerText()).toBe("0");
  expect(await call("browser_act", add)).toContain('"1"');
  await chrome.disconnect();
});

const checkPage = (then = "") =>
  `<title>Just a moment...</title><p>This page is displayed while the website verifies you are not a bot.</p>${then && `<script>setTimeout(()=>location.replace("${then}"),1200)</script>`}`;

test("waits out a bot check that passes by itself, on opening, after a click and in a script", async () => {
  await using app = await setup({
    "/": checkPage("shop"),
    "/shop": `<h1>Shop</h1><a href="again">Offers</a>`,
    "/again": checkPage("offers"),
    "/offers": "<h1>Offers today</h1>",
  });
  expect(app.opened).toMatch(/after a bot check passed by itself in \d s/);
  expect(app.opened).toContain('heading "Shop"');
  const clicked = await app.act({ type: "click", name: "Offers" });
  expect(clicked).toContain('heading "Offers today"');
  expect(clicked).not.toContain("not a bot");
  expect(await app.run(`open("${app.url}"); return read()`)).toContain("# Shop");
});

test("hands back a bot check that stays, with the choice, and doesn't wait for that site again", async () => {
  await using app = await setup({ "/": checkPage() }, { checkMs: 1500 });
  expect(app.opened).toContain("still shows a bot check after 2 s");
  expect(app.opened).toContain("need_you");
  const started = performance.now();
  const reply = await app.run(`open("${app.url}"); open("${app.url}"); return "read nothing"`);
  expect(performance.now() - started).toBeLessThan(1500);
  expect(reply.match(/still shows a bot check/g)).toHaveLength(1);
  expect(reply).toContain("read nothing");
});

test("scrolls until a late item loads and reads tables and links in page order", async () => {
  await using app = await setup(`<main><p>See the <a href="guide?page=2&keywords=design">guide</a> first.</p>
    <table><tr><th>Part</th><th>Stock</th></tr><tr><td>Box</td><td>4</td></tr></table>
    <div id=list style="height:200px;overflow:auto"></div></main>
    <script>let n=0;const more=()=>{for(let i=0;i<10;i++)list.insertAdjacentHTML("beforeend","<button style='display:block;height:40px'>Item "+ ++n+"</button>")};
    more();list.onscroll=()=>{if(n<50&&list.scrollTop+220>=list.scrollHeight)setTimeout(more,150)}</script>`);
  expect(await app.act({ type: "scroll", text: "Item 37" })).toContain('button "Item 37"');
  const { text } = await app.call("browser_read");
  expect(text).toContain(`See the [guide](${app.url}guide?page=2&keywords=design) first.`);
  expect(text).toContain("| Box | 4 |");
  expect(await app.act({ type: "scroll", text: "Item 99" })).toContain("Reached the end without finding that text");
});

test("reports an unsettled page instead of waiting for it", async () => {
  await using app = await setup(
    `<button onclick="setInterval(()=>n.textContent=Math.random(),20)">Go</button><p id=n>0</p>`,
    { settleMs: 600 },
  );
  expect(await app.act({ type: "click", name: "Go" })).toMatch(/not settled after \d+ ms: the page keeps changing/);
});

test("scripts can walk pages but stay inside their limits", async () => {
  await using app = await setup(`<table><tbody id=rows></tbody></table><button id=next>Next</button>
    <script>let p=0;const draw=()=>{rows.innerHTML="<tr><td>Row "+ ++p+"</td><td>"+p*2+"</td></tr>";next.disabled=p===3};next.onclick=draw;draw()</script>`);
  expect(
    await app.run(`let sum=0;for(;;){sum+=nodes("","row").reduce((t,r)=>t+Number(r.name.split(" | ")[1]),0);
      const next=nodes("Next","button")[0];if(next.states.includes("disabled"))break;await click(next.ref)}return sum`),
  ).toContain("12");
  for (const [code, reason] of [
    ["while(true){}", "computed for more than 250 ms"],
    ["return new ArrayBuffer(64*1024*1024)", "Script failed"],
    ["return fetch('https://example.test')", "'fetch' is not defined"],
    ["return process.env", "'process' is not defined"],
    ["return document.title", "'document' is not defined"],
    ["return require('fs')", "'require' is not defined"],
  ] as const) {
    const reply = await app.call("browser_run", { code });
    expect(reply).toMatchObject({ isError: true });
    expect(reply.text).toContain(reason);
  }
});

test("the Delete key edits text and never acts on a row", async () => {
  await using app = await setup(
    `<input aria-label="Name" value="Sam"><div role=option tabindex=0 aria-label="Invoice 4">Invoice 4</div>
     <script>addEventListener("keydown",e=>{if(/^(Delete|Backspace)$/.test(e.key)&&e.target.localName!=="input")document.title="gone"})</script>`,
  );
  const only = "only work in a text field";
  expect(await app.act({ type: "press", key: "Delete" })).toContain(only);
  expect(await app.act({ type: "press", name: "Invoice 4", key: "Delete" })).toContain(only);
  expect(await app.act({ type: "press", name: "Name", key: "End" })).toContain("ok press");
  expect(await app.act({ type: "press", key: "Backspace" })).toContain("ok press");
  expect(await value(app.page, "input")).toBe("Sa");
  expect(await app.page.title()).toBe("");
});

test("clicks twice, with the right button, with a key held, and on a point of a picture", async () => {
  await using app = await setup(`<table><tr><td>Desk</td><td>40</td></tr><tr><td>Shelf</td><td>45</td></tr></table>
    <p>notes.txt</p><div onclick="log('row', event.ctrlKey || event.metaKey)">Invoice 2</div>
    <canvas width=300 height=100 aria-label="Map"></canvas><ol></ol><script>
    const log=(...words)=>document.querySelector("ol").append(Object.assign(document.createElement("li"),{textContent:words.join(" ")}));
    document.querySelectorAll("td").forEach(c=>c.ondblclick=()=>log("double",c.textContent));
    document.querySelector("p").oncontextmenu=()=>log("menu");
    document.querySelector("canvas").onclick=e=>log("at",e.offsetX,e.offsetY)</script>`);
  expect(app.opened).toMatch(/e\d+ canvas "Map"/);
  const box = (await app.page.locator("canvas").boundingBox())!;
  const reply = await app.act(
    { type: "double_click", name: "45" },
    { type: "right_click", name: "notes.txt" },
    { type: "click", name: "Invoice 2", hold: ["Control"] },
    { type: "click", x: Math.round(box.x) + 120, y: Math.round(box.y) + 30 },
  );
  expect(reply).not.toContain("stopped");
  expect(await app.page.locator("li").allTextContents()).toEqual(["double 45", "menu", "row true", "at 120 30"]);
  expect(await app.act({ type: "click", x: 5000, y: 10 })).toContain("outside the screen");
  const row = app.opened.match(/(e\d+) row "Shelf/)![1]!;
  expect(await app.act({ type: "double_click", ref: row })).toContain("That is a whole row");
});

test("changes a cell that opens for editing on a double click", async () => {
  await using app =
    await setup(`<table><tr><td>Desk</td><td>45</td></tr><tr><td>Shelf</td><td>45</td></tr></table><script>
    document.querySelectorAll("td").forEach(c=>c.ondblclick=()=>{const i=document.createElement("input");i.value=c.textContent;
      c.replaceChildren(i);i.focus();i.onkeydown=e=>{if(e.key==="Enter")c.textContent=i.value}})</script>`);
  await app.act(
    { type: "double_click", name: "45", near: "Shelf" },
    { type: "fill", text: "48" },
    { type: "press", key: "Enter" },
  );
  expect(await app.page.locator("td").allTextContents()).toEqual(["Desk", "45", "Shelf", "48"]);
});

test("drags a card to a list by name and a handle to a point", async () => {
  await using app = await setup(`<div draggable=true id=card>Write tests</div>
    <section aria-label="Done" style="height:80px"><h2>Done</h2></section>
    <div id=knob style="position:absolute;left:20px;top:300px;width:20px;height:20px;background:red"></div><script>
    const done=document.querySelector("section");done.ondragover=e=>e.preventDefault();done.ondrop=()=>done.append(card);
    let on=false;knob.onmousedown=()=>on=true;onmousemove=e=>{if(on)knob.style.left=e.clientX-10+"px"};onmouseup=()=>on=false</script>`);
  expect(app.opened).toMatch(/clickable "Write tests" draggable/);
  await app.act({ type: "drag", name: "Write tests", to: { name: "Done" } });
  expect(await app.page.locator("section").innerText()).toContain("Write tests");
  await app.act({ type: "drag", x: 30, y: 310, to: { x: 230, y: 310 } });
  expect(await app.page.locator("#knob").evaluate((el) => (el as HTMLElement).style.left)).toBe("220px");
});

test("near picks the right one of several, also while the page keeps redrawing", async () => {
  await using app = await setup(`<section></section><p>Nothing yet</p><script>
    const draw=()=>{document.querySelector("section").innerHTML=["Birch","Cedar","Cedar North"].map(r=>
      "<article><h3>"+r+"</h3><button data-r='"+r+"'>13:00</button><button data-r='"+r+"'>14:00</button></article>").join("");
      document.querySelectorAll("button").forEach(b=>b.onclick=()=>document.querySelector("p").textContent=b.dataset.r+" "+b.textContent)};
    draw();setInterval(draw,150)</script>`);
  expect(await app.act({ type: "click", name: "14:00" })).toContain("Add near with text beside the right one");
  expect(await app.act({ type: "click", name: "14:00", near: "Birch" })).toContain("Birch 14:00");
  expect(await app.act({ type: "click", name: "13:00", near: "Cedar North" })).toContain("Cedar North 13:00");
  expect(await app.act({ type: "click", name: "14:00", near: "Cedar" })).toContain(
    'None is the only one beside "Cedar"',
  );
}, 30_000);

test("types into a drawn editor, uses shortcuts, and marks text to change it", async () => {
  await using app = await setup(`<canvas tabindex=0 width=300 height=80 aria-label="Page"></canvas>
    <div contenteditable role=textbox aria-label="Note">Call Priya about the urgent invoice</div>
    <button onmousedown="event.preventDefault()" onclick="document.execCommand('bold')">Bold</button><script>
    let typed="";document.querySelector("canvas").onkeydown=e=>{typed+=e.key;document.title=typed};
    addEventListener("keydown",e=>{if((e.ctrlKey||e.metaKey)&&e.key==="k"){e.preventDefault();document.title="palette"}})</script>`);
  await app.act({ type: "click", name: "Page" }, { type: "type", text: "Hi you" });
  expect(await app.page.title()).toBe("Hi you");
  await app.act({ type: "press", key: "Ctrl+K" });
  expect(await app.page.title()).toBe("palette");
  const lost = await app.act({ type: "press", name: "Note", key: "Control+F" }, { type: "type", text: "urgent" });
  expect(lost).toContain("1 later action not run. The page has no such shortcut");
  await app.act({ type: "select_text", name: "Note", text: "urgent" }, { type: "click", name: "Bold" });
  expect(await app.page.locator("b").allTextContents()).toEqual(["urgent"]);
  await app.act({ type: "press", name: "Note", key: "End" }, { type: "type", text: "!" });
  expect(await app.page.locator("[role=textbox]").innerText()).toMatch(/urgent invoice!$/);
});

test("never reads his clipboard, and typing needs somewhere to type", async () => {
  await using app = await setup(`<input aria-label="Name"><div role=option tabindex=0>Invoice 4</div>
    <script>addEventListener("keydown",e=>{if(e.target.localName!=="input")document.title+=e.key})</script>`);
  expect(await app.act({ type: "press", name: "Name", key: "Control+V" })).toContain("There is no clipboard here");
  expect(await app.act({ type: "type", text: "e#" })).toContain("Nothing that takes text has the cursor");
  expect(await app.act({ type: "press", name: "Invoice 4", key: "e" })).toContain("only work in a text field");
  expect(await app.act({ type: "type", ref: ref(app.opened, "Invoice 4"), text: "e" })).toContain("does not take text");
  expect(await app.page.title()).toBe("");
});

test("takes a picture, opens an address without https, and says what is wrong with a bad call", async () => {
  await using app = await setup("<h1>Hello</h1>");
  const { content } = await app.call("browser_screenshot");
  expect(content[0]).toMatchObject({ type: "image", mimeType: "image/jpeg" });
  expect(Buffer.from(content[0]!.data!, "base64").subarray(0, 2).toString("hex")).toBe("ffd8");
  expect((await app.call("browser_open", { url: "file:///etc/hosts" })).text).toBe("Only web addresses open here.");
  expect((await app.call("browser_act", { actions: [{ type: "fill", ref: "e1" }] })).text).toBe(
    "Not run. actions.0: fill needs text",
  );
  expect((await app.call("browser_open", { url: "http://127.0.0.1:1/" })).text).toContain(
    "The page did not open: ERR_",
  );
});

test("says when Chrome isn't there", async () => {
  const chrome = chromeTabs(join(folder, "nowhere"));
  const agent = new BrowserAgent(
    chrome,
    createDownloads(chrome, folder, async () => true),
    folder,
  );
  expect(await agent.call("browser_tabs")).toEqual({
    content: [{ type: "text", text: expect.stringMatching(/^Your Chrome is open, but Chitti can't connect to it/) }],
    isError: true,
  });
});

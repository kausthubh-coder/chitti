import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { createChitti } from "../app.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";

const home = await mkdtemp(join(tmpdir(), "chitti-observe-"));
const app = createChitti({
  home,
  sharedSkills: join(home, "skills"),
  toolsBaseUrl: "http://127.0.0.1:1",
  headlessChrome: true,
  harnesses: { codex: new FakeHarness("codex"), claude: new FakeHarness("claude") },
});
const botId = "reader";
const origin = "https://fixture.example.test";
async function call(args?: object, worker = "primary") {
  const { url, token } = app.gateway.endpoint(botId, "worker", worker);
  const message = args
    ? { method: "tools/call", params: { name: "browser_computer", arguments: args } }
    : { method: "tools/list" };
  const response = await app.gateway.handle(
    new Request(url, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({ id: 1, jsonrpc: "2.0", ...message }),
    }),
  );
  const { result } = await response.json();
  if (!args) return result.tools;
  const text = result.content[0].text;
  if (result.isError) {
    assert.equal(result.content.length, 1);
    throw new Error(text);
  }
  if (args && "screenshot" in args && args.screenshot === false) assert.equal(result.content.length, 1);
  return JSON.parse(text);
}

type Control = { name: string; ref: string; context?: string; review?: boolean };
function control(view: { controls: Control[] }, name: string, context?: string) {
  const matches = view.controls.filter((c) => c.name === name && (!context || c.context?.includes(context)));
  assert.equal(matches.length, 1, `expected one ${name} in ${context ?? "view"}`);
  return matches[0]!;
}
const look = (tabId?: string) => call({ action: { type: "look", tabId }, screenshot: false });
const click = (frame: string, ref: string, waitFor?: object) =>
  call({ action: { type: "click", ref }, frame, waitFor, screenshot: false });

try {
  assert.ok(app.dispatch(crypto.randomUUID(), { type: "bot.create", id: botId, about: "", apps: [] }).ok);
  assert.ok((await call()).some((tool: { name: string }) => tool.name === "browser_computer"));
  await assert.rejects(look(), /open/);
  const chrome = await app.browsers.chromeFor(botId);
  const browser = await chromium.connectOverCDP(chrome.endpoint, { noDefaults: true });
  const context = browser.contexts()[0]!;
  const page = context.pages()[0]!;
  let body = "";
  await context.route("**/*", (route) =>
    route.request().url().startsWith(`${origin}/`)
      ? route.fulfill({ contentType: "text/html", body: `<!doctype html><body>${body}` })
      : route.abort(),
  );
  async function show(html: string) {
    body = html;
    await page.goto(`${origin}/list`);
    return look();
  }
  const unfocused = await show("<label>City <input></label>");
  assert.equal(await page.evaluate(() => document.hasFocus()), false);
  const firstEdit = await call({
    frame: unfocused.frame,
    action: { type: "fill", ref: control(unfocused, "City").ref, text: "Durham" },
    screenshot: false,
  });
  assert.equal(firstEdit.status, "dispatched");
  assert.equal(firstEdit.retained, true);
  assert.equal(await page.locator("input").inputValue(), "Durham");
  console.log("ok: the first edit after a plain look lands on a page that never had focus");

  const first = await show(`<article><h2>West</h2><button onclick="document.title='wrong'">Details</button></article>
    <article><h2>East</h2><button onclick="setTimeout(()=>document.querySelector('output').textContent='East ready',350)">Details</button></article>
    <output></output><input aria-label="Filter" value="hidden-draft">
    <script>setInterval(()=>document.body.dataset.pulse=Date.now(),15)</script>`);
  assert.ok(first.controls, "look must provide grounded controls");
  assert.doesNotMatch(JSON.stringify(first), /hidden-draft/);
  const east = control(first, "Details", "East");
  assert.notEqual(control(first, "Details", "West").ref, east.ref);
  const second = await look(first.tabId);
  assert.equal(control(second, "Details", "East").ref, east.ref);
  const tabs = await call({ action: { type: "tabs" } });
  assert.equal(tabs[0].tabId, first.tabId);
  const ready = await click(second.frame, east.ref, { text: "East ready" });
  assert.equal(ready.wait, "matched");
  assert.ok(ready.messages.includes("East ready"));
  assert.equal(await page.title(), "");
  await assert.rejects(click(second.frame, east.ref), /look again/);
  console.log("ok: worker sees both rows, uses the intended ref and receives delayed feedback without a screenshot");

  const connect = chrome.connect;
  let captures = 0;
  chrome.connect = async (...args) => {
    const cdp = await connect(...args);
    const send = cdp.send.bind(cdp);
    cdp.send = async <T>(...params: Parameters<typeof send>) => {
      if (params[0] !== "Page.captureScreenshot") return send<T>(...params);
      captures++;
      if (captures === 1) throw new Error("Capture disabled in fixture");
      const image = await send<T>(...params);
      if (captures === 2)
        await page
          .locator("button")
          .first()
          .evaluate((el) => {
            el.style.marginLeft = "40px";
          });
      return image;
    };
    return cdp;
  };
  try {
    const compact = await call({ action: { type: "look", tabId: first.tabId } });
    assert.match(compact.visual, /Screenshot unavailable/);
    assert.equal(control(compact, "Details", "East").ref, east.ref);
    const freshImage = await call({ action: { type: "look", tabId: first.tabId } });
    assert.equal(freshImage.visual, undefined);
    assert.equal(captures, 3);
  } finally {
    chrome.connect = connect;
  }
  console.log("ok: capture failure returns controls and movement during capture discards the old screenshot");

  const listings = await show(`<article><h2>Grove Inn</h2><p>Single <strong>$68</strong></p></article>
    <article><h2>Dune Lodge</h2><p>Double <strong>$98</strong></p></article>
    <table><tr><th>Stop</th><th>Arrival</th><th>Fare</th></tr>
    <tr><td>Elm</td><td>9:15</td><td>$6</td></tr><tr><td>Oak</td><td>9:30</td><td>$8</td></tr></table>
    <textarea>notes only</textarea><div contenteditable="true">unfinished draft</div>`);
  assert.match(listings.text, /Grove Inn\nSingle \$68\nDune Lodge\nDouble \$98/);
  assert.match(listings.text, /Stop\tArrival\tFare\nElm\t9:15\t\$6\nOak\t9:30\t\$8/);
  assert.doesNotMatch(JSON.stringify(listings), /notes only|unfinished draft/);
  const readyRow = await call({ action: { type: "look" }, waitFor: { text: "Oak 9:30 $8" }, screenshot: false });
  assert.equal(readyRow.wait, "matched");
  console.log("ok: compact reads keep each price with its heading and each table row with its cells");

  const locate = (frame: string, text: string, occurrence = 1) =>
    call({ action: { type: "find", text, occurrence }, frame, screenshot: false });
  const tall = await show(`<h1>Trip planner</h1><p hidden>Connection times</p>
    <textarea>Connection times in a private draft</textarea><input value="draft only">
    <div style="height:2400px"></div><h2>Connection <i>times</i></h2><p>East terminal</p>
    <div style="height:2400px"></div><h2>Connection times</h2><p>West terminal</p>
    <button onclick="document.title='sent'">Submit details</button><div style="height:800px"></div>`);
  assert.doesNotMatch(JSON.stringify(tall), /West terminal|private draft|draft only/);
  const located = await locate(tall.frame, "Connection times", 2);
  assert.deepEqual(located.find, { matches: 2, occurrence: 2, visible: true });
  assert.match(located.text, /West terminal/);
  assert.doesNotMatch(located.text, /East terminal/);
  assert.ok(located.scrollY > 3000);
  await assert.rejects(locate(tall.frame, "Trip planner"), /look again/);
  const absent = await locate(located.frame, "draft only");
  assert.equal(absent.find.matches, 0);
  assert.equal(absent.scrollY, located.scrollY);
  const protectedControl = await locate(absent.frame, "submit DETAILS");
  assert.equal(protectedControl.find.visible, true);
  assert.equal(await page.title(), "");
  await assert.rejects(click(protectedControl.frame, control(protectedControl, "Submit details").ref), /approval/);
  assert.equal(await page.title(), "");
  const clipped = await show(`<div id="panel" style="height:200px;overflow:auto">
    <div style="height:2000px"></div><div id="widget"></div></div>
    <script>widget.attachShadow({mode:"open"}).innerHTML='<button aria-label="Next journey">→</button>'</script>`);
  const nested = await locate(clipped.frame, "Next journey");
  assert.equal(nested.find.visible, true);
  assert.ok(control(nested, "Next journey"));
  assert.ok((await page.locator("#panel").evaluate((el) => el.scrollTop)) > 1000);
  const privatePage = await show("<p>Itinerary status</p>");
  await page.evaluate(() => {
    document.body.insertAdjacentHTML("beforeend", '<input type="password">');
  });
  await assert.rejects(locate(privatePage.frame, "Itinerary"), /sign_in/);
  console.log(
    "ok: find scrolls to rendered text or named controls without clicking, exposing drafts or using a stale frame",
  );

  const dynamic = "<button onclick=\"document.title='clicked'\">Details</button>";
  const prior = await show(dynamic);
  const old = control(prior, "Details").ref;
  await page.locator("button").evaluate((button) => button.replaceWith(button.cloneNode(true)));
  const updated = await click(prior.frame, old);
  assert.equal(updated.status, "stale");
  assert.notEqual(control(updated, "Details").ref, old);
  assert.equal(await page.title(), "");
  await page.reload();
  const reloaded = await click(updated.frame, control(updated, "Details").ref);
  assert.equal(reloaded.status, "stale");
  assert.notEqual(reloaded.documentId, updated.documentId);
  assert.equal(await page.title(), "");
  const fresh = await click(reloaded.frame, control(reloaded, "Details").ref);
  assert.equal(fresh.title, "clicked");
  console.log("ok: identical replacement and same-URL reload return fresh controls without clicking");

  const overlap = await show(`<button style="width:160px;height:60px" onclick="document.title='wrong'">Next</button>`);
  await page.evaluate(() => {
    const overlay = document.createElement("div");
    overlay.style.cssText = "position:fixed;inset:0;background:white";
    overlay.onclick = () => {
      document.title = "covered";
    };
    document.body.appendChild(overlay);
  });
  assert.equal((await click(overlap.frame, control(overlap, "Next").ref)).status, "stale");
  assert.equal(await page.title(), "");
  await page.mouse.move(500, 500);
  const hover = await show(
    `<button style="width:200px;height:100px" onmouseenter="this.textContent='Pay now'" onclick="document.title='wrong'">More</button>`,
  );
  const moved = await click(hover.frame, control(hover, "More").ref);
  assert.equal(moved.status, "stale");
  assert.equal(control(moved, "Pay now").review, true);
  assert.notEqual(control(moved, "Pay now").ref, control(hover, "More").ref);
  assert.equal(await page.title(), "");
  console.log("ok: an overlay and a hover change before mouse-down both stop input");

  const shadow = await show(`<main></main><script>
    const root=document.querySelector('main').attachShadow({mode:'open'});
    root.innerHTML='<button>Show notes</button><p></p>';
    root.querySelector('button').onclick=()=>setTimeout(()=>root.querySelector('p').textContent='Note is ready',250);
  </script>`);
  const note = await click(shadow.frame, control(shadow, "Show notes").ref, { text: "Note is ready", timeoutMs: 1000 });
  assert.equal(note.wait, "matched");
  console.log("ok: open shadow controls and plain feedback are usable");

  const link = await show('<a href="/next">Next</a>');
  body = '<h1>New document</h1><a target="_blank" href="/child">More</a>';
  const destination = await click(link.frame, control(link, "Next").ref, { text: "New document" });
  assert.equal(destination.tabId, link.tabId);
  assert.notEqual(destination.documentId, link.documentId);
  assert.equal(destination.wait, "matched");
  body = "<h1>Child</h1>";
  const popup = await click(destination.frame, control(destination, "More").ref);
  assert.equal(popup.newTabs.length, 1);
  const child = await look(popup.newTabs[0].tabId);
  assert.ok(child.headings.includes("Child"));
  assert.notEqual(child.tabId, destination.tabId);
  await assert.rejects(look("missing"), /tabs/);
  await look(link.tabId);
  console.log("ok: navigation returns the new document and a popup is identified without guessing its tab");

  const focus = await context.newCDPSession(page);
  await focus.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  const other = context.pages().find((tab) => tab !== page)!;
  await other.bringToFront();
  await assert.rejects(look(), /Several windows/);
  await focus.detach();
  await look(link.tabId);
  console.log("ok: two visible tabs on the same site require an explicit tab ID");

  const slow = await show(
    '<button onclick="document.body.dataset.count=Number(document.body.dataset.count||0)+1">Next</button>',
  );
  const result = await click(slow.frame, control(slow, "Next").ref, { text: "Missing receipt", timeoutMs: 250 });
  assert.equal(result.status, "unverified");
  assert.equal(result.wait, "timeout");
  assert.match(result.next, /do not repeat/i);
  await assert.rejects(click(slow.frame, control(slow, "Next").ref), /look again/);
  const waited = await call({
    action: { type: "look", tabId: slow.tabId },
    waitFor: { text: "Missing receipt", timeoutMs: 200 },
  });
  assert.equal(waited.wait, "timeout");
  assert.equal(await page.locator("body").getAttribute("data-count"), "1");
  console.log("ok: a missing receipt, a reused frame and a read-only wait leave the action count at one");

  const directory = await show(`<article><h2>Available rooms</h2>
    <p>East wing opens at noon.</p><span hidden>staff key</span>
    <textarea aria-label="Notes">existing draft</textarea>
    <input aria-label="Filter" value="old query"><input aria-label="Fixed" readonly>
    <select aria-label="Room" onchange="document.querySelector('output').textContent='Floor '+this.selectedIndex">
      <option value="internal-east">East</option><option value="internal-west">West</option>
      <option hidden>Private room</option><option disabled>Closed room</option>
    </select><output></output><p style="margin-top:200vh">Hidden in the next screen</p>
    </article>`);
  assert.match(directory.text, /East wing opens at noon/);
  assert.doesNotMatch(
    JSON.stringify(directory),
    /staff key|existing draft|old query|internal-west|Private room|Hidden in the next screen/,
  );
  const field = control(directory, "Filter");
  assert.ok(directory.controls.find((c: Control) => c.ref === field.ref).fillable);
  const replaceField = (frame: string, ref: string, text: string) =>
    call({ frame, action: { type: "fill", ref, text }, screenshot: false });
  const filled = await replaceField(directory.frame, field.ref, "sunlight");
  assert.equal(filled.retained, true);
  assert.equal(await page.locator("input").first().inputValue(), "sunlight");
  assert.doesNotMatch(JSON.stringify(filled), /sunlight/);
  const room = filled.controls.find((c: Control) => c.name === "Room");
  assert.deepEqual(room.options, ["East", "West"]);
  assert.equal(room.selected, "East");
  const select = (frame: string, ref: string, option: string, waitFor?: object) =>
    call({ frame, action: { type: "select", ref, option }, screenshot: false, waitFor });
  const picked = await select(filled.frame, room.ref, "West", { text: "Floor 1" });
  assert.equal(picked.wait, "matched");
  assert.equal(picked.retained, true);
  assert.equal(picked.controls.find((c: Control) => c.name === "Room").selected, "West");
  const inert = await replaceField(picked.frame, control(picked, "Fixed").ref, "unwanted");
  assert.equal(inert.status, "stale");
  assert.equal(await page.getByLabel("Fixed").inputValue(), "");
  const denied = await select(inert.frame, control(inert, "Room").ref, "Closed room");
  assert.equal(denied.status, "stale");
  await page
    .getByLabel("Room")
    .locator("option")
    .first()
    .evaluate((el) => el.setAttribute("value", "different"));
  assert.equal((await select(denied.frame, control(denied, "Room").ref, "East")).status, "stale");
  assert.equal(await page.getByLabel("Room").inputValue(), "internal-west");
  console.log(
    "ok: compact reads include visible prose, field edits verify without returning drafts and native choices stay bound to the observed options",
  );

  const resets = await show(`<input aria-label="Filter" oninput="this.value=''">
    <select aria-label="District"><option>West</option><option>East</option><option>East</option></select>
    <button onclick="document.title='changed'">Submit</button>`);
  const dropped = await replaceField(resets.frame, control(resets, "Filter").ref, "orchid");
  assert.equal(dropped.status, "unverified");
  assert.equal(dropped.retained, false);
  const ambiguous = await select(dropped.frame, control(dropped, "District").ref, "East");
  assert.equal(ambiguous.status, "stale");
  await assert.rejects(replaceField(ambiguous.frame, control(ambiguous, "Submit").ref, "hello"), /request_approval/);
  assert.equal(await page.title(), "");
  assert.equal(await page.getByLabel("District").inputValue(), "West");
  const changes = await show(`<input aria-label="Changed" onfocus="this.type='password'">`);
  await replaceField(changes.frame, control(changes, "Changed").ref, "orchid").catch(() => null);
  assert.equal(await page.locator("input").inputValue(), "");
  console.log(
    "ok: rejected edits, ambiguous labels, protected controls and changes during focus never turn into a successful fill",
  );

  const guarded = await show(`<input aria-label="Filter" value="untouched" onbeforeinput="event.preventDefault()">
    <textarea aria-label="Note" oninput="this.dataset.edits=Number(this.dataset.edits||0)+1">old</textarea>
    <select aria-label="Action"><option>View</option><option>Delete project</option></select>
    <input aria-label="Short" maxlength="3"><output></output>`);
  const cancelled = await replaceField(guarded.frame, control(guarded, "Filter").ref, "change");
  assert.equal(cancelled.status, "stale");
  assert.equal(await page.getByLabel("Filter").inputValue(), "untouched");
  const oversized = await replaceField(cancelled.frame, control(cancelled, "Short").ref, "oversize");
  assert.equal(oversized.status, "stale");
  assert.equal(await page.getByLabel("Short").inputValue(), "");
  const cleared = await replaceField(oversized.frame, control(oversized, "Note").ref, "");
  assert.equal(cleared.retained, true);
  assert.equal(await page.getByLabel("Note").inputValue(), "");
  const unchanged = await replaceField(cleared.frame, control(cleared, "Note").ref, "");
  assert.equal(unchanged.retained, true);
  assert.equal(await page.getByLabel("Note").getAttribute("data-edits"), "1");
  await assert.rejects(select(unchanged.frame, control(unchanged, "Action").ref, "Delete project"), /request_approval/);
  assert.equal(await page.getByLabel("Action").inputValue(), "View");
  console.log(
    "ok: honour cancelled input, field limits and empty values without replaying events or selecting a final action",
  );

  const batch = (frame: string, fields: object[]) =>
    call({ frame, action: { type: "form", fields }, screenshot: false });
  const fieldSet = (view: { controls: Control[] }) => [
    { type: "fill", ref: control(view, "City").ref, text: "Durham" },
    { type: "select", ref: control(view, "Day").ref, option: "Tuesday" },
    { type: "fill", ref: control(view, "Notes").ref, text: "Window seat" },
  ];
  const searchForm = (handler = "") =>
    show(`<form onsubmit="document.title='submitted';return false">
    <input name="start" aria-label="City" oninput="${handler}">
    <select name="weekday" aria-label="Day"><option>Monday</option><option>Tuesday</option></select>
    <textarea aria-label="Notes"></textarea><button>Submit</button></form>`);
  const trip = await searchForm();
  const changeset = fieldSet(trip);
  const applied = await batch(trip.frame, changeset);
  assert.equal(applied.retained, true);
  assert.equal(applied.status, "dispatched");
  assert.deepEqual(
    applied.fields,
    changeset.map(({ ref }) => ({ ref, status: "retained" })),
  );
  assert.doesNotMatch(JSON.stringify(applied), /Durham|Window seat/);
  assert.equal(await page.getByLabel("City").inputValue(), "Durham");
  assert.equal(await page.getByLabel("Day").inputValue(), "Tuesday");
  assert.equal(await page.getByLabel("Notes").inputValue(), "Window seat");
  assert.equal(await page.title(), "");
  await assert.rejects(batch(trip.frame, changeset), /look again/);
  const partial = await searchForm("this.form.weekday.disabled=true");
  const fields = fieldSet(partial);
  const stopped = await batch(partial.frame, fields);
  assert.equal(stopped.status, "unverified");
  assert.equal(stopped.retained, false);
  assert.deepEqual(
    stopped.fields.map((f: { status: string }) => f.status),
    ["retained", "skipped", "skipped"],
  );
  assert.equal(await page.getByLabel("Notes").inputValue(), "");
  assert.equal(await page.getByLabel("Day").inputValue(), "Monday");
  const rejects = await searchForm("this.value=''");
  const lost = await batch(rejects.frame, fieldSet(rejects));
  assert.deepEqual(
    lost.fields.map((f: { status: string }) => f.status),
    ["unverified", "skipped", "skipped"],
  );
  assert.equal(await page.getByLabel("Day").inputValue(), "Monday");
  const reviewFirst = await searchForm();
  await assert.rejects(
    batch(reviewFirst.frame, [
      ...fieldSet(reviewFirst),
      { type: "fill", ref: control(reviewFirst, "Submit").ref, text: "yes" },
    ]),
    /request_approval/,
  );
  assert.equal(await page.getByLabel("City").inputValue(), "");
  console.log(
    "ok: one bounded form edit checks every target first, stops when the page changes and reports only the retained fields",
  );

  const multi = await show(`<form><input aria-label="First city"></form><form><input aria-label="Second city"></form>`);
  const across = await batch(
    multi.frame,
    ["First city", "Second city"].map((name) => ({ type: "fill", ref: control(multi, name).ref, text: "Durham" })),
  );
  assert.equal(across.status, "stale");
  assert.equal(await page.getByLabel("First city").inputValue(), "");
  assert.equal(await page.getByLabel("Second city").inputValue(), "");
  const delayed = await show(
    `<button onclick="document.querySelector('p').textContent='Loading departures';setTimeout(()=>document.querySelector('p').textContent='Train 6 arrives at 10 am',350)">Find trains</button><p></p>`,
  );
  const found = await click(delayed.frame, control(delayed, "Find trains").ref);
  assert.match(found.text, /Train 6 arrives/);
  const spinner = await show(
    `<p>Contact details</p><button onclick="this.setAttribute('aria-busy','true')">More</button>`,
  );
  const waiting = await click(spinner.frame, control(spinner, "More").ref);
  assert.equal(waiting.status, "unverified");
  assert.equal(waiting.busy, true);
  const noChange = await show(`<p>Unchanged instructions</p><button type="button">Details</button>`);
  const unverified = await call({
    frame: noChange.frame,
    action: { type: "click", ref: control(noChange, "Details").ref },
    screenshot: true,
  });
  assert.equal(unverified.status, "unverified");
  console.log("ok: edits stay in one form and a spinner or change of screenshot mode never counts as a receipt");

  const limited = await show(`<button onclick="document.title='changed'">Details</button>`);
  const action = { type: "click", ref: control(limited, "Details").ref };
  await assert.rejects(call({ frame: limited.frame, action }, "other"), /look again/);
  assert.equal(await page.title(), "");
  const pending = call({ frame: limited.frame, action, waitFor: { text: "Not expected" } });
  await page.waitForFunction(() => document.title === "changed", undefined, { timeout: 1500 });
  assert.ok(app.dispatch(crypto.randomUUID(), { type: "screen.take", botId, itemId: null, screen: "tab" }).ok);
  await assert.rejects(pending, /Do not repeat/);
  await assert.rejects(look(), /Kausthubh/);
  assert.ok(app.dispatch(crypto.randomUUID(), { type: "screen.give", botId, heldMs: 500, cancel: false }).ok);
  await assert.rejects(call({ frame: limited.frame, action }), /look again/);
  console.log("ok: another worker cannot use the frame and Take over cancels a post-click wait");

  await show(
    '<form><button>Continue</button></form><button aria-label="Go">Pay now</button><label>Attach<input type=file></label>',
  );
  for (const name of ["Continue", "Go", "Attach"]) {
    const view = await look();
    const guarded = control(view, name);
    assert.ok(guarded.review);
    await assert.rejects(click(view.frame, guarded.ref), /request_approval/);
  }
  assert.equal(page.url(), `${origin}/list`);
  await assert.rejects(show('<input type="password">'), /sign_in/);
  await assert.rejects(show('<input autocomplete="one-time-code">'), /sign_in/);
  await assert.rejects(
    show(`<div></div><script>
    document.querySelector("div").attachShadow({mode:"open"}).innerHTML = '<input type=password>';
  </script>`),
    /sign_in/,
  );
  await assert.rejects(call({ action: { type: "look", expression: "document.title" } }), /Bad arguments/);
  console.log("ok: both file and final controls require review and sign-in pages return no observation");
  body = "<h1>Opened</h1><button>Ready</button>";
  const opened = await call({ action: { type: "open", url: `${origin}/fresh` }, waitFor: { text: "Ready" } });
  assert.equal(opened.wait, "matched");
  assert.equal(opened.origin, origin);
  assert.ok(opened.frame);
  console.log("ok: opening an HTTPS tab returns its first view");
  await browser.close();
} finally {
  await app.close();
  await rm(home, { recursive: true, force: true });
}

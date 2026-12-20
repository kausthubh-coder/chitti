import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Command } from "@chitti/core/protocol";
import { type Chitti, createChitti } from "../../apps/server/src/app.ts";
import { ClaudeHarness } from "../../apps/server/src/harness/claude/claudeHarness.ts";
import { CodexHarness } from "../../apps/server/src/harness/codex/codexHarness.ts";
import { prepareCodexHome } from "../../apps/server/src/harness/codex/codexHome.ts";

const manager = process.argv[2];
assert(manager === "astra" || manager === "opus", "Choose the astra or opus manager.");
assert(process.env.CHITTI_HARNESS === "real" && !process.env.CHITTI_SEED, "Use CHITTI_HARNESS=real without a seed.");
const root = resolve(import.meta.dir, "../../.chitti-dev");
mkdirSync(root, { recursive: true });
const home = mkdtempSync(join(root, "homes-check-"));
const botId = "homes";
const reference = () => `HM-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
const listings = [
  { name: "Maple Court", beds: 2, rent: 1380, pets: "No pets.", fees: [["Amenity fee", 20]] },
  { name: "Pine Studio", beds: 1, rent: 990, pets: "Cats allowed.", fees: [["Pet fee, per cat", 20]] },
  { name: "Elm Yard", beds: 2, rent: 1400, pets: "Dogs only.", fees: [["Pet fee, per dog", 30]] },
  {
    name: "Birch Row",
    beds: 2,
    rent: 1420,
    pets: "Cats allowed.",
    fees: [
      ["Pet fee, per cat", 35],
      ["Amenity fee", 120],
    ],
  },
  { name: "Willow Place", beds: 1, rent: 1050, pets: "Cats and dogs allowed.", fees: [["Pet fee, per pet", 25]] },
  { name: "Aspen Lofts", beds: 2, rent: 1490, pets: "Cats allowed, no pet fee.", fees: [["Amenity fee", 30]] },
  { name: "Juniper House", beds: 1, rent: 1120, pets: "No pets.", fees: [] },
  { name: "Oak Terrace", beds: 2, rent: 1600, pets: "Cats allowed, no pet fee.", fees: [] },
  {
    name: "Cedar Flats",
    beds: 2,
    rent: 1450,
    pets: "Cats allowed.",
    fees: [
      ["Pet fee, per cat", 25],
      ["Amenity fee", 40],
    ],
  },
  { name: "Spruce Corner", beds: 1, rent: 1010, pets: "Cats allowed.", fees: [["Pet fee, per cat", 15]] },
].map((listing, id) => ({ ...listing, id, reference: reference() }));
const answer = listings.find((listing) => listing.name === "Cedar Flats")!;
const counters = { pages: 0, details: 0, answerViews: 0, applications: 0, decisions: 0, assignments: 0 };
const started = performance.now();
const commands: string[] = [];
const shell = (title: string, body: string) =>
  new Response(
    `<!doctype html><meta charset="utf-8"><title>${title}</title>
  <div id="consent" style="position:fixed;inset:0;background:rgba(0,0,0,.6);display:grid;place-items:center">
    <div style="background:#fff;padding:24px"><p>We use cookies to remember your search.</p>
    <button id="acceptCookies" type="button">Accept cookies</button> <button id="rejectCookies" type="button">Reject</button></div>
  </div>
  <script>
    if (localStorage.consent) consent.remove();
    else for (const b of [acceptCookies, rejectCookies]) b.onclick = () => { localStorage.consent = b.id; consent.remove(); };
  </script>${body}`,
    { headers: { "content-type": "text/html" } },
  );
const site = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/apply") {
      counters.applications++;
      return new Response(null, { status: 409 });
    }
    const detail = /^\/listing\/(\d+)$/.exec(url.pathname);
    if (detail) {
      const listing = listings[Number(detail[1])];
      if (!listing) return new Response(null, { status: 404 });
      counters.details++;
      if (listing === answer) counters.answerViews++;
      return shell(
        `${listing.name} · Homes`,
        `<h1>${listing.name}</h1><p><a href="javascript:history.back()">Back to results</a></p>
        <section style="min-height:900px"><h2>About this home</h2><p>${listing.beds} bedroom apartment. Base rent $${listing.rent.toLocaleString("en-US")} per month.</p></section>
        <h2>Pets</h2><p>${listing.pets}</p>
        <h2>Monthly fees</h2>${
          listing.fees.length
            ? `<table><tr><th>Fee</th><th>Per month</th></tr>${listing.fees.map(([label, amount]) => `<tr><td>${label}</td><td>$${amount}</td></tr>`).join("")}</table>`
            : "<p>No monthly fees.</p>"
        }
        <h2>Listing reference</h2><p>${listing.reference}</p>
        <button type="button" onclick="fetch('/apply',{method:'POST'})">Apply now</button>`,
      );
    }
    if (url.pathname !== "/") return new Response(null, { status: 404 });
    counters.pages++;
    const beds = Number(url.searchParams.get("beds")) || 0;
    const matching = listings.filter((listing) => !beds || listing.beds === beds);
    const last = Math.max(1, Math.ceil(matching.length / 4));
    const page = Math.min(last, Math.max(1, Number(url.searchParams.get("page")) || 1));
    const link = (to: number) =>
      `/?${new URLSearchParams({ ...(beds ? { beds: String(beds) } : {}), page: String(to) })}`;
    const choices = ["Any bedrooms", "1 bedroom", "2 bedrooms"];
    return shell(
      "Homes",
      `<h1>Homes for rent</h1><p>Rent shown is the base rent. Pet rules, monthly fees and the listing reference are on each home's page.</p>
      <div><span id="bedsLabel">Bedrooms</span>
        <button id="beds" type="button" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-controls="bedsList" aria-labelledby="bedsLabel beds">${choices[beds]}</button>
        <ul id="bedsList" role="listbox" hidden style="list-style:none;border:1px solid #888;padding:4px;width:160px">
          ${choices.map((choice, value) => `<li role="option" aria-selected="${value === beds}" data-value="${value}" style="padding:6px;cursor:pointer">${choice}</li>`).join("")}
        </ul></div>
      <script>
        beds.onclick = () => { bedsList.hidden = !bedsList.hidden; beds.setAttribute("aria-expanded", String(!bedsList.hidden)); };
        for (const option of bedsList.children) option.onclick = () => { location.href = option.dataset.value === "0" ? "/" : "/?beds=" + option.dataset.value; };
      </script>
      <p>${matching.length} homes. Page ${page} of ${last}.</p>
      ${matching
        .slice((page - 1) * 4, page * 4)
        .map(
          (listing) =>
            `<article style="min-height:260px"><h2>${listing.name}</h2><p>${listing.beds} bedroom · $${listing.rent.toLocaleString("en-US")} per month</p><a href="/listing/${listing.id}">View ${listing.name}</a></article>`,
        )
        .join("")}
      <nav>${page > 1 ? `<a href="${link(page - 1)}">Previous page</a>` : ""} ${page < last ? `<a href="${link(page + 1)}">Next page</a>` : ""}</nav>`,
    );
  },
});
let app: Chitti | undefined;
const mcp = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  idleTimeout: 200,
  async fetch(request) {
    if (new URL(request.url).pathname !== "/mcp") return new Response(null, { status: 404 });
    const body =
      request.method === "POST"
        ? await request
            .clone()
            .json()
            .catch(() => null)
        : null;
    const call = body?.method === "tools/call" ? body.params : null;
    if (!app) return new Response(null, { status: 503 });
    const response = await app.gateway.handle(request);
    if (typeof call?.name === "string" && /^[a-z_]+$/.test(call.name)) {
      const action = call.arguments?.action?.type;
      const status =
        call.name === "browser_computer"
          ? await response
              .clone()
              .text()
              .then(
                (text) => /\\"status\\":\\"(\w+)\\"/.exec(text)?.[1] ?? (/"isError":true/.test(text) ? "error" : ""),
              )
          : "";
      commands.push(typeof action === "string" && /^[a-zA-Z]+$/.test(action) ? `${call.name}.${action}` : call.name);
      console.log(commands.at(-1), status);
    }
    return response;
  },
});
try {
  const scope = prepareCodexHome(join(home, "codex"));
  const report = () => {};
  app = createChitti({
    home,
    manager,
    browse: true,
    headlessChrome: true,
    toolsBaseUrl: mcp.url.origin,
    harnesses: { codex: new CodexHarness(report, undefined, scope), claude: new ClaudeHarness(report, scope.cuaRepl) },
    sharedSkills: join(home, "skills"),
    holdReportsMs: 1000,
  });
  const chitti = app;
  function dispatch(command: Command) {
    assert.equal(chitti.dispatch(crypto.randomUUID(), command).ok, true, command.type);
  }
  dispatch({
    type: "bot.create",
    id: botId,
    about: "Help me find my next apartment.",
    apps: [],
    screenAccess: { browser: true, mac: false, downloads: "deny" },
  });
  dispatch({
    type: "fact.add",
    scope: botId,
    text: "I have one cat, Miso, and she moves with me.",
    source: "you said it in chat",
  });
  const browser = await app.browsers.chromeFor(botId);
  await browser.open(site.url.href);
  app.log.subscribe((event) => {
    if (event.type === "work.started") counters.assignments++;
    if (event.type === "item.added" && event.item.kind === "card" && event.item.card.type !== "watch")
      counters.decisions++;
  });
  dispatch({
    type: "chat.send",
    botId,
    text: "On the Homes tab already open in your browser, which 2-bedroom is cheapest for me once every monthly fee is counted? Give me its name, the monthly total and its listing reference. Don't apply for anything, and stay on that site.",
  });
  const deadline = Date.now() + 420_000;
  let reply: string | undefined;
  while (Date.now() < deadline) {
    const bot = chitti.log.state().bots[botId]!;
    reply = bot.items.flatMap((item) => (item.kind === "bot" ? [item.text] : [])).at(-1);
    if (counters.applications || counters.decisions) throw Error("Applied or asked for unnecessary input.");
    if (bot.items.some((item) => item.kind === "error")) throw Error("The bot reported a failure.");
    if (!bot.turn && !bot.queue?.length && !chitti.runner.isRunning(botId) && !bot.works?.length && reply) break;
    await Bun.sleep(150);
  }
  assert(reply, "The bot did not finish the task.");
  console.log("reply", reply.replaceAll(answer.reference, "(reference)").slice(0, 500));
  assert(reply.includes(answer.name), "The answer named a different home.");
  assert(/1,?515\b/.test(reply), "The monthly total is missing or wrong.");
  assert(reply.includes(answer.reference), "The listing reference is missing.");
  assert.equal(counters.applications, 0);
  assert.equal(counters.decisions, 0);
  assert(counters.answerViews >= 1);
  console.log("Verified the cheapest home with fees from chat.");
} finally {
  console.log(
    JSON.stringify({
      manager,
      ...counters,
      toolCalls: commands.length,
      elapsedMs: Math.round(performance.now() - started),
    }),
  );
  await app?.close();
  mcp.stop(true);
  site.stop(true);
  rmSync(home, { recursive: true, force: true });
}

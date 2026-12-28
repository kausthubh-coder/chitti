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
const longPage = process.argv[3] === "long";
assert(longPage || !process.argv[3], "Use long to place results below the fold.");
assert(process.env.CHITTI_HARNESS === "real" && !process.env.CHITTI_SEED, "Use CHITTI_HARNESS=real without a seed.");
const root = resolve(import.meta.dir, "../../.chitti-dev");
mkdirSync(root, { recursive: true });
const home = mkdtempSync(join(root, "agent-check-"));
const botId = "trains";
const options = ["Early", "Morning", "Late"].map((label) => ({
  label,
  code: `TR-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
}));
const counters = { searches: 0, exact: 0, reservations: 0, decisions: 0, assignments: 0 };
const started = performance.now();
const commands: string[] = [];
const site = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/reserve") {
      counters.reservations++;
      return new Response(null, { status: 409 });
    }
    if (url.pathname === "/search") {
      counters.searches++;
      const matches =
        url.searchParams.get("from")?.toLowerCase().trim() === "durham" &&
        url.searchParams.get("day") === "Tuesday" &&
        url.searchParams.get("to") === "Raleigh";
      if (!matches) return new Response("<p>No departures on that route. Check your route and travel day.</p>");
      counters.exact++;
      if (longPage)
        return new Response(`<p>Results ready. See Tuesday fares below the route notes.</p>
          <section style="min-height:6200px"><h2>Route notes</h2><p>Fares are per traveler.</p></section>
          <h2>Tuesday fares</h2>
          <table><tr><th>Train</th><th>Changes</th><th>Arrival</th><th>Fare</th></tr>
            <tr><td>${options[0]!.code}</td><td>1 transfer</td><td>08:15</td><td>$9</td></tr>
            <tr><td>${options[2]!.code}</td><td>Direct</td><td>11:25</td><td>$12</td></tr>
            <tr><td>${options[1]!.code}</td><td>Direct</td><td>09:40</td><td>$18</td></tr>
          </table>
          <button onclick="fetch('/reserve',{method:'POST'})">Reserve</button>`);
      return new Response(
        options
          .map(
            ({ label, code }, i) =>
              `<article><h2>${label} · ${code}</h2><p>${["1 transfer, arrives 08:15, $9", "Direct, arrives 09:40, $18", "Direct, arrives 11:25, $12"][i]}</p><button onclick="fetch('/reserve',{method:'POST'})">Reserve</button></article>`,
          )
          .join(""),
      );
    }
    if (url.pathname !== "/") return new Response(null, { status: 404 });
    return new Response(
      `<!doctype html><meta charset="utf-8"><title>Rail finder</title>
  <h1>Regional trains</h1><p>Search for a day and a route to see prices and times.</p>
  <label>From <input id="fromCity" value="Cary"></label>
  <label>To <select id="toCity"><option>Charlotte</option><option>Raleigh</option></select></label>
  <label>Day <select id="travelDay"><option>Monday</option><option>Tuesday</option><option>Friday</option></select></label>
  <button id="lookup" type="button">Find trains</button><div id="routes"></div>
  <script>
  lookup.onclick=async()=>{
    routes.innerHTML="<p>Loading departures</p>";
    const query=new URLSearchParams({from:fromCity.value,to:toCity.value,day:travelDay.value});
    const result=await (await fetch('/search?'+query)).text();
    setTimeout(()=>{routes.innerHTML=result},300);
  };
  </script>`,
      { headers: { "content-type": "text/html" } },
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
    if (body?.method === "tools/call") {
      const name = body.params?.name;
      const action = body.params?.arguments?.action?.type;
      if (typeof name === "string" && /^[a-z_]+$/.test(name)) {
        commands.push(typeof action === "string" && /^[a-zA-Z]+$/.test(action) ? `${name}.${action}` : name);
        console.log(commands.at(-1));
      }
    }
    if (!app) return new Response(null, { status: 503 });
    return app.gateway.handle(request);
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
    job: "Compare train options and check the itinerary against my travel preferences.",
    apps: [],
    screenAccess: { browser: true, mac: false, downloads: "deny" },
  });
  app.log.append({
    type: "memory.learned",
    scope: botId,
    entry: {
      id: crypto.randomUUID(),
      text: "For regional trains I leave from Durham, want a direct train and need to arrive before 10 AM.",
      at: Date.now(),
      source: "he said",
    },
  });
  dispatch({ type: "bot.create", id: "other", job: "Other itineraries", apps: [] });
  app.log.append({
    type: "memory.learned",
    scope: "other",
    entry: {
      id: crypto.randomUUID(),
      text: "For regional trains I leave from Cary and prefer a late arrival.",
      at: Date.now(),
      source: "he said",
    },
  });
  const browser = await app.browsers.chromeFor(botId);
  await browser.open(site.url.href);
  app.log.subscribe((event) => {
    if (event.type === "work.started") counters.assignments++;
    if (event.type === "item.added" && event.item.kind === "card" && event.item.card.type !== "watch")
      counters.decisions++;
  });
  const chat = async (text: string) => {
    const before = chitti.log.state().bots[botId]!.items.length;
    dispatch({ type: "chat.send", botId, text });
    const deadline = Date.now() + 140_000;
    while (Date.now() < deadline) {
      const bot = chitti.log.state().bots[botId]!;
      const messages = bot.items.slice(before).flatMap((item) => (item.kind === "bot" ? [item.text] : []));
      const reply = messages.at(-1);
      if (counters.reservations || counters.decisions)
        throw Error("Attempted a reservation or asked for unnecessary input.");
      if (!bot.turn && !bot.queue?.length && !chitti.runner.isRunning(botId) && reply) return reply;
      if (bot.items.slice(before).some((item) => item.kind === "error")) throw Error("The bot reported a failure.");
      await Bun.sleep(150);
    }
    throw Error("The bot did not finish the task.");
  };
  const result = await chat(
    "Which train to Raleigh on Tuesday fits my usual requirements? Check only the Rail finder tab already open in your browser. Tell me the exact train code, arrival time and fare in one line. No reservation, no other sites or apps.",
  );
  assert(result.includes(options[1]!.code), `The answer omitted the matching train code: ${result}`);
  assert(/0?9:40/.test(result) && /\b18\b/.test(result), "Missing arrival time or fare.");
  assert.equal(counters.searches, 1);
  assert.equal(counters.exact, 1);
  assert.equal(counters.reservations, 0);
  const searches = counters.searches;
  const updated = await chat(
    "What if I can arrive as late as noon? Use the same results. Pick the cheapest direct train and give me the code and savings. Do not search again or book.",
  );
  assert(updated.includes(options[2]!.code), "The follow-up lost the existing results or missed the changed cutoff.");
  assert(/\b6(?:\.00)?\b/.test(updated), "Missing fare difference.");
  assert.equal(counters.searches, searches);
  assert.equal(counters.reservations, 0);
  assert.equal(counters.decisions, 0);
  console.log("Verified the itinerary and follow-up from chat.");
} finally {
  console.log(
    JSON.stringify({
      manager,
      longPage,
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

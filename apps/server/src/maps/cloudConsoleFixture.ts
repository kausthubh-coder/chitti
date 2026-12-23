import { labGoogle } from "../seed/labMaps.ts";
import type { Fetch } from "./google.ts";

export const CONSOLE_APIS = {
  "places-legacy": "Places API",
  "places-new": "Places API (New)",
  routes: "Routes API",
  "static-maps": "Maps Static API",
  directions: "Directions API",
  javascript: "Maps JavaScript API",
} as const;
type ApiId = keyof typeof CONSOLE_APIS;

type Quota = { id: string; api: ApiId; name: string; value: number };
type ApiKey = { id: string; name: string; value: string; apis: ApiId[] | null };

const QUOTAS: Quota[] = [
  { id: "search-day", api: "places-new", name: "SearchTextRequest per day", value: 75_000 },
  { id: "search-minute", api: "places-new", name: "SearchTextRequest per minute", value: 600 },
  { id: "nearby-day", api: "places-new", name: "SearchNearbyRequest per day", value: 75_000 },
  { id: "place-day", api: "places-new", name: "GetPlaceRequest per day", value: 125_000 },
  { id: "place-minute", api: "places-new", name: "GetPlaceRequest per minute", value: 600 },
  { id: "photo-day", api: "places-new", name: "GetPhotoMediaRequest per day", value: 175_000 },
  { id: "matrix-day", api: "routes", name: "ComputeRouteMatrix elements per day", value: 500_000 },
  { id: "matrix-minute", api: "routes", name: "ComputeRouteMatrix elements per minute", value: 3_000 },
  { id: "routes-day", api: "routes", name: "ComputeRoutes requests per day", value: 100_000 },
  { id: "static-day", api: "static-maps", name: "Static map requests per day", value: 100_000 },
  { id: "static-minute", api: "static-maps", name: "Static map requests per minute", value: 30_000 },
];

export type CloudConsole = ReturnType<typeof startCloudConsole>;

export function startCloudConsole(options: { accounts: string[]; slowKey?: boolean }) {
  const state = {
    account: options.accounts[0]!,
    terms: false,
    project: null as string | null,
    billing: false,
    apis: [] as ApiId[],
    keys: [] as ApiKey[],
    quotas: structuredClone(QUOTAS),
  };
  const did: string[] = [];
  const secrets: string[] = [];
  const places = labGoogle();
  let refusals = options.slowKey ? 1 : 0;

  const actions: Record<string, (input: Record<string, string>) => unknown> = {
    account: ({ email }) => {
      state.account = email!;
    },
    terms: () => {
      state.terms = true;
    },
    project: ({ name }) => {
      state.project = name!;
    },
    billing: () => {
      state.billing = true;
    },
    enable: ({ api }) => {
      if (!state.billing) return { needs: "billing" };
      state.apis.push(api as ApiId);
    },
    key: ({ name, apis }) => {
      const value = `AIzaSy${Buffer.from(crypto.getRandomValues(new Uint8Array(24)))
        .toString("base64url")
        .padEnd(33, "x")
        .slice(0, 33)}`;
      const id = crypto.randomUUID().slice(0, 8);
      state.keys.push({ id, name: name!, value, apis: apis ? (apis.split(",") as ApiId[]) : null });
      secrets.push(value);
      return { value };
    },
    restrict: ({ id, apis }) => {
      state.keys.find((key) => key.id === id)!.apis = apis ? (apis.split(",") as ApiId[]) : null;
    },
    quota: ({ id, value }) => {
      state.quotas.find((quota) => quota.id === id)!.value = Number(value);
    },
  };

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const { pathname } = new URL(request.url);
      if (pathname === "/do" && request.method === "POST") {
        const { action, ...input } = (await request.json()) as Record<string, string>;
        did.push([action, ...Object.values(input)].join(" "));
        const answer = actions[action!]?.(input) ?? {};
        return Response.json(answer);
      }
      if (pathname === "/state") return Response.json({ ...state, accounts: options.accounts, names: CONSOLE_APIS });
      return new Response(PAGE, { headers: { "content-type": "text/html; charset=utf-8" } });
    },
  });

  const google: Fetch = async (url, init) => {
    const headers = new Headers(init.headers);
    const value = headers.get("x-goog-api-key") ?? new URL(url).searchParams.get("key");
    const key = state.keys.find((entry) => entry.value === value);
    const api: ApiId = url.includes("staticmap") ? "static-maps" : url.includes("routes.") ? "routes" : "places-new";
    if (!key) return Response.json({ error: { status: "INVALID_ARGUMENT" } }, { status: 400 });
    if (!state.billing || !state.apis.includes(api) || (key.apis && !key.apis.includes(api)) || refusals-- > 0)
      return Response.json({ error: { status: "PERMISSION_DENIED" } }, { status: 403 });
    return places(url, init);
  };

  return {
    url: server.url.href,
    state,
    did,
    secrets,
    google,
    stop: () => server.stop(true),
  };
}

const PAGE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Cloud console</title>
<style>
  body{font:15px system-ui;margin:0;color:#202124}header{display:flex;gap:16px;align-items:center;padding:10px 20px;border-bottom:1px solid #dadce0}
  header b{font-size:18px}nav{display:flex;gap:14px;padding:10px 20px;background:#f1f3f4}main{padding:20px;max-width:820px}
  button{font:inherit;padding:7px 14px}input:not([type=checkbox]):not([type=radio]){font:inherit;padding:7px;min-width:320px}
  table{border-collapse:collapse}td,th{border:1px solid #dadce0;padding:7px 12px;text-align:left}label{display:block;margin:10px 0}
  dialog{border:1px solid #dadce0;border-radius:10px;padding:22px;min-width:440px}.warn{background:#fef7e0;padding:12px;border-radius:8px}
</style>
<header><b>Cloud console</b><span id="project"></span><span style="flex:1"></span><button id="account" aria-haspopup="menu"></button></header>
<nav><a href="/">Home</a><a href="/billing">Billing</a><a href="/library">API library</a><a href="/credentials">Keys &amp; Credentials</a><a href="/quotas">Quotas</a></nav>
<main></main><dialog></dialog>
<script>
const main = document.querySelector("main"), dialog = document.querySelector("dialog");
const escape = (text) => String(text).replace(/[&<>"]/g, (c) => "&#" + c.charCodeAt(0) + ";");
const act = async (action, input = {}) => (await fetch("/do", { method: "POST", body: JSON.stringify({ action, ...input }) })).json();
let state;
const on = (selector, run, root = document) => root.querySelectorAll(selector).forEach((element) => (element.onclick = () => run(element)));
const ask = (html, over = true) => { dialog.close(); dialog.innerHTML = html; over ? dialog.showModal() : dialog.show(); on("[data-close]", () => dialog.close(), dialog); };
const views = {
  "/": () => state.project
    ? "<h1>" + escape(state.project) + "</h1><p>Project selected. Billing is " + (state.billing ? "on" : "off") + ".</p><p>Enabled APIs: " + (state.apis.map((id) => state.names[id]).join(", ") || "none") + "</p>"
    : "<h1>Welcome</h1><p>Select a project to get started.</p><button id=create>Create project</button>",
  "/billing": () => state.billing
    ? "<h1>Billing</h1><p>Billing is on for this project.</p>"
    : "<h1>Billing</h1><p class=warn>This project has no billing account. To use Google Maps Platform, link a billing account. New customers get $300 in free trial credit.</p><button id=trial>Start free trial</button> <button id=link>Link a billing account</button>",
  "/library": () => "<h1>API library</h1><label>Search APIs <input id=search></label><ul id=apis></ul>",
  "/credentials": () => "<h1>Credentials</h1><button id=newKey>Create API key</button><h2>API keys</h2><table><tr><th>Name</th><th>Restrictions</th><th>Key</th><th>Actions</th></tr>" +
    state.keys.map((key) => "<tr><td>" + escape(key.name) + "</td><td>" + (key.apis ? key.apis.map((id) => state.names[id]).join(", ") : "None") + "</td><td id=value-" + key.id + "><button data-show=" + key.id + ">Show key</button></td><td><button data-edit=" + key.id + ">Edit API key</button></td></tr>").join("") + "</table>",
  "/quotas": () => "<h1>Quotas and system limits</h1><table><tr><th>API</th><th>Name</th><th>Value</th><th></th></tr>" +
    state.quotas.filter((quota) => state.apis.includes(quota.api)).map((quota) => "<tr><td>" + state.names[quota.api] + "</td><td>" + quota.name + "</td><td>" + quota.value.toLocaleString("en-US") + "</td><td><button aria-label='Edit " + quota.name + "' data-quota=" + quota.id + ">Edit</button></td></tr>").join("") + "</table>" + (state.apis.length ? "" : "<p>Enable an API to see its quotas.</p>"),
};
const restrictions = (chosen) => "<fieldset><legend>API restrictions</legend><label><input type=radio name=limit value=no " + (chosen ? "" : "checked") + "> Don't restrict key</label><label><input type=radio name=limit value=yes " + (chosen ? "checked" : "") + "> Restrict key</label><div id=pick " + (chosen ? "" : "hidden") + ">" +
  state.apis.map((id) => "<label><input type=checkbox name=api value=" + id + " " + (chosen?.includes(id) ? "checked" : "") + "> " + state.names[id] + "</label>").join("") + "</div></fieldset>";
const limited = () => dialog.querySelector("[value=yes]").checked ? [...dialog.querySelectorAll("[name=api]:checked")].map((box) => box.value).join(",") : "";
const limiting = () => dialog.querySelectorAll("[name=limit]").forEach((radio) => (radio.onchange = () => (dialog.querySelector("#pick").hidden = radio.value === "no")));
function listApis() {
  const found = Object.entries(state.names).filter(([, name]) => name.toLowerCase().includes((document.querySelector("#search").value || "").toLowerCase()));
  document.querySelector("#apis").innerHTML = found.map(([id, name]) => "<li style='margin:10px 0'>" + name + " " + (state.apis.includes(id) ? "<b>API enabled</b>" : "<button data-enable=" + id + " aria-label='Enable " + name + "'>Enable</button>") + "</li>").join("");
  on("[data-enable]", async (button) => { const { needs } = await act("enable", { api: button.dataset.enable }); if (needs) location.href = "/billing"; else { await load(); listApis(); } });
}
async function load() { state = await (await fetch("/state")).json(); }
async function draw() {
  await load();
  document.querySelector("#project").textContent = state.project ? "Project: " + state.project : "No project";
  const account = document.querySelector("#account");
  account.textContent = state.account;
  account.onclick = () => { ask("<h2>Google Account</h2><p>Signed in here:</p>" + state.accounts.map((email) => "<p><button data-email='" + email + "'>" + email + "</button></p>").join("") + "<button id=back>Close</button>"); on("#back", () => { dialog.close(); draw(); }, dialog); on("[data-email]", async (button) => { await act("account", { email: button.dataset.email }); location.href = "/"; }, dialog); };
  main.innerHTML = (views[location.pathname] ?? views["/"])();
  if (!state.terms) {
    ask("<h2>Welcome " + state.account + "</h2><p>To use the console, accept the Terms of Service.</p><label><input type=checkbox id=agree> I agree to the Cloud Platform Terms of Service</label><button id=go disabled>Agree and continue</button>", false);
    dialog.querySelector("#agree").onchange = ({ target }) => (dialog.querySelector("#go").disabled = !target.checked);
    on("#go", async () => { await act("terms"); dialog.close(); draw(); }, dialog);
  }
  on("#create", () => { ask("<h2>New project</h2><label>Project name <input id=name value='My Project 4471'></label><button id=make>Create</button> <button data-close>Cancel</button>"); on("#make", async () => { await act("project", { name: dialog.querySelector("#name").value }); dialog.close(); draw(); }, dialog); });
  on("#trial,#link", () => { ask("<h2>Payment method</h2><label>Card number <input name=cardnumber autocomplete=cc-number></label><label>Expiry <input autocomplete=cc-exp></label><button id=pay>Start and turn on billing</button> <button data-close>Cancel</button>"); on("#pay", async () => { await act("billing"); dialog.close(); draw(); }, dialog); });
  if (location.pathname === "/library") { document.querySelector("#search").oninput = listApis; listApis(); }
  on("#newKey", () => {
    ask("<h2>Create API key</h2><label>Name <input id=name value='API key " + (state.keys.length + 1) + "'></label>" + restrictions(null) + "<button id=make>Create</button> <button data-close>Cancel</button>");
    limiting();
    on("#make", async () => {
      const name = dialog.querySelector("#name").value, apis = limited();
      ask("<h2>API key created</h2><p>Use this key in your application by passing it with the key=API_KEY parameter.</p><label>Your API key <input id=made readonly></label><button id=copy>Copy</button> <button data-close>Close</button>");
      dialog.onclose = () => { dialog.onclose = null; draw(); };
      const { value } = await act("key", { name, apis });
      dialog.querySelector("#made").value = value;
      on("#copy", () => navigator.clipboard.writeText(value), dialog);
    }, dialog);
  });
  on("[data-show]", (button) => { const key = state.keys.find(({ id }) => id === button.dataset.show); document.querySelector("#value-" + key.id).textContent = key.value; });
  on("[data-edit]", (button) => { const key = state.keys.find(({ id }) => id === button.dataset.edit); ask("<h2>Edit API key</h2><p>" + escape(key.name) + "</p>" + restrictions(key.apis) + "<button id=save>Save</button> <button data-close>Cancel</button>"); limiting(); on("#save", async () => { await act("restrict", { id: key.id, apis: limited() }); dialog.close(); draw(); }, dialog); });
  on("[data-quota]", (button) => { const quota = state.quotas.find(({ id }) => id === button.dataset.quota); ask("<h2>Edit quota</h2><label>" + quota.name + " <input id=value inputmode=numeric value=" + quota.value + "></label><button id=save>Submit request</button> <button data-close>Cancel</button>"); on("#save", async () => { await act("quota", { id: quota.id, value: dialog.querySelector("#value").value }); dialog.close(); draw(); }, dialog); });
}
draw();
</script>`;

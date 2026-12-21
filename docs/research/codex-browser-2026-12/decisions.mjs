import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { isIP } from "node:net";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";

assert.ok(process.permission, "Run with Node permissions as described in README.md");
const bytes = readFileSync(resolve(process.argv[2], "scripts/browser-service.mjs"));
assert.equal(
  createHash("sha256").update(bytes).digest("hex"),
  "399d0c0db66bf39136c86e0a9a80db6151bd0a1e5392ad10bb8ec3c3fd56e214",
);
const source = bytes.toString("utf8");
const ranges = [
  [322576, 325162],
  [325237, 327005],
  [327053, 327499],
  [1124504, 1124564],
  [1339559, 1339686],
  [1499862, 1499948],
  [1502979, 1503475],
  [2124713, 2126370],
  [2315293, 2315430],
  [2315761, 2317208],
];
const functions = ranges.map(([a, b]) => source.slice(a, b)).join("\n");
const { route, defaultRoute, policy, sameDocument, validTargets, toolPolicy } = runInNewContext(
  functions + "\n({route:gBe, defaultRoute:one,policy:zQ,sameDocument:Gp,validTargets:bEe,toolPolicy:MF})",
  { URL, fBe: isIP, kF: new TextEncoder(), BF: 42, the: 63 },
  { timeout: 1000, contextCodeGeneration: { strings: false, wasm: false } },
);
const site = "https://school.example";
const sub = "https://app.school.example";
const peer = (id, ...openTabUrls) => ({
  id,
  type: id === "builtIn" ? "iab" : "extension",
  matchesPreferredExtension: id === "preferred",
  openTabUrls,
});
const vectors = [];
function verify(group, input, actual, expected) {
  assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected, group + " " + JSON.stringify(input));
  vectors.push({ group, input, expected });
}
function choose(url, browsers, expected) {
  verify("getForUrl", { url, browsers }, route(browsers, url), expected);
}
const builtin = peer("builtIn");
const preferred = peer("preferred");
choose(site, [preferred, builtin], "builtIn");
choose(site, [preferred, peer("second")], "preferred");
choose(site, [peer("second", site), builtin], "second");
choose(site + "/a#top", [peer("second", site + "/a#other"), peer("builtIn", site + "/b")], "second");
choose(site + "/a?x=2", [peer("builtIn", site + "/a?x=1"), peer("second", site + "/a?x=2")], "second");
choose(site + "/a?x=2", [peer("builtIn", site + "/b"), peer("second", site + "/a?x=3")], "second");
choose(site, [peer("builtIn", sub), peer("second", "http://school.example:8010")], "second");
choose(sub, [builtin, peer("second", site)], "second");
choose(site, [peer("second", site), peer("builtIn", site)], "builtIn");
choose(site, [peer("second", site), peer("preferred", site), builtin], "preferred");
choose("http://app.localhost:8000", [peer("second", "http://app.localhost:8000"), builtin], "builtIn");
choose("file:///example.txt", [peer("second", "file:///example.txt"), builtin], "builtIn");
const available = [
  { id: "ext", info: { type: "extension", metadata: { extensionInstanceId: "sample" } } },
  { id: "builtIn", info: { type: "iab" } },
];
const preference = { extensionInstanceId: "sample" };
verify("default", { available, preference }, defaultRoute(available, preference).id, "builtIn");
const regular = {
  access: "allow",
  uploads: "allow",
  downloads: "allow",
  fullCdpAccess: "allow",
  autoReview: "allow",
  persistentApproval: true,
  accessApprovalLifetime: "thread",
};
function check(url, requirements, config, changes) {
  verify("policy", { url, requirements, config }, policy(requirements, config, url), { ...regular, ...changes });
}
const deny = { access: "deny", uploads: "deny", downloads: "deny", fullCdpAccess: "deny", autoReview: "deny" };
check(site, {}, {}, {});
check(site, { defaultOriginPolicy: { access: "deny" } }, { origins: { [site]: { access: "allow" } } }, deny);
check(site, { origins: { [site]: { access: "allow" } } }, { origins: { [site]: { access: "deny" } } }, deny);
check(
  site,
  { origins: { [site]: { persistentApproval: false, accessApprovalLifetime: "turn" } } },
  {},
  { persistentApproval: false, accessApprovalLifetime: "turn" },
);
check(
  site,
  {},
  { default_origin_policy: { uploads: "deny", full_cdp_access: "deny" } },
  { uploads: "deny", fullCdpAccess: "deny" },
);
check(site, { origins: { "https://*.school.example": { access: "deny" } } }, {}, {});
check(sub, { origins: { "https://*.school.example": { access: "deny" } } }, {}, deny);
check(site, { origins: { "https://**.school.example": { access: "deny" } } }, {}, deny);
check(
  sub,
  { origins: { "https://*.school.example": { downloads: "deny" }, [sub]: { downloads: "allow" } } },
  {},
  { downloads: "deny" },
);
check(site + ":8443", { origins: { [site]: { access: "deny" } } }, {}, {});
check("http://school.example", { origins: { [site]: { access: "deny" } } }, {}, {});
check(site, { defaultOriginPolicy: { uploads: "deny" }, origins: { [site]: { uploads: "allow" } } }, {}, {});
check(
  site,
  {
    defaultOriginPolicy: { uploads: "deny" },
    origins: { [site]: { uploads: "allow" }, "https://SCHOOL.example:443": { uploads: "allow" } },
  },
  {},
  { uploads: "deny" },
);
for (const [webMcpEnabled, allowedWebMcpOrigins, deniedWebMcpOrigins, expected] of [
  [false, [], [], "default-denied"],
  [false, [site], [], "allowed"],
  [true, [site], [site], "site-denied"],
]) {
  const settings = { webMcpEnabled, allowedWebMcpOrigins, deniedWebMcpOrigins };
  verify("siteTools", { site, settings }, toolPolicy(site, settings), expected);
}
const page = { frameId: "a", loaderId: "1", url: site };
for (const change of [{}, { frameId: "b" }, { loaderId: "2" }, { url: site + "/next" }]) {
  const after = { ...page, ...change };
  verify("document", { page, after }, sameDocument(page, after), Object.keys(change).length === 0);
}
const name = { id: "name", selector: "#name" };
const fields = [name];
for (const [input, expected] of [
  [{ fields }, true],
  [{ fields: [name, { ...name, id: "other" }] }, false],
  [{ fields: [name, { ...name, selector: "#other" }] }, false],
  [{ fields, submit: { action: "click", selector: "#name" } }, false],
  [{ fields, submit: { action: "press_enter", selector: "#name" } }, true],
  [
    {
      fields,
      options: [
        { id: "a", field_ids: ["missing"] },
        { id: "b", selector: "#b" },
      ],
    },
    false,
  ],
]) {
  verify("targetConsistency", input, validTargets(input), expected);
}
const permissions = [
  [2124568, 2124690],
  [2126370, 2126473],
  [2126654, 2126736],
  [2127134, 2136281],
  [2136894, 2139384],
  [2140236, 2142008],
  [2142513, 2144003],
];
const permissionFunctions = permissions.map(([a, b]) => source.slice(a, b)).join("\n");
const { Preferences, persist } = runInNewContext(
  functions + "\n" + permissionFunctions + "\n({Preferences:cm,persist:BAe})",
  { URL, kF: new TextEncoder(), BF: 42, the: 63 },
  { timeout: 1000, contextCodeGeneration: { strings: false, wasm: false } },
);
const origin = { kind: "origin", origin: site };
const upload = { kind: "fileTransfer", transferKind: "upload", origin: site };
const full = { kind: "fullCdp", origin: site };
const turnOnly = { defaultOriginPolicy: { accessApprovalLifetime: "turn" } };
const noSave = { defaultOriginPolicy: { persistentApproval: false } };
const allow = { origins: { allowed: [site] } };
const block = { origins: { denied: [site] } };
const automatic = { approval_mode: "never_ask" };
function memory(values) {
  let data = structuredClone(values);
  return {
    get: async (key) => data[key],
    readSnapshot: async () => structuredClone(data),
    update: async (fn) => {
      data = fn(data);
    },
    set: async (key, value) => {
      data[key] = value;
    },
  };
}
async function decision(input, expected) {
  const { global = {}, chat = {}, requirements = {}, resource = origin, answer, advance = false } = input;
  const session = memory(chat);
  const config = {
    global: memory(global),
    session: () => session,
    readRequirements: async () => ({ requirements: { browserUse: requirements } }),
    readAll: async () => ({ config: { browser_use: {} } }),
  };
  const prefs = new Preferences(config, {});
  const sessionId = "fixture" + vectors.length;
  const ctx = { resource, preferenceSessionId: sessionId, turn: { sessionId, turnId: "first" } };
  if (answer) await persist(ctx, answer, config);
  if (advance) ctx.turn.turnId = "second";
  const result = await prefs.maybeAutoAnswerBrowserUseRequest(ctx);
  verify("savedDecision", { resource, ...input }, result == null ? null : [result.decision, result.scope], expected);
}
const accepted = { action: "accept" };
const saved = { action: "accept", _meta: { persist: "always" } };
await decision({}, null);
await decision({ global: block, chat: allow }, ["deny", "global"]);
await decision({ chat: block, global: automatic }, ["deny", "conversation"]);
await decision({ chat: block, global: allow }, ["approve", "global"]);
await decision({ chat: block, global: { origins: { allowed: ["https://*.example"] } } }, ["deny", "conversation"]);
await decision({ global: automatic, requirements: { allowGlobalPersistentApproval: false } }, null);
await decision({ global: allow, requirements: noSave }, null);
await decision({ resource: upload, global: allow }, null);
await decision({ resource: full, global: allow }, null);
await decision({ answer: accepted }, ["approve", "conversation"]);
await decision({ answer: saved }, ["approve", "global"]);
await decision({ answer: saved, requirements: noSave }, ["approve", "conversation"]);
await decision({ answer: { action: "decline" } }, ["deny", "conversation"]);
await decision({ answer: { action: "cancel" } }, null);
await decision({ answer: accepted, requirements: turnOnly }, ["approve", "turn"]);
await decision({ answer: accepted, requirements: turnOnly, advance: true }, null);
await decision({ resource: upload, answer: accepted }, null);
await decision({ resource: upload, answer: { action: "accept", _meta: { persist: "session" } } }, [
  "approve",
  "conversation",
]);
await decision({ resource: full, answer: accepted }, ["approve", "conversation"]);
await decision({ resource: { kind: "siwc", accountKey: "example", origin: site }, answer: saved }, [
  "approve",
  "global",
]);
await decision(
  {
    resource: { kind: "siwc", accountKey: "other", origin: site },
    global: { siwc: { allowed: [JSON.stringify(["example", site])] } },
  },
  null,
);
if (process.argv[3] === "--print") console.log(JSON.stringify(vectors, null, 2));
else {
  assert.deepEqual(vectors, JSON.parse(readFileSync(new URL("./decisions.json", import.meta.url), "utf8")));
  console.log("PASS", vectors.length, "isolated decisions");
}

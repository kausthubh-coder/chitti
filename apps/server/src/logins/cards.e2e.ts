import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChatItemOf } from "@chitti/core/protocol";
import { createCards } from "../cards/cards.ts";
import { decide } from "../commands/commands.logic.ts";
import { openEventLog } from "../events/eventLog.ts";
import { createLeases } from "../leases/leases.ts";
import { startCheckoutSite } from "./checkoutFixture.ts";
import { chittiChrome } from "./chittiChrome.ts";
import { fakeOp, fakeToken } from "./fakeOp.ts";
import { loginTools } from "./loginTools.ts";
import { passkeyStore } from "./passkeys.ts";
import { onePassword } from "./vault.ts";

const dir = mkdtempSync(join(tmpdir(), "chitti-cards-e2e-"));
const CARD = {
  id: "visa",
  title: "Travel Visa",
  number: "4242424242424242",
  expiry: "202909",
  code: "731",
  name: "Rowan Test",
};
const site = startCheckoutSite();
const chrome = chittiChrome({ profileDir: join(dir, "chrome"), headless: true });
const log = openEventLog(join(dir, "events.sqlite"));
const newId = () => crypto.randomUUID();
log.append(...decide(log.state(), { type: "bot.create", id: "errands", about: "", apps: [] }, Date.now(), newId));
const op = fakeOp([], ["agent"], [CARD, { ...CARD, id: "amex", title: "Other card", number: "378282246310005" }]);
const { tools, choices } = loginTools({
  leases: createLeases(log),
  chromeFor: async () => chrome,
  vault: onePassword(fakeToken(), op.command),
  passkeys: passkeyStore(join(dir, "passkeys.enc"), async () => Buffer.alloc(32, 7)),
  log,
  cards: createCards(log, newId, 60_000),
});
const fillCard = tools.find((tool) => tool.name === "fill_card")!;
const heard: string[] = [];
let failed = 0;
function check(ok: unknown, label: string) {
  console.log(`${ok ? "ok" : "FAILED"}: ${label}`);
  if (!ok) failed++;
}

const tab = await chrome.open("about:blank");
const evaluate = async (expression: string) => {
  const cdp = await chrome.connect(tab);
  try {
    const { result } = await cdp.send<{ result: { value?: unknown } }>("Runtime.evaluate", {
      expression,
      returnByValue: true,
    });
    return result.value;
  } finally {
    cdp.close();
  }
};
async function go(url: string) {
  const cdp = await chrome.connect(tab);
  await cdp.send("Page.navigate", { url });
  cdp.close();
  for (let n = 0; n < 60 && (await chrome.pages()).find((p) => p.id === tab.id)?.url !== url; n++) await Bun.sleep(50);
  await Bun.sleep(800);
}
async function run(input: { fields?: Record<string, string> } = {}) {
  const result = await fillCard.run(
    { site: new URL(site.url).hostname, reason: "Buy the Atlas guide for Mira, $24.50.", ...input },
    { botId: "errands", signal: new AbortController().signal },
  );
  heard.push(result);
  return result;
}
const LABELS: Record<string, string> = {
  number: "Card number",
  expiry: "Expiry",
  month: "Month",
  year: "Year",
  code: "Security code",
  name: "Name on card",
};
function nominate(listing: string) {
  const refs = new Map([...listing.matchAll(/^(\w+-\d+) \S+ "(.*?)"/gm)].map(([, ref, label]) => [label!, ref!]));
  return Object.fromEntries(
    Object.entries(LABELS).flatMap(([name, label]) => (refs.has(label) ? [[name, refs.get(label)!]] : [])),
  );
}
const openCard = async () => {
  for (let n = 0; n < 200; n++) {
    const card = log
      .state()
      .bots.errands!.items.findLast((i): i is ChatItemOf<"card"> => i.kind === "card" && !i.answer);
    if (card) return card;
    await Bun.sleep(50);
  }
  throw new Error("no card");
};
async function pick(title: string | null) {
  const item = await openCard();
  const choice = choices(item.id)?.find((entry) => entry.title === title)?.ref;
  log.commit(newId(), (state) =>
    decide(
      state,
      {
        type: "card.answer",
        botId: "errands",
        itemId: item.id,
        answer: { type: "login-permission", decision: choice ? "once" : "no", ...(choice ? { choice } : {}) },
      },
      Date.now(),
      newId,
    ),
  );
  return item;
}
async function buy(path: string) {
  await go(`${site.url}${path}`);
  const pending = run({ fields: nominate(await run()) });
  const item = await pick("Travel Visa");
  const result = await pending;
  check(site.orders.length === 0, `${path}: filling the card buys nothing`);
  const shown = await evaluate(
    `[...document.querySelectorAll("input")].filter((field) => !field.getAttribute("autocomplete").includes("one-time-code")).map((field) => field.name).join()`,
  );
  check(shown === "name", `${path}: every card field on the page except the name is marked for hiding`);
  await evaluate(`document.querySelector("button").click()`);
  for (let n = 0; n < 40 && !site.orders.length; n++) await Bun.sleep(50);
  return { item, result, order: site.orders.pop() };
}

try {
  const plain = await buy("/checkout");
  check(plain.result.includes('Chitti filled the saved card "Travel Visa"'), "the bot hears which card was filled");
  check(
    JSON.stringify(plain.order) ===
      JSON.stringify({ number: "4242 4242 4242 4242", expiry: "09/29", code: "731", name: "Rowan Test" }),
    "one form: number, expiry, code and name arrive, with the page's own spacing",
  );
  const dropdowns = await buy("/dropdowns");
  check(
    dropdowns.order?.month === "8" && dropdowns.order.year === "2029" && dropdowns.order.code === "731",
    "month and year dropdowns: picks by the month's name, not its position",
  );
  const framed = await buy("/framed");
  check(
    framed.order?.number === "4242 4242 4242 4242" &&
      framed.order.expiry === "09/29" &&
      framed.order.code === "731" &&
      framed.order.name === "Rowan Test",
    "each field in its own frame on another site",
  );
  check(
    framed.item.card.type === "login-permission" && framed.item.card.frames?.join() === "pay.localhost",
    "his card names the site the frames belong to",
  );
  await go(`${site.url}/account`);
  const short = await run();
  const unfit = run({ fields: { number: /^(\w+-\d+)/m.exec(short.split("\n")[1]!)![1]! } });
  await pick("Travel Visa");
  check((await unfit).includes("need_you"), "a field the card doesn't fit goes to him");
  check((await evaluate(`document.querySelector("input").value`)) === "", "and nothing was typed there");
  await go(`${site.url}/checkout`);
  const refused = run({ fields: nominate(await run()) });
  await pick(null);
  check((await refused).startsWith("He said no"), "No stops the bot");
  check((await run()).startsWith("He said no"), "and it isn't asked again until he writes");
  check(
    (await evaluate(`[...document.querySelectorAll("input")].map((field) => field.value).join("")`)) === "",
    "and nothing was typed",
  );
  const stored = readdirSync(dir)
    .filter((name) => name.startsWith("events.sqlite"))
    .map((name) => readFileSync(join(dir, name)).toString("latin1"));
  const secrets = [CARD.number, "4242 4242 4242 4242"];
  check(
    ![...stored, ...heard].some((text) => secrets.some((secret) => text.includes(secret))),
    "the card number is in no event log file and no tool result",
  );
} finally {
  await chrome.quit();
  site.stop();
  log.close();
  rmSync(dir, { recursive: true, force: true });
}
if (failed) process.exit(1);
console.log("All saved-card checks passed.");

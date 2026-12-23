import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChatItemOf } from "@chitti/core/protocol";
import { captureApprovalShot } from "../approvals/shots.ts";
import { testPermissions } from "../approvals/testPermissions.ts";
import { createCards } from "../cards/cards.ts";
import { decide } from "../commands/commands.logic.ts";
import { openEventLog } from "../events/eventLog.ts";
import { createLeases } from "../leases/leases.ts";
import { createBrowsers } from "../screen/browsers.ts";
import { startCheckoutSite } from "./checkoutFixture.ts";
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
const OTHER = { ...CARD, id: "other", title: "Other card", number: "5105105105105100", expiry: "203111", code: "908" };
const shots = ".agents/reports/fill-card";
mkdirSync(shots, { recursive: true });
const site = startCheckoutSite();
const browsers = createBrowsers({ home: dir, headless: true });
const chrome = await browsers.chromeFor("errands");
const log = openEventLog(join(dir, "events.sqlite"));
const newId = () => crypto.randomUUID();
log.append(...decide(log.state(), { type: "bot.create", id: "errands", job: "", apps: [] }, Date.now(), newId));
const op = fakeOp([], ["agent"], [CARD, OTHER]);
let beforeRead: (() => Promise<unknown>) | null = null;
const { tools, choices } = loginTools({
  leases: createLeases(log),
  chromeFor: async () => chrome,
  vault: onePassword(fakeToken(), async (...args) => {
    const act = beforeRead;
    beforeRead = null;
    await act?.();
    return op.command(...args);
  }),
  passkeys: passkeyStore(join(dir, "passkeys.enc"), async () => Buffer.alloc(32, 7)),
  log,
  cards: createCards(log, newId, 60_000),
  permissions: testPermissions(log),
  accounts: null,
  emailedCode: async () => null,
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
async function inEveryFrame<T>(expression: string) {
  const cdp = await chrome.connect(tab);
  try {
    const sessions: (string | undefined)[] = [undefined];
    cdp.on("Target.attachedToTarget", (event) => sessions.push(event.sessionId as string));
    await cdp.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
    await Bun.sleep(200);
    return await Promise.all(
      sessions.map(async (session) => {
        const { result } = await cdp.send<{ result: { value: T } }>(
          "Runtime.evaluate",
          { expression, returnByValue: true },
          session,
        );
        return result.value;
      }),
    );
  } finally {
    cdp.close();
  }
}
const typedNow = async () =>
  (await inEveryFrame<string>(`[...document.querySelectorAll("input")].map((field) => field.value).join("")`)).join("");
async function picture(name: string | null) {
  await inEveryFrame(`document.activeElement?.blur()`);
  await Bun.sleep(300);
  const cdp = await chrome.connect(tab);
  try {
    const { data } = await cdp.send<{ data: string }>("Page.captureScreenshot", { format: "png" });
    const bytes = Buffer.from(data, "base64");
    if (name) writeFileSync(join(shots, `${name}.png`), bytes);
    return bytes;
  } finally {
    cdp.close();
  }
}
async function buy(path: string) {
  await go(`${site.url}${path}`);
  const pending = run({ fields: nominate(await run()) });
  const item = await pick("Travel Visa");
  const result = await pending;
  check(site.orders.length === 0, `${path}: filling the card buys nothing`);
  const shown = await evaluate(
    `[...document.querySelectorAll("input")].filter((field) => !field.getAttribute("autocomplete")?.includes("one-time-code")).map((field) => field.name).join()`,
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
  await go(`${site.url}/checkout`);
  const listedFields = nominate(await run());
  const twin = await chrome.open(`${site.url}/checkout?again`);
  const twinPage = await chrome.connect(twin);
  await twinPage.send("Runtime.evaluate", {
    expression: `document.body.textContent = "Your receipt"; history.replaceState(null, "", "/checkout")`,
  });
  await twinPage.send("Page.bringToFront");
  twinPage.close();
  await Bun.sleep(300);
  const beside = run({ fields: listedFields });
  await pick("Travel Visa");
  check(
    (await beside).includes('Chitti filled the saved card "Travel Visa"'),
    "the checkout's own tab is filled while another tab on the same address is in front",
  );
  await chrome.close(twin);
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
  for (const path of ["/unhinted", "/unhinted-framed"]) {
    const pictures = [];
    for (const title of ["Travel Visa", "Other card"]) {
      await go(`${site.url}${path}`);
      const filling = run({ fields: nominate(await run()) });
      await pick(title);
      check((await filling).includes(`"${title}"`), `${path}: fills ${title} without any hint from the page`);
      pictures.push(await picture(`${path.slice(1)}-${title.split(" ")[0]!.toLowerCase()}`));
    }
    check(pictures[0]!.equals(pictures[1]!), `${path}: the picture is the same for two different cards`);
    await evaluate(`document.querySelector("[name=name]").value = "Someone Else"`);
    check(!pictures[1]!.equals(await picture(null)), `${path}: and a change he may see does show in it`);
  }

  const totalOnPage = async () =>
    (await captureApprovalShot(chrome, dir, "errands", newId(), site.url, `${site.url}/framed`))?.total;
  await go(`${site.url}/framed`);
  check((await totalOnPage()) === "$24.50", "the pay card can read the total on the page");
  await inEveryFrame(`if (top !== self) document.body.insertAdjacentHTML("beforeend", "<p>Total $31.00</p>")`);
  check((await totalOnPage()) === null, "two different totals say nothing");
  await evaluate(`document.querySelector("b").remove()`);
  check((await totalOnPage()) === "$31.00", "and a total that is only in the payment frame is read there");

  await go(`${site.url}/declined`);
  const first = run({ fields: nominate(await run()) });
  const firstCard = await pick("Travel Visa");
  await first;
  const again = run({ fields: nominate(await run()) });
  const secondCard = await pick(null);
  check(secondCard.id !== firstCard.id, "filling the same page again asks again");
  check((await again).startsWith("He said no"), "and stops at his No");
  log.commit(newId(), (state) =>
    decide(state, { type: "chat.send", botId: "errands", text: "Go on." }, Date.now(), newId),
  );
  await evaluate(`document.querySelector("button").click()`);
  await Bun.sleep(1000);
  const retry = run({ fields: nominate(await run()) });
  const retryCard = await openCard();
  check(
    ![firstCard.id, secondCard.id].includes(retryCard.id) && (await typedNow()) === "",
    "after a declined payment a retry waits for a new pick with nothing typed",
  );
  await pick("Other card");
  check((await retry).includes('"Other card"'), "and fills only the card he picks this time");

  const moves: [string, string, string][] = [
    [
      "/checkout",
      "the page moves to another site",
      `location.href = "http://localhost:${new URL(site.url).port}/checkout"`,
    ],
    ["/framed", "a frame moves to another site", `document.querySelector("iframe").src = "${site.url}/field/number"`],
  ];
  for (const [path, what, move] of moves)
    for (const when of ["before his pick", "after his pick"]) {
      await go(`${site.url}${path}`);
      const moving = run({ fields: nominate(await run()) });
      await openCard();
      const leave = async () => {
        await evaluate(move);
        await Bun.sleep(1000);
      };
      if (when === "before his pick") await leave();
      else beforeRead = leave;
      await pick("Travel Visa");
      const result = await moving;
      check(!result.includes("Chitti filled") && (await typedNow()) === "", `${what} ${when}: nothing is typed`);
    }
  check(site.orders.length === 0, "none of that placed an order");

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
  const secrets = [CARD.number, "4242 4242 4242 4242", OTHER.number, "5105 1051 0510 5100"];
  check(
    ![...stored, ...heard].some((text) => secrets.some((secret) => text.includes(secret))),
    "the card number is in no event log file and no tool result",
  );
} finally {
  await browsers.close();
  site.stop();
  log.close();
  rmSync(dir, { recursive: true, force: true });
}
if (failed) process.exit(1);
console.log("All saved-card checks passed.");

import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, firefox } from "playwright-core";
import { readEnv, root } from "../checkout.mjs";

const [base = "http://127.0.0.1:5401", engine = "chromium", widthArg = "390", theme = "light"] = process.argv.slice(2);
const width = Number(widthArg);
const api = `http://127.0.0.1:${readEnv().PORT}`;
const out = join(root, ".agents", "reports", "approvals");
mkdirSync(out, { recursive: true });
const prefix = `${engine}-${width}-${theme}`;

const state = async () => (await fetch(`${api}/api/state`)).json();
const openDrafts = async () =>
  Object.values((await state()).cards)
    .filter(
      (c) =>
        c.botId === "inbox" &&
        c.status === "open" &&
        c.card.type === "approval" &&
        c.card.about?.kind === "email" &&
        c.card.about.email.from === "kaust@school.edu",
    )
    .sort((a, b) => a.postedSeq - b.postedSeq);

const browser =
  engine === "firefox"
    ? await firefox.launch({ headless: true })
    : await chromium.launch({ channel: "chrome", headless: true });
try {
  const context = await browser.newContext({
    viewport: { width, height: width === 390 ? 844 : 900 },
    colorScheme: theme,
  });
  await context.addInitScript((value) => localStorage.setItem("chitti-theme", value), theme);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));

  const drafts = await openDrafts();
  assert.equal(drafts.length, 3, "the lab seed has three open drafts from one address");
  await page.goto(`${base}/b/inbox`);
  const group = page.locator(".acard:has(.cits)");
  await group.waitFor();
  await page.getByRole("button", { name: "Send 3", exact: true }).waitFor();
  assert.equal(await group.locator(".cit").count(), 3);
  const toBottom = () =>
    page.evaluate(() => {
      for (const el of document.querySelectorAll(".scroll")) el.scrollTop = el.scrollHeight;
    });
  await toBottom();
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(out, `${prefix}-1-group-of-3.png`) });
  await group.screenshot({ path: join(out, `${prefix}-1-group-of-3-card.png`) });

  const middle = drafts[1];
  const res = await fetch(`${api}/api/commands`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      commandId: `notif-${Date.now().toString(36)}`,
      command: { type: "card.answer", botId: "inbox", itemId: middle.id, answer: { type: "decline" } },
    }),
  });
  assert.equal(res.ok, true);
  await page.getByRole("button", { name: "Send 2", exact: true }).waitFor();
  await toBottom();
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(out, `${prefix}-2-one-dropped.png`) });
  await group.screenshot({ path: join(out, `${prefix}-2-one-dropped-card.png`) });

  await page.getByRole("button", { name: "Send 2", exact: true }).click();
  await group.waitFor({ state: "detached" });
  const after = (await state()).cards;
  const approved = [drafts[0], drafts[2]].map((d) => after[d.id]);
  for (const card of approved) {
    assert.equal(card.status, "answered");
    assert.equal(card.close.answer.type, "approve");
    assert.equal(card.close.together, 2);
  }
  assert.equal(after[middle.id].close.answer.type, "decline");
  await page.waitForTimeout(400);
  await toBottom();
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(out, `${prefix}-3-after-one-yes.png`) });

  await page.goto(`${base}/history`);
  await page.getByRole("radio", { name: "You decided" }).check();
  const answers = page.getByRole("button", { name: /You said (yes|no)/ });
  await answers.first().waitFor();
  const rows = await answers.count();
  assert.ok(rows >= 7, `history lists the seeded and new decisions (${rows})`);
  await page.screenshot({ path: join(out, `${prefix}-4-history.png`) });
  await answers.first().click();
  await page.locator(".kept .cletter").waitFor();
  await page.screenshot({ path: join(out, `${prefix}-5-history-open.png`) });

  assert.deepEqual(errors, []);
  console.log(`ok ${prefix}: group of 3, one dropped from a notification, one yes sent 2, history shows ${rows}`);
} finally {
  await browser.close();
}

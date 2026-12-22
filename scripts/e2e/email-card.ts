import assert from "node:assert/strict";
import type { ApprovalCard, EmailDraft } from "@chitti/core/protocol";
import { checkChat } from "./chat-fixture.ts";

const editable: ("to" | "cc" | "subject" | "body")[] = ["to", "cc", "subject", "body"];
const card = (title: string, email: EmailDraft, rows: [string, string][] = []): ApprovalCard => ({
  type: "approval",
  action: "send",
  title,
  rows: [["Account", "gmail/school (sam@school.edu)"], ...rows],
  about: { kind: "email", email: { from: "sam@school.edu", ...email }, editable },
  confirm: "Send",
  decline: "Not now",
});
const dinner = card(
  "Send the dinner plan to your study group?",
  {
    to: ["Maya Chen <maya@school.edu>", "Jordan Lee <jordan@school.edu>"],
    cc: [],
    subject: "Dinner tonight",
    body: "Dinner at 7? Thai Garden is an 8 minute walk.",
  },
  [["Attachments", "menu.pdf"]],
);
const LETTER = `Dinner at 7:30, not 7.\n\n${"Thai Garden is an 8 minute walk and they hold a table for ten minutes. ".repeat(14)}\n\nSam`;

await checkChat("email-card", async ({ page, chitti, base, shot, touch }) => {
  const post = (botId: string, id: string, asked: ApprovalCard) =>
    chitti.log.append({
      type: "item.added",
      item: { kind: "card", answer: null, id, botId, at: Date.now(), waiter: { kind: "message" }, card: asked },
    });
  const answerOf = (id: string) => chitti.log.state().cards[id]?.close?.answer;
  const until = async (done: () => boolean, what: string) => {
    for (let i = 0; i < 80 && !done(); i++) await Bun.sleep(50);
    assert(done(), what);
  };

  post("research", "dinner", dinner);
  await page.goto(`${base}/b/research`);
  const asked = page.locator("#request-dinner");
  const field = (name: string) => asked.getByRole("textbox", { name, exact: true });
  const press = (name: string) => asked.getByRole("button", { name, exact: true }).click();
  await asked.getByText("New email").waitFor();
  await shot("asked");

  await press("Edit");
  assert.equal(await field("Message").inputValue(), dinner.about?.kind === "email" ? dinner.about.email.body : "");
  await until(() => chitti.log.state().cards.dinner?.editing === true, "The server knows he is editing");
  await shot("editing");
  await field("To").fill("Maya Chen <maya@school.edu>, jordan");
  await press("Send");
  await asked.getByText(`"jordan" isn't an email address.`).waitFor();
  assert.equal(answerOf("dinner"), undefined);
  await shot("bad-address");

  await press("Cancel");
  await asked.getByText("Jordan Lee <jordan@school.edu>").waitFor();
  await until(() => !chitti.log.state().cards.dinner?.editing, "The server knows he stopped");

  await press("Edit");
  await field("Cc").fill("Priya Shah <priya@school.edu>");
  await field("Subject").fill("Dinner at 7:30");
  await field("Message").fill(LETTER);
  if (touch) await page.getByRole("button", { name: /^Back/ }).click();
  else await page.locator('[data-chat="cto"]').click();
  await asked.waitFor({ state: "detached" });
  await page.locator('[data-chat="research"]').first().click();
  await asked.waitFor();
  assert.equal(await field("Message").inputValue(), LETTER);
  await field("Message").press("End");
  await shot("long");
  const send = asked.getByRole("button", { name: "Send", exact: true });
  await field("Subject").scrollIntoViewIfNeeded();
  assert(await send.evaluate((node) => node.getBoundingClientRect().bottom < innerHeight), "Send stays on screen");
  await send.dblclick();
  await until(() => answerOf("dinner") !== undefined, "Send answers the card");
  assert.deepEqual(answerOf("dinner"), {
    type: "approve",
    email: {
      to: ["Maya Chen <maya@school.edu>", "Jordan Lee <jordan@school.edu>"],
      cc: ["Priya Shah <priya@school.edu>"],
      subject: "Dinner at 7:30",
      body: LETTER,
    },
  });
  await page.evaluate(() => getSelection()?.removeAllRanges());
  const thing = page.locator(".acard.thing", { hasText: "Dinner at 7:30" });
  await thing.getByRole("button").first().click();
  await thing.getByText("Changed by you").waitFor();
  await shot("sent");

  await page.goto(`${base}/b/inbox`);
  const list = page.locator(".acard", { has: page.locator(".cits") });
  const [first, second] = [list.locator(".cit").nth(0), list.locator(".cit").nth(1)];
  await second.getByRole("button", { name: "Edit", exact: true }).click();
  await second.getByRole("textbox", { name: "Subject", exact: true }).fill("Changed in the list");
  await shot("list");
  const ids = [await first.getAttribute("id"), await second.getAttribute("id")].map((id) => id!.slice(8));
  await list.getByRole("button", { name: /^(Send|Approve) \d+$/ }).click();
  await until(() => ids.every((id) => answerOf(id)), "Every email is answered");
  assert.deepEqual(answerOf(ids[0]!), { type: "approve" });
  const changed = answerOf(ids[1]!);
  assert(changed?.type === "approve" && changed.email?.subject === "Changed in the list");
});

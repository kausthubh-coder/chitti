import assert from "node:assert/strict";
import { bookedRows } from "@chitti/core/bookings.logic";
import { forEveryApp } from "@chitti/core/dynamicCard.logic";
import type { BookingBlock, Card, CardBlock, FlightBlock } from "@chitti/core/protocol";
import { checkChat } from "./chat-fixture.ts";

const out: FlightBlock = {
  type: "flight",
  airline: "Delta",
  number: "DL 1234",
  from: { code: "RDU", city: "Raleigh", at: "2027-01-08T18:05-05:00", terminal: "2", gate: "C7" },
  to: { code: "SFO", city: "San Francisco", at: "2027-01-08T21:15-08:00", terminal: "1" },
  seat: "14C",
  status: "on_time",
  confirmation: "GHX4QT",
};
const home: FlightBlock = {
  type: "flight",
  airline: "Delta",
  number: "DL 880",
  from: { code: "SFO", city: "San Francisco", at: "2027-01-10T22:40-08:00", terminal: "1", gate: "B12" },
  to: { code: "RDU", city: "Raleigh", at: "2027-01-11T06:20-05:00", terminal: "2" },
  status: "delayed",
};
const table: BookingBlock = {
  type: "booking",
  place: "Thai Garden",
  date: "2027-01-09",
  time: "19:30",
  people: 4,
  address: "1710 Hillsborough St, Raleigh, NC 27607",
  confirmation: "TG-4471",
  status: "confirmed",
};
const stay: BookingBlock = {
  type: "booking",
  place: "Hotel Vera, San Francisco",
  date: "2027-01-08",
  end_date: "2027-01-10",
  people: 2,
  details: "Queen room, high floor",
};

await checkChat("booked-cards", async ({ page, chitti, base, shot }) => {
  const post = (id: string, card: Card) =>
    chitti.log.append({
      type: "item.added",
      item: { kind: "card", answer: null, id, botId: "research", at: Date.now(), waiter: { kind: "message" }, card },
    });
  const show = (id: string, title: string, blocks: CardBlock[]) =>
    post(id, forEveryApp({ type: "dynamic", title, blocks, submit: "Send", dismiss: "Not now" }));
  const card = (id: string) => page.locator(`#request-${id}`);

  show("table", "Your table tonight", [table]);
  show("trip", "Your trip to San Francisco", [out, home]);
  show("bare", "Your flight", [
    {
      type: "flight",
      airline: "United",
      number: "UA 838",
      from: { code: "NRT", at: "2027-01-10T17:05" },
      to: { code: "SFO", at: "2027-01-10T09:25" },
    },
  ]);
  await page.goto(`${base}/b/research`);
  await card("bare").getByText("United UA 838").waitFor();
  assert.equal(await card("table").locator(".ct").count(), 1, "One booking needs no second title");
  assert.deepEqual(await card("trip").locator(".ct").allInnerTexts(), [
    "Your trip to San Francisco",
    "Delta DL 1234",
    "Delta DL 880",
  ]);
  await card("trip").getByText("+1 day").waitFor();
  await card("trip").getByText("6h 10m").waitFor();
  assert.equal(await card("bare").locator(".broute p small").count(), 0, "No length without both offsets");
  assert.equal(await card("bare").locator("strong").count(), 0, "No status when the bot has none");
  const color = (text: string) =>
    card("trip")
      .getByText(text, { exact: true })
      .evaluate((el) => getComputedStyle(el).color);
  assert.notEqual(await color("On time"), await color("Delayed"));
  await shot("shown");
  await card("table").scrollIntoViewIfNeeded();
  await shot("table");

  post("stay", {
    type: "approval",
    action: "pay",
    title: "Book Hotel Vera for two nights?",
    site: "https://hotelvera.example",
    payment: { amount: "$412.60", card: "Visa ending 4242" },
    rows: [...bookedRows(stay), ["Cancel by", "Jan 7"]],
    booking: stay,
    confirm: "Pay $412.60",
    decline: "Not now",
  });
  const asked = card("stay");
  await asked.getByRole("button", { name: "Pay $412.60" }).waitFor();
  assert.equal(await asked.getByText("Queen room, high floor").count(), 1, "Each fact is on the card once");
  await asked.getByText("Cancel by").waitFor();
  await asked.scrollIntoViewIfNeeded();
  await shot("approval");
});

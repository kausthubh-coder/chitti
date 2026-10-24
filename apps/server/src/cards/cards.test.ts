import { expect, test } from "bun:test";
import type { Card } from "@chitti/core/protocol";
import { answerItem } from "./cards.ts";

const pay = (confirm: string): Card => ({
  type: "approval",
  action: "pay",
  title: "Pay?",
  rows: [],
  confirm,
  decline: "Not now",
});
const title = (card: Card) => {
  const item = answerItem(card, { type: "approve" }, "infra", "x", 1);
  return item?.kind === "steps" ? item.steps[0]?.title : null;
};

test("approving a payment echoes the amount, and nothing odd when the button has none", () => {
  expect(title(pay("Pay $12.20"))).toBe("You approved $12.20");
  expect(title(pay("Pay"))).toBe("You approved");
  expect(
    title({ type: "approval", action: "submit", title: "Submit?", rows: [], confirm: "Submit", decline: "Not yet" }),
  ).toBe("You approved");
});

import { expect, test } from "bun:test";
import { pageTotal, saysAmount } from "./pageTotal.logic.ts";

test("one clear total is read from the page, wherever its amount sits", () => {
  for (const [text, total] of [
    ["Subtotal $40.00\nTax $8.20\nTotal $48.20\nPay", "$48.20"],
    ["Sub-total\n$40.00\nOrder total\n$48.20", "$48.20"],
    ["Total (2 items):\t$1,048.20", "$1,048.20"],
    ["Grand total: 48,20 €", "48,20 €"],
    ["TOTAL DUE USD 48.20", "USD 48.20"],
    ["Total ¥4800", "¥4800"],
    ["Total $48\n200 reviews", "$48"],
    ["Total $48.20\nOrder total $48.20", "$48.20"],
  ] as const)
    expect(pageTotal([text])).toBe(total);
  expect(pageTotal(["Checkout", "Total $48.20"])).toBe("$48.20");
});

test("no total, an unclear one or two different ones say nothing", () => {
  for (const text of [
    "Pay $48.20",
    "Subtotal $40.00",
    "Total items 3",
    "Total savings $5.00",
    "Your total could be $48.20",
    "Total $48.20\nTotal today $12.05",
    "Total calculated at the next step",
  ])
    expect(pageTotal([text])).toBeNull();
  expect(pageTotal(["Total $48.20", "Total $50.00"])).toBeNull();
});

test("the bot's amount matches however it is written", () => {
  for (const text of ["Pay $48.20 to Acme?", "48.2 USD", "48,20 €", "Total: 48.20."])
    expect(saysAmount(["Order", text], "$48.20")).toBe(true);
  expect(saysAmount(["Pay $1048.20?"], "$1,048.20")).toBe(true);
  expect(saysAmount(["Pay $48?"], "$48.00")).toBe(true);
  for (const text of ["Pay $42.80 to Acme?", "Pay $148.20?", "Pay $48.200", "Pay for the guide?"])
    expect(saysAmount([text], "$48.20")).toBe(false);
});

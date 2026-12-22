const NUMBER = String.raw`\d+(?:[.,\u00a0\u202f]\d{3})*(?:[.,]\d{1,2})?(?![\d.,]*\d)`;
const CURRENCY = String.raw`(?:[A-Z]{2,3}\s?)?[$€£¥₹]|\b[A-Z]{3}\b`;
const TOTAL = new RegExp(
  String.raw`^[^\S\n]*(?:(?:order|grand|final)\s+)?total(?:\s+(?:due|today|to pay))?(?:\s*\([^)\n]*\))?\s*:?\s*((?:${CURRENCY})\s?${NUMBER}|${NUMBER}\s?(?:${CURRENCY}))`,
  "gim",
);

function cents(amount: string) {
  const digits = amount.replace(/[^\d.,]/g, "");
  const [, whole, part = ""] = /^(.*?)(?:[.,](\d{1,2}))?$/.exec(digits)!;
  return Number(whole!.replace(/\D/g, "")) * 100 + Number(part.padEnd(2, "0"));
}

export function pageTotal(texts: string[]): string | null {
  const totals = texts.flatMap((text) => [...text.matchAll(TOTAL)].map(([, amount]) => amount!.trim()));
  return new Set(totals.map(cents)).size === 1 ? totals[0]! : null;
}

export function saysAmount(texts: string[], total: string) {
  return texts.some((text) => [...text.matchAll(new RegExp(NUMBER, "g"))].some(([n]) => cents(n) === cents(total)));
}

import type { Cdp } from "./cdp.ts";
import type { FoundControl } from "./loginFields.ts";

export const CARD_FIELDS = ["number", "expiry", "month", "year", "code", "name"] as const;
export type CardField = (typeof CARD_FIELDS)[number];
export type CardValues = { number: string; month: string; year: string; code: string; name: string };
export type CardFillResult = "filled" | "changed" | "unfit";
type CardFieldResult = "fits" | CardFillResult;

function typeCard(
  this: HTMLInputElement | HTMLSelectElement,
  host: string,
  name: CardField,
  card: CardValues,
  write: boolean,
): CardFieldResult {
  if (
    !this.isConnected ||
    this.ownerDocument.defaultView?.location.hostname !== host ||
    !["INPUT", "SELECT"].includes(this.tagName) ||
    !this.getClientRects().length ||
    !this.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) ||
    this.disabled ||
    ("readOnly" in this && this.readOnly)
  )
    return "changed";
  const shortYear = card.year.slice(2);
  const put = (field: HTMLInputElement | HTMLSelectElement, value: string) => {
    const kind = field.tagName === "SELECT" ? HTMLSelectElement : HTMLInputElement;
    field.focus();
    Object.getOwnPropertyDescriptor(kind.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.dispatchEvent(new Event("change", { bubbles: true }));
  };
  if (this.tagName === "SELECT") {
    const monthName = new Date(2000, Number(card.month) - 1).toLocaleString("en", { month: "short" }).toLowerCase();
    const fits = (text: string) => {
      const shown = text.trim().toLowerCase();
      if (name === "month") return Number.parseInt(shown, 10) === Number(card.month) || shown.startsWith(monthName);
      return name === "year" && (shown === card.year || shown === shortYear);
    };
    const options = [...(this as HTMLSelectElement).options].filter((option) => !option.disabled);
    const option = options.find((entry) => fits(entry.text)) ?? options.find((entry) => fits(entry.value));
    if (!option) return "unfit";
    if (!write) return "fits";
    put(this, option.value);
    return "filled";
  }
  const input = this as HTMLInputElement;
  const hint = [input.placeholder, input.getAttribute("aria-label"), input.labels?.[0]?.innerText].join(" ");
  const longYear = /y{4}/i.test(hint) || (name === "year" && input.maxLength !== 2 && !/\byy\b/i.test(hint));
  const year = longYear ? card.year : shortYear;
  const value =
    name === "expiry"
      ? input.type === "month"
        ? `${card.year}-${card.month}`
        : `${card.month}${input.maxLength === 4 ? "" : "/"}${year}`
      : { ...card, year }[name];
  if (input.maxLength > 0 && value.length > input.maxLength) return "unfit";
  if (!write) return "fits";
  if (name !== "name") input.setAttribute("autocomplete", `${input.getAttribute("autocomplete") ?? ""} one-time-code`);
  put(input, value);
  return "filled";
}

async function visitField(cdp: Cdp, name: CardField, control: FoundControl, card: CardValues, write: boolean) {
  const { result, exceptionDetails } = await cdp.send<{
    result: { value?: CardFieldResult };
    exceptionDetails?: unknown;
  }>(
    "Runtime.callFunctionOn",
    {
      objectId: control.objectId,
      functionDeclaration: typeCard.toString(),
      arguments: [{ value: control.host }, { value: name }, { value: card }, { value: write }],
      returnByValue: true,
    },
    control.sessionId,
  );
  if (exceptionDetails || !result.value) throw new Error("The card fields could not be confirmed.");
  return result.value;
}

export async function fillCardFields(
  cdp: Cdp,
  found: Map<CardField, FoundControl>,
  card: CardValues,
): Promise<CardFillResult> {
  for (const [name, control] of found) {
    const checked = await visitField(cdp, name, control, card, false);
    if (checked !== "fits") return checked;
  }
  for (const [name, control] of found)
    if ((await visitField(cdp, name, control, card, true)) !== "filled")
      throw new Error("The page changed while the card was being typed.");
  return "filled";
}

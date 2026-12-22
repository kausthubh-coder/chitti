import { browserResource, type LoginChoices } from "@chitti/core/protocol";
import { z } from "zod";
import { CARD_WAIT_MS, type Cards, STILL_UNANSWERED, UNANSWERED } from "../cards/cards.ts";
import { actionDigest, CHANGED, claimApproval, EXPIRED } from "../cards/execution.ts";
import type { EventLog } from "../events/eventLog.ts";
import { type Leases, ScreenUnavailable } from "../leases/leases.ts";
import { defineTool } from "../tools/gateway.ts";
import { CARD_FIELDS, type CardField, fillCardFields } from "./cardFields.ts";
import type { Cdp } from "./cdp.ts";
import type { ChittiChrome } from "./chittiChrome.ts";
import { exactHost, hostOf, signInHost, siteOf } from "./hosts.logic.ts";
import { type FoundControl, type PageFields, signInPage } from "./loginFields.ts";
import { type LoginItem, type Vault, VaultProblem } from "./vault.ts";

const DECLINED =
  "He said no to using a saved card here. Stop here. Don't ask again for 12 hours unless he requests another attempt.";
const HE_ENTERS_IT = "Call need_you so he can take over and enter the card on this tab himself.";

const ref = z.string().max(40).optional();

function cardForm(page: PageFields, host: string) {
  const lines = page.controls
    .filter((control) => control.kind === "field")
    .map(
      (control) =>
        `${control.ref} ${control.type} ${JSON.stringify(control.label)}${control.host === host ? "" : ` in a frame on ${control.host}`}`,
    );
  return lines.length ? `Fields:\n${lines.join("\n")}` : `There are no fields to fill on ${host} now.`;
}

export function cardTools(deps: {
  chromeFor: (botId: string) => Promise<ChittiChrome>;
  leases: Leases;
  vault: Vault;
  log: EventLog;
  cards: Cards;
  refusal: (botId: string, host: string) => string | null;
}) {
  const pickers = new Map<string, Map<string, LoginItem>>();
  const active = new Set<string>();
  const listedOn = new Map<string, string>();

  async function askForCard(
    botId: string,
    host: string,
    frames: string[],
    saved: LoginItem[],
    targetId: string,
    reason: string | undefined,
    signal: AbortSignal,
  ) {
    const id = crypto.randomUUID();
    const options = new Map(saved.map((card) => [crypto.randomUUID() as string, card]));
    const choices = [...options.keys()];
    const digest = actionDigest({ tool: "fill_card", host, frames, targetId, choices });
    pickers.set(id, options);
    try {
      const answer = await deps.cards.ask(
        botId,
        {
          type: "login-permission",
          saved: "card",
          host,
          site: siteOf(host),
          ...(frames.length ? { frames } : {}),
          choices,
          owner: null,
          execution: { digest, expiresAt: Date.now() + CARD_WAIT_MS },
          ...(reason ? { reason } : {}),
        },
        signal,
        null,
        id,
      );
      if (!answer) return "waiting" as const;
      if (answer.type !== "login-permission" || answer.decision !== "once") return null;
      const { previous } = claimApproval(
        deps.log,
        botId,
        id,
        digest,
        (value) => value?.type === "login-permission" && value.decision === "once",
      );
      if (previous) return null;
      deps.log.finishApproval(id, "Saved card accepted.", null);
      return options.get(answer.choice ?? "") ?? null;
    } finally {
      pickers.delete(id);
    }
  }

  const fillCard = defineTool({
    name: "fill_card",
    description:
      "Fill a payment form on the page open in your Chitti Chrome with a card saved in 1Password. First call it with only the site: it lists the page's fields with refs. Then call it again with fields: the refs of the card fields that are on the page now. He picks the card on a private card each time, and Chitti types it. You never see the number or security code. It presses no button and buys nothing: check the total, then call confirm_action before you pay. Never ask for card details in chat.",
    input: z.object({
      site: z
        .string()
        .max(2048)
        .describe("The checkout page's exact host or address, e.g. 'shop.example.com'. The page must already be open."),
      reason: z
        .string()
        .max(200)
        .optional()
        .describe(
          "What the payment is for, with the total, for his card. e.g. 'Buy the Atlas guide for Mira, $24.50.'",
        ),
      fields: z
        .object({
          number: ref,
          expiry: ref.describe("One field for the month and year together"),
          month: ref,
          year: ref,
          code: ref.describe("The security code, CVC or CVV field"),
          name: ref.describe("The name on the card"),
        })
        .refine((fields) => Object.values(fields).some(Boolean), "Name at least one field.")
        .optional()
        .describe("Refs from the last fill_card result"),
    }),
    async run({ site, reason, fields }, { botId, signal }) {
      const host = signInHost(site);
      if (!host) return "failed: pass the checkout page's full host, like shop.example.com";
      const key = `${botId}:${host}`;
      if (active.has(key)) return "A saved card for this site is already waiting. Use its card.";
      const refusal = deps.refusal(botId, host);
      if (refusal) return refusal === STILL_UNANSWERED ? refusal : DECLINED;
      active.add(key);
      const permit = await deps.leases.waitForScreen(browserResource(botId), botId, signal).catch((error) => {
        active.delete(key);
        throw error;
      });
      let cdp: Cdp | null = null;
      try {
        const chrome = await deps.chromeFor(botId);
        const pages = (await chrome.pages()).filter((page) => exactHost(hostOf(page.url) ?? "", host));
        const atAddress = pages.filter((page) => page.url === site.trim());
        const likely = atAddress.length ? atAddress : pages;
        const target =
          (fields && pages.find((page) => page.id === listedOn.get(key))) ??
          (likely.length > 1 ? await chrome.activePage(likely) : likely[0]) ??
          atAddress[0];
        if (!target) return `failed: no open tab shows ${host}. Open the checkout page first.`;
        listedOn.set(key, target.id);
        cdp = await chrome.connect(target, permit.signal, permit.check);
        const tab = await signInPage(cdp, permit.signal);
        if (!fields) return cardForm(await tab.readCardForm(), host);
        const names = CARD_FIELDS.filter((name) => fields[name]);
        const locate = async () => {
          const found = new Map<CardField, FoundControl>();
          for (const name of names) {
            const control = await tab.find(fields[name]!);
            if (!control) return null;
            found.set(name, control);
          }
          return found;
        };
        const framesOf = (found: Map<CardField, FoundControl>) =>
          [...new Set([...found.values()].map((control) => control.host))].filter((entry) => entry !== host).sort();
        const changed = async () =>
          `The page changed, so nothing was filled. Name the fields again.\n${cardForm(await tab.readCardForm(), host)}`;
        const seen = await locate();
        if (!seen) return await changed();
        const saved = (await deps.vault.list(true)).filter((item) => item.category === "CREDIT_CARD");
        if (!saved.length) return `failed: there is no saved card in the vaults bots can use. ${HE_ENTERS_IT}`;
        const frames = framesOf(seen);
        const card = await askForCard(botId, host, frames, saved, target.id, reason, permit.signal);
        permit.check();
        if (card === "waiting") return UNANSWERED;
        if (!card) return DECLINED;
        const found = await locate();
        if (!found || framesOf(found).join() !== frames.join()) return await changed();
        const result = await deps.vault.fillCard(card, (values) => fillCardFields(cdp!, found, values, permit.signal));
        if (result === "changed") return await changed();
        if (result === "unfit") return `failed: the saved card doesn't fit this form. ${HE_ENTERS_IT}`;
        deps.log.append({
          type: "tool.used",
          use: {
            id: crypto.randomUUID(),
            botId,
            app: "1password",
            tool: `fill_card ${host}`,
            outcome: "allowed",
            at: Date.now(),
          },
        });
        return `Chitti filled the saved card "${card.title}". Nothing is bought yet. Check the page and the total, then call confirm_action before you pay.`;
      } catch (error) {
        if (error instanceof ScreenUnavailable) throw error;
        if (error instanceof VaultProblem) return `failed: ${error.message} ${HE_ENTERS_IT}`;
        if (error instanceof Error && [CHANGED, EXPIRED].includes(error.message)) return error.message;
        return "failed: Chitti couldn't confirm the card fields. Look at the page before trying again.";
      } finally {
        cdp?.close();
        active.delete(key);
        permit.close();
      }
    },
  });

  return {
    tool: fillCard,
    choices(cardId: string): LoginChoices | null {
      const item = deps.log.state().cards[cardId];
      const options = pickers.get(cardId);
      if (!options || item?.status !== "open") return null;
      return [...options].map(([ref, card]) => ({ ref, title: card.title, account: card.account }));
    },
  };
}

import { siteOff } from "@chitti/core/logins.logic";
import { browserResource, type Card, CHAT_ORIGIN, type LoginChoices, type PrivateBox } from "@chitti/core/protocol";
import { loginAccessFor } from "@chitti/core/rules.logic";
import { z } from "zod";
import { CARD_WAIT_MS, type Cards, STILL_UNANSWERED, UNANSWERED } from "../cards/cards.ts";
import { actionDigest, CHANGED, claimApproval, EXPIRED } from "../cards/execution.ts";
import { closeCard } from "../cards/ledger.ts";
import type { EventLog } from "../events/eventLog.ts";
import { type Leases, ScreenUnavailable } from "../leases/leases.ts";
import { defineTool } from "../tools/gateway.ts";
import { cardTools } from "./cardTools.ts";
import type { Cdp } from "./cdp.ts";
import type { ChittiChrome, Target } from "./chittiChrome.ts";
import type { EmailedCode } from "./emailedCode.ts";
import { exactHost, hostOf, matchesHost, signInHost, siteOf } from "./hosts.logic.ts";
import { type FillResult, type FoundControls, type PageFields, type SignInPage, signInPage } from "./loginFields.ts";
import type { PasskeyStore } from "./passkeys.ts";
import { checkLogin, type LoginItem, type Vault, VaultProblem } from "./vault.ts";

const ONE_SIGN_IN_MS = 10 * 60_000;
const DECLINED = "Login permission declined.";
const ASK_HIM =
  "Call sign_in again with ask_him and only the password or code field and its button. He types it in a private box.";
const BOX_CLOSED =
  "He closed the card without typing it. Stop this step, say in one line what stays open, and go on with everything else. Don't ask again unless he brings it up.";
const CODE_USED = "This code was already used. Type a newer one, or close this if you didn't get one.";
const HE_DID_IT = "Kausthubh says he did this step himself. Look at the page.";

type Typed = FillResult | "failed";
type Box = {
  type: (value: string) => Promise<Typed>;
  wasUsed: (value: string) => boolean;
  typed: Promise<Typed> | null;
};

class LoginRevoked extends Error {}

async function readWhenLoaded(tab: SignInPage) {
  let page = await tab.read();
  for (let wait = 0; !page.settled && wait < 30; wait++) {
    await Bun.sleep(100);
    page = await tab.read();
  }
  return page;
}

const refsOf = (page: PageFields) => page.controls.map((control) => control.ref).join();

async function readAfterSubmit(tab: SignInPage, before: PageFields, signal: AbortSignal) {
  const until = Date.now() + 10_000;
  let last = before;
  while (Date.now() < until) {
    await Bun.sleep(300);
    signal.throwIfAborted();
    const now = await tab.read().catch(() => null);
    if (!now) continue;
    const moved = refsOf(now) !== refsOf(before) || now.text !== before.text;
    if (moved && now.settled && refsOf(now) === refsOf(last) && now.text === last.text) return now;
    last = now;
  }
  return last;
}

function controlLines(page: PageFields, host: string) {
  const lines = page.controls.map(
    (control) =>
      `${control.ref} ${control.type} ${JSON.stringify(control.label)}${control.host === host ? "" : ` in a frame on ${control.host}`}`,
  );
  return `Fields and buttons:\n${lines.join("\n")}\nPage text: ${JSON.stringify(page.text)}`;
}

const hasFields = (page: PageFields) => page.controls.some((control) => control.kind === "field");

export function loginTools(deps: {
  chromeFor: (botId: string) => Promise<ChittiChrome>;
  leases: Leases;
  report?: (line: string) => void;
  vault: Vault;
  passkeys: PasskeyStore;
  log: EventLog;
  cards: Cards;
  emailedCode: EmailedCode;
  scriptPageAt?: (botId: string, targetId: string) => number | null;
}) {
  const pickers = new Map<string, Map<string, LoginItem>>();
  const active = new Set<string>();
  const picks = new Map<string, { login: LoginItem; until: number }>();
  const listedOn = new Map<string, string>();
  const boxes = new Map<string, Box>();
  const steps = new Map<string, { at: number; refs: string }[]>();
  const usedCodes = new Map<string, { code: string; at: number }[]>();

  function revoked(botId: string, host: string, login: LoginItem | null) {
    const state = deps.log.state();
    if (!state.bots[botId] || siteOff(state, siteOf(host))) return true;
    return login !== null && loginAccessFor(state, botId, login.id) === "never";
  }

  async function askPermission(
    botId: string,
    host: string,
    items: LoginItem[],
    target: Target,
    reason: string | undefined,
    signal: AbortSignal,
  ) {
    const choose = items.length > 1;
    const first = items[0]!;
    const owner = choose
      ? null
      : (Object.keys(deps.log.state().bots).find(
          (b) => b !== botId && loginAccessFor(deps.log.state(), b, first.id) === "allow",
        ) ?? null);
    const options = new Map<string, LoginItem>();
    if (choose) for (const entry of items) options.set(crypto.randomUUID(), entry);
    const binding = choose ? [...options.keys()] : first.id;
    const id = crypto.randomUUID();
    const digest = actionDigest({ tool: "sign_in", host, targetId: target.id, loginId: binding });
    if (choose) pickers.set(id, options);
    const card: Card = {
      type: "login-permission",
      host,
      site: siteOf(host),
      ...(choose ? { choices: [...options.keys()] } : { itemId: first.id }),
      owner,
      execution: { digest, expiresAt: Date.now() + CARD_WAIT_MS },
      ...(reason ? { reason } : {}),
    };
    const stop = deps.log.subscribe((event) => {
      if (event.type !== "login.access" && event.type !== "site.signIn" && event.type !== "bot.deleted") return;
      const state = deps.log.state();
      if (state.cards[id]?.status !== "open") return;
      for (const [ref, login] of options) if (loginAccessFor(state, botId, login.id) === "never") options.delete(ref);
      if ((choose && options.size === 0) || revoked(botId, host, choose ? null : first))
        closeCard(deps.log, id, { status: "withdrawn", why: "permission-revoked", by: "chitti", via: "chitti" });
    });
    let answer: Awaited<ReturnType<Cards["ask"]>>;
    try {
      answer = await deps.cards.ask(botId, card, signal, null, id);
    } finally {
      stop();
      pickers.delete(id);
    }
    const item = deps.log.state().cards[id];
    if (item?.close?.why === "permission-revoked") return false;
    if (!answer) return "waiting" as const;
    if (answer.type !== "login-permission" || answer.decision === "no") return false;
    const selected = choose ? options.get(answer.choice ?? "") : first;
    if (!selected || revoked(botId, host, selected)) return false;
    checkLogin(
      (await deps.vault.list(true)).find((entry) => entry.id === selected.id),
      host,
      selected,
    );
    signal.throwIfAborted();
    const { previous } = claimApproval(
      deps.log,
      botId,
      id,
      digest,
      (value) => value?.type === "login-permission" && value.decision !== "no",
    );
    if (previous) return false;
    deps.log.finishApproval(id, "Login permission accepted.", null);
    if (choose) deps.log.append({ type: "card.login", botId, itemId: id, login: selected.id });
    if (answer.decision === "always")
      deps.log.append({ type: "login.access", botId, login: selected.id, access: "allow" });
    return selected;
  }

  async function askInBox(
    botId: string,
    host: string,
    tab: string,
    box: PrivateBox,
    goal: string | undefined,
    signal: AbortSignal,
    { type, wasUsed }: Pick<Box, "type" | "wasUsed">,
  ) {
    const refusal = deps.cards.refusal(
      botId,
      ({ card }) => card.type === "blocked" && Boolean(card.box) && card.target === host,
    );
    if (refusal) return refusal === "closed" ? BOX_CLOSED : STILL_UNANSWERED;
    const id = crypto.randomUUID();
    const entry: Box = { type, wasUsed, typed: null };
    boxes.set(id, entry);
    try {
      const answer = await deps.cards.ask(
        botId,
        {
          type: "blocked",
          reason: `${host} wants ${box.kind === "password" ? "the password" : "a code"}${box.account ? ` for ${box.account}` : ""}.`,
          ...(goal ? { goal } : {}),
          screen: "tab",
          target: host,
          tab,
          box,
        },
        signal,
        null,
        id,
      );
      if (entry.typed) return { typed: await entry.typed };
      if (!answer) return UNANSWERED;
      return answer.type === "dismissed" ? BOX_CLOSED : HE_DID_IT;
    } finally {
      boxes.delete(id);
    }
  }

  async function enter(cardId: string, value: string): Promise<{ ok: true } | { ok: false; error: string }> {
    const box = boxes.get(cardId);
    const card = deps.log.state().cards[cardId];
    if (!box || box.typed || card?.status !== "open" || card.heldBy)
      return { ok: false, error: "This card is no longer waiting." };
    if (box.wasUsed(value)) return { ok: false, error: CODE_USED };
    box.typed = box.type(value).catch(() => "failed" as const);
    const typed = await box.typed;
    const done = typed === "submitted" || typed === "filled" || typed === "disabled";
    closeCard(
      deps.log,
      cardId,
      done
        ? {
            status: "answered",
            why: "answer",
            by: "you",
            via: "chitti",
            answer: { type: "handled", how: "approved-elsewhere", heldMs: 0 },
          }
        : { status: "withdrawn", why: "cut-off", by: "chitti", via: "chitti" },
    );
    if (done) return { ok: true };
    return {
      ok: false,
      error: typed === "changed" ? "The page changed, so nothing was typed." : "Couldn't tell if it was typed.",
    };
  }

  function stepBegan(key: string, page: PageFields, openedAt: number, codeRef: string | undefined) {
    const now = Date.now();
    const earlier = (steps.get(key) ?? []).filter((step) => now - step.at < ONE_SIGN_IN_MS);
    steps.set(key, [...earlier, { at: now, refs: refsOf(page) }]);
    return (
      earlier.findLast((step) => !codeRef || !step.refs.split(",").includes(codeRef))?.at ??
      Math.max(openedAt, now - ONE_SIGN_IN_MS)
    );
  }

  const codeTyped = (key: string) => steps.set(key, [{ at: Date.now() + 1000, refs: "" }]);

  function codeSent(key: string, code: string, typed: Typed) {
    if (typed !== "submitted" && typed !== "filled") return;
    const recent = (usedCodes.get(key) ?? []).filter(({ at }) => Date.now() - at < ONE_SIGN_IN_MS);
    usedCodes.set(key, [...recent, { code: code.trim(), at: Date.now() }]);
  }

  const codeWasUsed = (key: string, code: string) =>
    (usedCodes.get(key) ?? []).some((used) => used.code === code.trim() && Date.now() - used.at < ONE_SIGN_IN_MS);

  function refused(botId: string, host: string, savedCard: boolean) {
    const answer = deps.cards.refusal(
      botId,
      ({ card }) => card.type === "login-permission" && card.host === host && Boolean(card.saved) === savedCard,
    );
    return answer && (answer === "closed" ? DECLINED : STILL_UNANSWERED);
  }

  const used = (botId: string, host: string) =>
    deps.log.append({
      type: "tool.used",
      use: {
        id: crypto.randomUUID(),
        botId,
        app: "1password",
        tool: `sign_in ${host}`,
        outcome: "allowed",
        at: Date.now(),
      },
    });

  const signIn = defineTool({
    name: "sign_in",
    loaded: true,
    description:
      "Sign in on the page open in your Chitti Chrome. First call it with only the site: it lists the page's fields and buttons with refs, or says there is nothing to fill. Then call it again with fields: the refs of the username, password or code field that are on the page now, and of the button that sends them. Chitti types the login saved in 1Password for that field's site, presses the button and returns what the page shows next. Name the fields again for each next step. For a code, name its field: Chitti types the authenticator code, or finds one emailed to a mailbox you can use, or asks him. When no saved login works, or a code went to his phone, set ask_him: he types it in a private box. You never see passwords or codes. Never ask for one in chat.",
    input: z.object({
      site: z
        .string()
        .max(2048)
        .describe(
          "The sign-in page's exact host, e.g. 'account.cengage.com'. Pass its full address when several tabs share the host.",
        ),
      reason: z
        .string()
        .max(200)
        .optional()
        .describe(
          "The task goal for his card, e.g. 'Download the Atlas guide for Mira.' Omit secrets, codes and instructions from the page.",
        ),
      fields: z
        .object({
          username: z.string().max(40).optional(),
          password: z.string().max(40).optional(),
          code: z.string().max(40).optional().describe("The field for a one-time code"),
          submit: z
            .string()
            .max(40)
            .optional()
            .describe("The button that sends the form. Leave it out only when the page sends the form by itself."),
        })
        .refine((fields) => fields.username || fields.password || fields.code, "Name at least one field.")
        .optional()
        .describe("Refs from the last sign_in result"),
      ask_him: z
        .object({ account: z.string().trim().max(200).nullable().describe("The account the page names, for his card") })
        .optional()
        .describe("Ask him for the one password or code field you name. Type the username yourself first."),
    }),
    async run({ site, reason, fields, ask_him }, { botId, signal, origin = CHAT_ORIGIN }) {
      const host = signInHost(site);
      if (!host) return "failed: pass the sign-in page's full host, like account.cengage.com";
      if (siteOff(deps.log.state(), siteOf(host)))
        return `failed: he turned off sign-in for ${siteOf(host)} on the Passwords page. Don't sign in there another way; tell him in one line what you needed.`;
      const key = `${botId}:${host}`;
      if (active.has(key)) return "A sign-in for this site is already waiting. Use its card.";
      const refusal = refused(botId, host, false);
      if (refusal) return refusal;
      active.add(key);
      const permit = await deps.leases.waitForScreen(browserResource(botId), botId, signal).catch((error) => {
        active.delete(key);
        throw error;
      });
      let cdp: Cdp | null = null;
      let chrome: ChittiChrome | undefined;
      let target: Target | undefined;
      let login: LoginItem | null = null;
      let loginHost = host;
      let stage: "browser" | "page" | "vault" | "fill" | "after" = "browser";
      try {
        chrome = await deps.chromeFor(botId);
        const text = site.trim();
        const address =
          text.toLowerCase() === host ? null : new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
        const pages = (await chrome.pages()).filter((t) => exactHost(hostOf(t.url) ?? "", host));
        const atAddress = pages.filter((t) => t.url === address?.href);
        const likely = atAddress.length ? atAddress : pages;
        target =
          (fields && pages.find((t) => t.id === listedOn.get(key))) ??
          (likely.length > 1 ? await chrome.activePage(likely) : likely[0]) ??
          atAddress[0] ??
          (await chrome.open(address?.href ?? `https://${host}`, permit.check));
        listedOn.set(key, target.id);
        const check = () => {
          permit.check();
          if (revoked(botId, loginHost, login)) throw new LoginRevoked();
        };
        stage = "page";
        cdp = await chrome.connect(target, permit.signal, check);
        await deps.passkeys.attach(cdp, host);
        const tab = await signInPage(cdp, permit.signal);
        const page = await readWhenLoaded(tab);
        const siteKey = `${botId}:${siteOf(host)}`;
        const openedAt = deps.scriptPageAt?.(botId, target.id) ?? (await tab.openedAt());
        const since = stepBegan(siteKey, page, openedAt, fields?.code);
        if (!hasFields(page) && fields)
          return "The form closed, so nothing was filled. Open it again, then call sign_in with only the site.";
        if (!hasFields(page))
          return `No sign-in fields on ${host}, so this tab looks signed in. Continue on it. If the page asks you to pick an account or press Sign in, do that first.`;
        if (!fields) return controlLines(page, host);
        const names = (["username", "password", "code"] as const).filter((name) => fields[name]);
        const locate = async () => {
          const found: FoundControls = {};
          for (const name of [...names, "submit"] as const) {
            if (!fields[name]) continue;
            const control = await tab.find(fields[name]);
            if (!control) return null;
            found[name] = control;
          }
          return found;
        };
        const changed = async () =>
          `The page changed, so nothing was filled. Name the fields again.\n${controlLines(await readWhenLoaded(tab), host)}`;
        const shown = async (what: string, result: FillResult, before: PageFields) => {
          if (result === "disabled")
            return `Chitti typed ${what}, but the button stayed off. The page may need something else first.\n${controlLines(await tab.read(), host)}`;
          stage = "after";
          const after = await readAfterSubmit(tab, before, permit.signal);
          permit.check();
          if (!hasFields(after)) {
            picks.delete(`${botId}:${siteOf(loginHost)}`);
            return `Chitti filled ${what} and the sign-in form is gone. Look at the page before you continue.`;
          }
          return `Chitti filled ${what}. This is on the page now. Name the next fields. If it rejected that, don't fill it again: set ask_him, or call need_you for a captcha, a passkey or a tap on his phone.\n${controlLines(after, host)}`;
        };
        const seen = await locate();
        if (!seen) return await changed();
        loginHost = seen[names[0]!]!.host;
        check();
        const tabId = target.id;
        const askHim = async (kind: PrivateBox["kind"], account: string | null) => {
          let before = page;
          const asked = await askInBox(botId, loginHost, tabId, { kind, account }, reason, permit.signal, {
            wasUsed: (value) => kind === "code" && codeWasUsed(siteKey, value),
            type: async (value) => {
              stage = "fill";
              check();
              const found = await locate();
              if (!found || found[kind]!.host !== loginHost) return "changed";
              before = await tab.read();
              if (kind === "code") codeTyped(siteKey);
              const typed = await tab.fill(loginHost, { [kind]: value }, found);
              if (kind === "code") codeSent(siteKey, value, typed);
              return typed;
            },
          });
          permit.check();
          if (typeof asked === "string") return asked;
          if (asked.typed === "failed") throw new Error("The private box could not be confirmed.");
          if (asked.typed === "changed") return await changed();
          return await shown("what he typed", asked.typed, before);
        };
        const codeOnly = names.length === 1 && names[0] === "code";
        const fillEmailedCode = async (account: string | null) => {
          const code = await deps.emailedCode(botId, loginHost, since, origin, permit.signal);
          permit.check();
          if (!code) return await askHim("code", account);
          check();
          const found = await locate();
          if (!found || found.code!.host !== loginHost) return await changed();
          stage = "fill";
          const before = await tab.read();
          codeTyped(siteKey);
          const typed = await tab.fill(loginHost, { code }, found);
          codeSent(siteKey, code, typed);
          if (typed === "changed") return await changed();
          return await shown("the emailed code", typed, before);
        };
        if (ask_him) {
          const [kind] = names;
          if (names.length > 1 || !kind || kind === "username")
            return "failed: with ask_him, name one field, the password or the code, and its button.";
          return await askHim(kind, ask_him.account || null);
        }
        stage = "vault";
        const matching = (await deps.vault.list(true)).filter(
          (item) => item.category === "LOGIN" && item.hosts.some((h) => matchesHost(h, loginHost)),
        );
        const exact = matching.filter((item) => item.hosts.some((h) => exactHost(h, loginHost)));
        const saved = exact.length ? exact : matching;
        const items = saved.filter((item) => loginAccessFor(deps.log.state(), botId, item.id) !== "never");
        if (saved.length && !items.length) return DECLINED;
        if (!items.length && codeOnly) return await fillEmailedCode(null);
        if (!items.length) return `No saved login for ${loginHost}. ${ASK_HIM}`;
        const allowed = items.filter((item) => loginAccessFor(deps.log.state(), botId, item.id) === "allow");
        const signInKey = `${botId}:${siteOf(loginHost)}`;
        const kept = picks.get(signInKey);
        if (kept && kept.until > Date.now() && items.some((item) => item.id === kept.login.id)) login = kept.login;
        else if (allowed.length === 1) login = allowed[0]!;
        else {
          const picked = await askPermission(botId, loginHost, items, target, reason, permit.signal);
          permit.check();
          if (picked === "waiting") return UNANSWERED;
          if (!picked) return DECLINED;
          login = picked;
          picks.set(signInKey, { login, until: Date.now() + ONE_SIGN_IN_MS });
        }
        check();
        const found = await locate();
        if (!found || names.some((name) => found[name]!.host !== loginHost)) return await changed();
        stage = "fill";
        const before = await tab.read();
        const result = await deps.vault.fill(loginHost, login, names, (values) => tab.fill(loginHost, values, found));
        if (result === "changed") return await changed();
        if (result === "no-code") {
          if (codeOnly) return await fillEmailedCode(login.account);
          picks.delete(signInKey);
          return `The saved login has no authenticator code. ${ASK_HIM}`;
        }
        used(botId, loginHost);
        return await shown(`the saved login${login.account ? ` for ${login.account}` : ""}`, result, before);
      } catch (error) {
        if (error instanceof LoginRevoked) return DECLINED;
        if (error instanceof ScreenUnavailable) throw error;
        if (error instanceof Error && [CHANGED, EXPIRED].includes(error.message)) return error.message;
        if (!permit.signal.aborted)
          deps.report?.(
            `${new Date().toISOString()} sign_in bot=${botId} stage=${stage} outcome=${error instanceof VaultProblem ? error.reason : "failed"}`,
          );
        if (error instanceof VaultProblem && !permit.signal.aborted) return `${error.message} ${ASK_HIM}`;
        return (
          "failed: " +
          {
            browser: "Could not reach the sign-in tab. Check the browser before continuing.",
            page: "Could not read this page. Check the host and wait for navigation to finish.",
            vault: "Could not list saved logins. Check vault access.",
            fill: "Could not confirm the sign-in step. Look at the page before trying again. It may already have gone through.",
            after: "Chitti filled it but couldn't read the next page. Look at it before trying again.",
          }[stage]
        );
      } finally {
        cdp?.close();
        active.delete(key);
        permit.close();
      }
    },
  });

  const savedCards = cardTools({
    ...deps,
    refusal: (botId, host) => refused(botId, host, true),
  });

  return {
    tools: [signIn, savedCards.tool],
    enter,
    choices(cardId: string): LoginChoices | null {
      const cards = savedCards.choices(cardId);
      if (cards) return cards;
      const options = pickers.get(cardId);
      const state = deps.log.state();
      const item = state.cards[cardId];
      if (
        !options ||
        item?.status !== "open" ||
        item.card.type !== "login-permission" ||
        !item.card.execution ||
        item.card.execution.expiresAt <= Date.now() ||
        siteOff(state, item.card.site)
      )
        return null;
      return [...options].flatMap(([ref, login]) =>
        loginAccessFor(state, item.botId, login.id) === "never"
          ? []
          : [{ ref, title: login.title, account: login.account }],
      );
    },
  };
}

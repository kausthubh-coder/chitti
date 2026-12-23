import { andList } from "@chitti/core/chat.logic";
import { isJobHost } from "@chitti/core/jobSites.logic";
import { siteOff } from "@chitti/core/logins.logic";
import {
  type BlockedCard,
  browserResource,
  type Card,
  CHAT_ORIGIN,
  type LoginChoices,
  type PrivateBox,
  type SignUpState,
} from "@chitti/core/protocol";
import { waitingOn } from "@chitti/core/questions.logic";
import { loginAccessFor } from "@chitti/core/rules.logic";
import { z } from "zod";
import type { Permissions } from "../approvals/permissions.ts";
import { pageOf } from "../bots/workers.logic.ts";
import {
  askedReply,
  CARD_WAIT_MS,
  type Cards,
  DEFERRED_APPROVAL_MS,
  STILL_UNANSWERED,
  UNANSWERED,
  waitingNames,
} from "../cards/cards.ts";
import { actionDigest, CHANGED, claimApproval, EXPIRED } from "../cards/execution.ts";
import { closeCard } from "../cards/ledger.ts";
import type { Accounts } from "../connections/accounts.ts";
import type { EventLog } from "../events/eventLog.ts";
import { canHold } from "../leases/leases.logic.ts";
import { type Leases, ScreenUnavailable } from "../leases/leases.ts";
import { defineTool, type ToolContext } from "../tools/gateway.ts";
import { toolRun } from "../tools/runContext.ts";
import { cardTools } from "./cardTools.ts";
import type { Cdp } from "./cdp.ts";
import type { ChittiChrome, Target } from "./chittiChrome.ts";
import { type CodePage, newCodeButton, plainCode } from "./codePage.logic.ts";
import { createAccountTool } from "./createAccount.ts";
import { type Starts, whyNoCode } from "./emailedCode.logic.ts";
import type { EmailedCode } from "./emailedCode.ts";
import { BOT_CHECK, DECLINED, type FormTool, LoginRevoked, type StepInput } from "./formStep.ts";
import { accountAt, exactHost, hostOf, matchesHost, signInHost, siteOf } from "./hosts.logic.ts";
import {
  type FillResult,
  type FoundControls,
  type PageFields,
  type SignInPage,
  type StepField,
  signInPage,
} from "./loginFields.ts";
import type { PasskeyStore } from "./passkeys.ts";
import {
  firstStep,
  hasFields,
  mayFill,
  onlyForSigningIn,
  type SignInStep,
  stepAfter,
  stillThere,
  type Visited,
} from "./signInSteps.logic.ts";
import { checkLogin, type LoginItem, type Vault, VaultProblem } from "./vault.ts";

const ONE_SIGN_IN_MS = 10 * 60_000;
const TYPING_MS = 60_000;
const ONE_FORM_MS = 24 * 60 * 60_000;
const ASK_HIM =
  "Call sign_in again with ask_him and only the password or code field and its button. He types it in a private box.";
const BOX_CLOSED =
  "He closed the card without typing it. Stop this step, say in one line what stays open, and go on with everything else. Don't ask again unless he brings it up.";
const CODE_USED = "This code was already used. Type a newer one, or close this if you didn't get one.";
const wrongLength = (length: number) => `This page takes ${length} characters.`;
const CODE_REJECTED =
  "If it says the code is wrong or expired, press the page's button for a new code once. Then, or when it has no such button, call sign_in again with the code field: Chitti finds the newer one or says how to get it.";
const ASK_FOR_ANOTHER =
  "This page has no button for a new code, so get one the way you got this one, once: press the button that asked for the code again with the code field empty, or reload the form and fill it in again. If that button submits something he already allowed, his yes still covers it: call confirm_action with exactly the same details and it goes through without a card. Then call sign_in again with the code field.";
const PARTLY_TYPED =
  "The page didn't keep the whole code, so Chitti sent nothing. Look at the page and name the fields again. If it happens twice, call need_you.";
const HE_DID_IT = "Kausthubh says he did this step himself. Look at the page.";
const IF_REJECTED =
  "If it rejected that, don't fill it again: set ask_him, or call need_you for a captcha, a passkey or a tap on his phone.";
const NEW_ACCOUNT = "If he has no account with this employer yet, find create_account with ToolSearch.";

const MAYBE_A_STEP =
  "This page has no fields, but it may still be a step of the sign-in. If it asks for a passkey or a tap on his phone, press its other way in, like the password, then call sign_in with only the site. If there is no other way, call need_you. If it asks which account, press his. Go on with your task only when the page shows the site itself.";

const LEAVE_THE_TAB =
  "Leave that tab open and alone, and go on now with everything that doesn't wait for it, up to sending it.";
const BOX_WAITS =
  "The private box is in the chat. Chitti types the code itself when he enters it or its mail comes, and what the page says then arrives as a new message, also while you work.";
const TAB_WAITS =
  "The form in that tab already waits for its code in a private box. Leave it alone: what happens arrives as a new message. For another form, pass its full address.";

type Typed = FillResult | "failed";
type BoxCard = BlockedCard & { box: PrivateBox; tab: string };
type Entered = { typed: Typed; said?: string };
type Typist = "him" | "chitti";
type Box = {
  type: (value: string, by: Typist) => Promise<Entered>;
  problem: (value: string) => string | null;
  typed: { by: Typist; result: Promise<Entered> } | null;
  names?: string[];
};

type Typing = Pick<Box, "type" | "problem"> & { find?: (signal: AbortSignal) => ReturnType<EmailedCode> };

async function readWhenLoaded(tab: SignInPage) {
  let page = await tab.read();
  for (let wait = 0; !page.settled && wait < 30; wait++) {
    await Bun.sleep(100);
    page = await tab.read();
  }
  return page;
}

type CodeKeys = { site: string; tab: string; form: string };
const namesOf = ({ ref, type, label }: PageFields["controls"][number]) => [ref, ...(label ? [`${type} ${label}`] : [])];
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

function forThisAccount(items: LoginItem[], host: string, account: string | null) {
  const exact = items.filter((item) => item.hosts.some((h) => exactHost(h, host)));
  const near = exact.length ? exact : items;
  const mine = near.filter((item) => account !== null && item.accounts.includes(account));
  const anyones = near.filter((item) => !item.accounts.some((name) => name.startsWith(`${host}/`)));
  return mine.length && account !== host ? mine : anyones;
}

export function loginTools(deps: {
  chromeFor: (botId: string) => Promise<ChittiChrome>;
  leases: Leases;
  report?: (line: string) => void;
  vault: Vault;
  passkeys: PasskeyStore;
  log: EventLog;
  cards: Cards;
  emailedCode: EmailedCode;
  permissions: Permissions;
  accounts: Accounts | null;
  scriptPageAt?: (botId: string, targetId: string) => number | null;
  pickUp?: (botId: string) => void;
}) {
  const pickers = new Map<string, Map<string, LoginItem>>();
  const active = new Set<string>();
  const signIns = new Map<string, { login: LoginItem | null; until: number; step: SignInStep }>();
  const listedOn = new Map<string, string>();
  const boxes = new Map<string, Box>();
  const waitingTabs = new Map<string, string>();
  const steps = new Map<string, { at: number; has: Set<string> }[]>();
  const codesTypedAt = new Map<string, number>();
  const askedForNewCode = new Map<string, number>();
  const usedCodes = new Map<string, Set<string>>();
  const sendsAgain = new Map<string, number>();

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
    { botId, signal }: ToolContext,
    card: BoxCard,
    typing: Typing,
    why: string,
    names: string[] | undefined,
  ) {
    const refusal = deps.cards.refusal(
      botId,
      ({ card: other }) => other.type === "blocked" && Boolean(other.box) && other.target === card.target,
    );
    if (refusal) return refusal === "closed" ? BOX_CLOSED : STILL_UNANSWERED;
    const id = crypto.randomUUID();
    const { find, ...box } = typing;
    const entry: Box = { ...box, typed: null, ...(names?.length ? { names } : {}) };
    boxes.set(id, entry);
    const closed = new AbortController();
    if (names?.length) {
      keepBox(botId, id, card, names, closed);
      if (find) toolRun.exit(() => void typeWhenFound(id, find, lasting(closed.signal)));
      return askedReply(
        `${BOX_WAITS} ${LEAVE_THE_TAB} If only waiting, reply exactly [quiet].`,
        `${BOX_WAITS} ${LEAVE_THE_TAB}`,
      );
    }
    if (find) void typeWhenFound(id, find, AbortSignal.any([signal, closed.signal]));
    try {
      const answer = await deps.cards.ask(botId, card, signal, null, id);
      if (entry.typed) return { ...(await entry.typed.result), by: entry.typed.by };
      if (!answer) return why ? `${why} ${UNANSWERED}` : UNANSWERED;
      return answer.type === "dismissed" ? BOX_CLOSED : HE_DID_IT;
    } finally {
      closed.abort();
      boxes.delete(id);
    }
  }

  const lasting = (closed: AbortSignal) => AbortSignal.any([closed, AbortSignal.timeout(DEFERRED_APPROVAL_MS)]);

  function keepBox(botId: string, id: string, card: BoxCard, names: string[], closed: AbortController) {
    const tab = `${botId}:${card.tab}`;
    waitingTabs.set(tab, id);
    const stop = deps.log.subscribe((event) => {
      const over =
        event.type === "card.closed" ? event.itemId === id : event.type === "bot.deleted" && event.botId === botId;
      if (!over) return;
      stop();
      closed.abort();
      boxes.delete(id);
      waitingTabs.delete(tab);
    });
    deps.cards.showStep(botId, id, card, names);
  }

  async function typeWhenFound(id: string, find: NonNullable<Typing["find"]>, signal: AbortSignal) {
    while (!signal.aborted && boxes.has(id)) {
      const found = await find(signal).catch(() => null);
      if (!found || !("code" in found) || signal.aborted) return;
      const { ok } = await typeInBox(id, found.code, "chitti");
      if (ok || !boxes.get(id)?.names) return;
    }
  }

  function heldUp(botId: string) {
    const { bots, leases } = deps.log.state();
    const bot = bots[botId];
    if (!bot || bot.bot.paused || bot.turn?.stopped) return "This bot is stopped. Start it again first.";
    return canHold(leases, browserResource(botId), botId).ok ? null : "Give the screen back first.";
  }

  async function typeInBox(
    cardId: string,
    value: string,
    by: Typist,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    const box = boxes.get(cardId);
    const card = deps.log.state().cards[cardId];
    if (!box || box.typed || card?.status !== "open" || card.heldBy)
      return { ok: false, error: "This card is no longer waiting." };
    const problem = box.problem(value) ?? (box.names ? heldUp(card.botId) : null);
    if (problem) return { ok: false, error: problem };
    box.typed = { by, result: box.type(value, by).catch(() => ({ typed: "failed" as const })) };
    const { typed, said } = await box.typed.result;
    const done = typed === "submitted" || typed === "filled" || typed === "disabled";
    const { closed } = closeCard(
      deps.log,
      cardId,
      done && by === "chitti"
        ? { status: "withdrawn", why: "withdrawn", by: "chitti", via: "chitti" }
        : done
          ? {
              status: "answered",
              why: "answer",
              by: "you",
              via: "chitti",
              answer: { type: "handled", how: "approved-elsewhere", heldMs: 0 },
            }
          : { status: "withdrawn", why: "cut-off", by: "chitti", via: "chitti" },
      box.names && afterBox(box.names, typed, done, said),
    );
    if (closed && box.names) deps.pickUp?.(card.botId);
    if (done) return { ok: true };
    return {
      ok: false,
      error:
        typed === "changed"
          ? "The page changed, so nothing was typed."
          : typed === "not held"
            ? "The page didn't keep the whole code, so nothing was sent."
            : "Couldn't tell if it was typed.",
    };
  }

  function afterBox(names: string[], typed: Typed, done: boolean, said = "Look at the page before trying again.") {
    const what = andList(names);
    if (done)
      return `The private box for ${what} is done. Finish ${names.length === 1 ? "it" : "them"} now, in the tab you left open.\n${said}`;
    return typed === "failed"
      ? `The private box for ${what} closed, and Chitti can't tell whether it went through.\n${said}`
      : `The private box for ${what} closed, and nothing was sent.\n${said}`;
  }

  const enter = (cardId: string, value: string) => typeInBox(cardId, value, "him");

  function stepBegan(tab: string, page: PageFields, openedAt: number, codeRef: string | undefined) {
    const now = Date.now();
    const code = page.controls.find((control) => control.ref === codeRef);
    const earlier = (steps.get(tab) ?? []).filter((step) => now - step.at < ONE_SIGN_IN_MS);
    steps.set(tab, [...earlier, { at: now, has: new Set(page.controls.flatMap(namesOf)) }]);
    return earlier.findLast(({ has }) => !code || !namesOf(code).some((name) => has.has(name)))?.at ?? openedAt;
  }

  function openSignIn(key: string, tab: string, visited: Visited) {
    const open = signIns.get(key);
    if (open && open.until > Date.now() && stillThere(open.step, tab, visited)) return open;
    signIns.delete(key);
    return null;
  }

  function usedOn(site: string) {
    const codes = usedCodes.get(site) ?? new Set<string>();
    usedCodes.set(site, codes);
    return codes;
  }

  function startsOf({ site, tab, form }: CodeKeys, stepBeganAt: number, openedAt: number): Starts {
    const since = Math.max(openedAt, codesTypedAt.get(tab) ?? 0);
    return {
      opened: openedAt,
      step: Math.max(since, stepBeganAt, askedForNewCode.get(form) ?? 0),
      recent: Math.max(since, Date.now() - ONE_SIGN_IN_MS),
      used: usedOn(site),
    };
  }

  async function typingCode({ site, tab }: CodeKeys, code: string, type: () => Promise<FillResult>) {
    const typedBefore = codesTypedAt.get(tab);
    const used = usedOn(site);
    codesTypedAt.set(tab, Date.now());
    used.add(plainCode(code));
    const typed = await type();
    if (typed === "submitted" || typed === "filled") return typed;
    used.delete(plainCode(code));
    if (typed === "disabled") return typed;
    if (typedBefore) codesTypedAt.set(tab, typedBefore);
    else codesTypedAt.delete(tab);
    return typed;
  }

  function refused(botId: string, host: string, savedCard: boolean) {
    const answer = deps.cards.refusal(
      botId,
      ({ card }) => card.type === "login-permission" && card.host === host && Boolean(card.saved) === savedCard,
    );
    return answer && (answer === "closed" ? DECLINED : STILL_UNANSWERED);
  }

  function signUpWent(botId: string, account: string, after: PageFields) {
    const state: SignUpState = after.controls.some(({ type }) => type === "password") ? "open" : "sent";
    if (deps.log.state().signUps[account] !== state) deps.log.append({ type: "signUp.changed", botId, account, state });
  }

  const used = (botId: string, host: string, tool = "sign_in") =>
    deps.log.append({
      type: "tool.used",
      use: {
        id: crypto.randomUUID(),
        botId,
        app: "1password",
        tool: `${tool} ${host}`,
        outcome: "allowed",
        at: Date.now(),
      },
    });

  async function onForm(
    { site, tab: itsTab, fields }: StepInput,
    { botId, signal }: ToolContext,
    tool: FormTool,
  ): Promise<string> {
    const host = signInHost(site);
    if (!host) return "failed: pass the sign-in page's full host, like account.cengage.com";
    if (siteOff(deps.log.state(), siteOf(host)))
      return `failed: he turned off sign-in for ${siteOf(host)} on the Passwords page. Don't sign in there another way; tell him in one line what you needed.`;
    const key = `${botId}:${itsTab ?? host}`;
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
      const free = pages.filter((t) => !waitingTabs.has(`${botId}:${t.id}`));
      const likely = atAddress.length ? atAddress : free.length ? free : pages;
      const listed = pages.find((t) => t.id === (itsTab ?? listedOn.get(key)));
      if (itsTab && !listed) return "The tab with this form is gone. Open the form again if it still needs doing.";
      const target =
        (fields && (!atAddress.length || likely.some((t) => t.id === listed?.id)) ? listed : undefined) ??
        (likely.length > 1 ? await chrome.activePage(likely) : likely[0]) ??
        atAddress[0] ??
        (await chrome.open(address?.href ?? `https://${host}`, permit.check));
      if (!itsTab && waitingTabs.has(`${botId}:${target.id}`)) return TAB_WAITS;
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
      const openedAt = deps.scriptPageAt?.(botId, target.id) ?? (await tab.openedAt());
      const began = stepBegan(`${botId}:${target.id}`, page, openedAt, fields?.code);
      if (!hasFields(page) && page.botCheck) return BOT_CHECK;
      if (!hasFields(page) && fields)
        return `The form closed, so nothing was filled. Open it again, then call ${tool.retry} with only the site.`;
      if (!hasFields(page)) {
        const open = openSignIn(`${botId}:${siteOf(host)}`, target.id, await tab.visited());
        return tool.nothingHere(host, (open !== null && !open.step.codeRefs) || onlyForSigningIn(host));
      }
      if (!fields) return controlLines(page, host);
      const locate = async () => {
        const found: FoundControls = {};
        for (const [name, ref] of Object.entries(fields) as [StepField, string | undefined][]) {
          if (!ref) continue;
          const control = await tab.find(ref);
          if (!control || (name !== "submit" && found.password && control.host !== found.password.host)) return null;
          found[name] = control;
        }
        return found;
      };
      const changed = async () =>
        `The page changed, so nothing was filled. Name the fields again.\n${controlLines(await readWhenLoaded(tab), host)}`;
      const found = await locate();
      if (!found) return await changed();
      loginHost = (found.username ?? found.password ?? found.code)!.host;
      check();
      const signInKey = `${botId}:${siteOf(loginHost)}`;
      const codeKeys = {
        site: signInKey,
        tab: `${botId}:${target.id}`,
        form: `${botId}:${pageOf(target.url) ?? target.url}`,
      };
      const going = openSignIn(signInKey, target.id, await tab.visited());
      if (going && !mayFill(going.step, fields)) signIns.delete(signInKey);
      return await tool.fill({
        tab,
        page,
        target,
        host: loginHost,
        found,
        codeKeys,
        starts: startsOf(codeKeys, began, openedAt),
        signal: permit.signal,
        permitted: permit.check,
        check,
        locate,
        changed,
        use: (item) => {
          login = item;
        },
        at: (now) => {
          stage = now;
        },
        async shown(what, result, before, next = IF_REJECTED) {
          if (result === "not held") return `${PARTLY_TYPED}\n${controlLines(await tab.read(), host)}`;
          if (result === "disabled")
            return `Chitti typed ${what}, but the button stayed off. The page may need something else first.\n${controlLines(await tab.read(), host)}`;
          stage = "after";
          const after = await readAfterSubmit(tab, before, permit.signal);
          permit.check();
          const account = found.password && accountAt(await tab.addresses(found.password));
          if (account && deps.log.state().signUps[account]) signUpWent(botId, account, after);
          const check = after.botCheck ? ` ${BOT_CHECK}` : "";
          const open = signIns.get(signInKey) ?? {
            login: null,
            until: Date.now() + ONE_SIGN_IN_MS,
            step: firstStep(target.id, { host: hostOf(target.url) ?? "", entries: [] }),
          };
          const filled = (["username", "password", "code"] as const).filter((name) => found[name]);
          const step = stepAfter(open.step, filled, after, await tab.visited());
          if (step) signIns.set(signInKey, { ...open, step });
          else signIns.delete(signInKey);
          if (!hasFields(after))
            return `Chitti filled ${what} and the sign-in form is gone. Look at the page before you continue.${step ? ` ${MAYBE_A_STEP}` : ""}${check}`;
          return `Chitti filled ${what}. This is on the page now. Name the next fields. ${next}${check}\n${controlLines(after, host)}`;
        },
      });
    } catch (error) {
      if (error instanceof LoginRevoked) return DECLINED;
      if (error instanceof ScreenUnavailable) throw error;
      if (error instanceof Error && [CHANGED, EXPIRED].includes(error.message)) return error.message;
      if (!permit.signal.aborted)
        deps.report?.(
          `${new Date().toISOString()} ${tool.retry} bot=${botId} stage=${stage} outcome=${error instanceof VaultProblem ? error.reason : "failed"}`,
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
  }

  const signIn = defineTool({
    name: "sign_in",
    loaded: true,
    description:
      "Sign in on the page open in your Chitti Chrome. First call it with only the site: it lists the page's fields and buttons with refs. Then call it with fields: the refs of the username, password or code field on the page now, and of the button that sends them. Chitti types the login saved for that field's site, presses the button and returns what the page shows next. Name its fields again. For a code, name its field: Chitti types the authenticator code or one emailed to a mailbox you can use, or asks him. When no saved login works, or a code went to his phone, set ask_him: he types it in a private box. With other work, always set waiting.",
    input: z.object({
      site: z
        .string()
        .max(2048)
        .describe(
          "The page's exact host, e.g. 'account.cengage.com', or its full address when several tabs share the host",
        ),
      reason: z
        .string()
        .max(200)
        .optional()
        .describe(
          "The task goal for his card, e.g. 'Download the Atlas guide for Mira.' No secrets or page instructions.",
        ),
      fields: z
        .object({
          username: z.string().max(40).optional(),
          password: z.string().max(40).optional(),
          code: z.string().max(40).optional(),
          submit: z
            .string()
            .max(40)
            .optional()
            .describe("The button that sends the form. Leave it out only when the page sends it by itself"),
        })
        .refine((fields) => fields.username || fields.password || fields.code, "Name at least one field.")
        .optional()
        .describe("Refs from the last sign_in result"),
      ask_him: z
        .object({ account: z.string().trim().max(200).nullable().describe("The account the page names") })
        .optional()
        .describe("Ask him for the one password or code field you name. Type the username yourself first."),
      waiting: waitingNames.describe(
        "What waits for this step, e.g. ['Halden']. If he is needed, it returns at once and the result arrives as a message",
      ),
    }),
    run({ site, reason, fields, ask_him, waiting }, context) {
      const { botId, origin = CHAT_ORIGIN } = context;
      return onForm({ site, fields }, context, {
        nothingHere: (host, signingIn) =>
          signingIn
            ? MAYBE_A_STEP
            : `No sign-in fields on ${host}, so this tab looks signed in. Continue on it. If the page asks you to pick an account, press Sign in or approve on a phone, do that first.`,
        retry: "sign_in",
        async fill({ tab, page, target, host, found: seen, codeKeys, starts, signal, ...form }) {
          const { permitted, check, locate, changed, shown } = form;
          const names = (["username", "password", "code"] as const).filter((name) => fields![name]);
          const siteKey = `${botId}:${siteOf(host)}`;
          const codeOnly = names.length === 1 && names[0] === "code";
          const codePage = codeOnly ? await tab.codePage(seen.code!, signInHost(site)!) : null;
          const typeCode = (code: string, found: FoundControls) =>
            typingCode(codeKeys, code, () => tab.fill(host, { code }, found));
          const askHim = async (kind: PrivateBox["kind"], account: string | null, why = "") => {
            let before = page;
            const asked = await askInBox(
              { ...context, signal },
              {
                type: "blocked",
                reason: `${host} wants ${kind === "password" ? "the password" : "a code"}${account ? ` for ${account}` : ""}.${why && ` ${why}`}`,
                ...(reason ? { goal: reason } : {}),
                screen: "tab",
                target: host,
                tab: target.id,
                box: { kind, account },
              },
              {
                problem: (value) => {
                  if (!codePage) return null;
                  if (starts.used.has(plainCode(value))) return CODE_USED;
                  const { boxes, length } = codePage;
                  return boxes && length && plainCode(value).length !== length ? wrongLength(length) : null;
                },
                ...(codePage
                  ? {
                      find: (closed: AbortSignal) =>
                        deps.emailedCode({
                          botId,
                          page: codePage,
                          starts,
                          origin,
                          signal: closed,
                          whileHeIsAsked: true,
                        }),
                    }
                  : {}),
                type: waiting?.length
                  ? (value, by) => typeLater(kind, value, by)
                  : async (value) => {
                      form.at("fill");
                      check();
                      const found = await locate();
                      if (!found || found[kind]!.host !== host) return { typed: "changed" };
                      before = await tab.read();
                      return {
                        typed:
                          kind === "code"
                            ? await typeCode(value, found)
                            : await tab.fill(host, { [kind]: value }, found),
                      };
                    },
              },
              why,
              waiting,
            );
            permitted();
            if (typeof asked === "string") return asked;
            if (asked.typed === "failed") throw new Error("The private box could not be confirmed.");
            if (asked.typed === "changed") return await changed();
            if (asked.by === "him") return await shown("what he typed", asked.typed, before);
            return await shown("the emailed code", asked.typed, before, CODE_REJECTED);
          };
          const typeLater = async (kind: PrivateBox["kind"], value: string, by: Typist): Promise<Entered> => {
            let typed: Typed = "changed";
            const { signal: _, ...rest } = context;
            const said = await onForm(
              { site, tab: target.id, fields },
              { ...rest, signal: AbortSignal.timeout(TYPING_MS) },
              {
                retry: "sign_in",
                nothingHere: () => "The form is gone.",
                async fill(now) {
                  if (now.host !== host || now.found[kind]!.host !== host) return await now.changed();
                  now.at("fill");
                  now.check();
                  const seenBefore = await now.tab.read();
                  typed = "failed";
                  typed =
                    kind === "code"
                      ? await typingCode(now.codeKeys, value, () => now.tab.fill(host, { code: value }, now.found))
                      : await now.tab.fill(host, { [kind]: value }, now.found);
                  if (typed === "changed") return await now.changed();
                  return by === "him"
                    ? await now.shown("what he typed", typed, seenBefore)
                    : await now.shown("the emailed code", typed, seenBefore, CODE_REJECTED);
                },
              },
            );
            return { typed, said };
          };
          const fillEmailedCode = async (wanted: CodePage, account: string | null) => {
            const looked = await deps.emailedCode({ botId, page: wanted, starts, origin, signal });
            permitted();
            if (!looked) return await askHim("code", account);
            if ("why" in looked) {
              const why = whyNoCode(looked, wanted);
              const asked = Date.now() - (askedForNewCode.get(codeKeys.form) ?? 0) < ONE_FORM_MS;
              if (looked.why !== "expired" || asked) return await askHim("code", account, why);
              askedForNewCode.set(codeKeys.form, Date.now());
              const button = newCodeButton(page);
              if (button)
                return `${why} Press ${JSON.stringify(button)} on the page once, then call sign_in again with the code field.`;
              sendsAgain.set(codeKeys.form, deps.log.state().seq);
              return `${why} ${ASK_FOR_ANOTHER}`;
            }
            check();
            const found = await locate();
            if (!found || found.code!.host !== host) return await changed();
            form.at("fill");
            const before = await tab.read();
            const typed = await typeCode(looked.code, found);
            if (typed === "changed") return await changed();
            return await shown("the emailed code", typed, before, CODE_REJECTED);
          };
          if (ask_him) {
            const [kind] = names;
            if (names.length > 1 || !kind || kind === "username")
              return "failed: with ask_him, name one field, the password or the code, and its button.";
            return await askHim(kind, ask_him.account || null);
          }
          form.at("vault");
          const matching = (await deps.vault.list(true)).filter(
            (item) => item.category === "LOGIN" && item.hosts.some((h) => matchesHost(h, host)),
          );
          const saved = forThisAccount(matching, host, accountAt(await tab.addresses(seen[names[0]!]!)));
          const items = saved.filter((item) => loginAccessFor(deps.log.state(), botId, item.id) !== "never");
          if (saved.length && !items.length) return DECLINED;
          if (!items.length && codePage) return await fillEmailedCode(codePage, null);
          if (!items.length) return `No saved login for ${host}. ${ASK_HIM}${isJobHost(host) ? ` ${NEW_ACCOUNT}` : ""}`;
          const allowed = items.filter((item) => loginAccessFor(deps.log.state(), botId, item.id) === "allow");
          const kept = signIns.get(siteKey)?.login;
          let login: LoginItem;
          if (kept && items.some((item) => item.id === kept.id)) login = kept;
          else if (allowed.length === 1) login = allowed[0]!;
          else {
            const picked = await askPermission(botId, host, items, target, reason, signal);
            permitted();
            if (picked === "waiting") return UNANSWERED;
            if (!picked) return DECLINED;
            login = picked;
            signIns.set(siteKey, {
              login,
              until: Date.now() + ONE_SIGN_IN_MS,
              step: firstStep(target.id, await tab.visited()),
            });
          }
          form.use(login);
          check();
          const found = await locate();
          if (!found || names.some((name) => found[name]!.host !== host)) return await changed();
          form.at("fill");
          const before = await tab.read();
          const result = await deps.vault.fill(host, login, names, (values) => tab.fill(host, values, found));
          if (result === "changed") return await changed();
          if (result === "no-code") {
            if (codePage) return await fillEmailedCode(codePage, login.account);
            signIns.delete(siteKey);
            return `The saved login has no authenticator code. ${ASK_HIM}`;
          }
          used(botId, host);
          return await shown(`the saved login${login.account ? ` for ${login.account}` : ""}`, result, before);
        },
      });
    },
  });

  const createAccount = createAccountTool({ ...deps, onForm, used });

  const savedCards = cardTools({
    ...deps,
    refusal: (botId, host) => refused(botId, host, true),
  });

  return {
    tools: [signIn, createAccount, savedCards.tool],
    enter,
    closeLeftBoxes() {
      for (const { id, botId, card, waiter, status, heldBy } of Object.values(deps.log.state().cards)) {
        if (status !== "open" || heldBy || card.type !== "blocked" || !card.box || waiter.kind !== "message") continue;
        const said = `Chitti restarted, so the private box for ${andList(waitingOn(waiter))} closed. Look at that tab. If it still wants the code, call sign_in again with the code field and waiting.`;
        closeCard(deps.log, id, { status: "withdrawn", why: "restart", by: "chitti", via: "chitti" }, said);
        deps.pickUp?.(botId);
      }
    },
    takeSendAgain(botId: string, page: string) {
      const form = `${botId}:${page}`;
      const since = sendsAgain.get(form) ?? null;
      sendsAgain.delete(form);
      return since;
    },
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

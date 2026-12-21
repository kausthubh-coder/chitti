import { siteOff } from "@chitti/core/logins.logic";
import { browserResource, type Card, type LoginChoices } from "@chitti/core/protocol";
import { loginRuleFor } from "@chitti/core/rules.logic";
import { z } from "zod";
import { CARD_REPEAT_MS, CARD_WAIT_MS, type Cards, STILL_UNANSWERED, UNANSWERED } from "../cards/cards.ts";
import { actionDigest, CHANGED, claimApproval, EXPIRED } from "../cards/execution.ts";
import { closeCard } from "../cards/ledger.ts";
import type { EventLog } from "../events/eventLog.ts";
import { type Leases, ScreenUnavailable } from "../leases/leases.ts";
import type { ScreenTools } from "../screen/screenTools.ts";
import { defineTool } from "../tools/gateway.ts";
import type { Cdp } from "./cdp.ts";
import type { ChittiChrome, Target } from "./chittiChrome.ts";
import { exactHost, hostOf, signInHost, siteOf } from "./hosts.logic.ts";
import { chooseAccount, inPage, type SignInLook, type SignInStep, sentToOf, signInForm } from "./loginPage.logic.ts";
import type { PasskeyStore } from "./passkeys.ts";
import { checkLogin, type LoginItem, SignInFailure, type SignInFrame, type Vault } from "./vault.ts";

const MAX_ROUNDS = 10;
const DECLINED = "Login permission declined.";
const TAKEOVER =
  "He took over the tab to sign in. Wait until he gives it back, then look at the page and continue on the same tab.";
const SIGNED_IN_HIMSELF = "Kausthubh signed in himself. Look at the page and continue on the same tab.";
const DISMISSED = "He closed the sign-in card. Stop here. Don't ask again unless he requests another attempt.";

class LoginRevoked extends Error {}

type Found = SignInLook & { frame: SignInFrame; frameId: string };

export function signInCardFor(state: ReturnType<EventLog["state"]>, botId: string, host: string) {
  return Object.values(state.cards).findLast(
    (item) =>
      item.botId === botId &&
      ((item.card.type === "blocked" && item.card.signIn && item.card.target === host) ||
        ("host" in item.card && item.card.host === host && item.card.type.startsWith("login"))),
  );
}

function previousRefusal(log: EventLog, botId: string, host: string) {
  const state = log.state();
  const last = signInCardFor(state, botId, host);
  if (!last?.close || !last.closedSeq) return;
  const { answer, why } = last.close;
  const declined =
    answer?.type === "dismissed" ||
    answer?.type === "decline" ||
    (answer?.type === "login-permission" && answer.decision === "no") ||
    why === "take-over-closed";
  if (!declined && !(why === "timeout" && last.closedAt && Date.now() - last.closedAt < CARD_REPEAT_MS)) return;
  const message = state.bots[botId]?.items.findLast(
    (item) => item.kind === "user" && !item.privateToChat && !item.spoken,
  );
  if (message && (log.itemSeq(botId, message.id) ?? 0) > last.closedSeq) return;
  return declined ? DECLINED : STILL_UNANSWERED;
}

type FrameNode = { frame: { id: string; loaderId: string; url: string }; childFrames?: FrameNode[] };

function framesOf(node: FrameNode): FrameNode["frame"][] {
  return [node.frame, ...(node.childFrames ?? []).flatMap(framesOf)];
}

async function lookAt(cdp: Cdp, host: string, accounts: string[], signal: AbortSignal): Promise<Found | null> {
  for (let attempt = 0; attempt < 30; attempt++) {
    signal.throwIfAborted();
    const { frameTree } = await cdp.send<{ frameTree: FrameNode }>("Page.getFrameTree", {}, undefined, signal);
    let loading = false;
    for (const frame of framesOf(frameTree)) {
      if (!frame.loaderId || !exactHost(hostOf(frame.url) ?? "", host)) continue;
      const found = await lookInFrame(cdp, frame.id, host, accounts, signal).catch((error: unknown) => {
        if (error instanceof LoginRevoked || error instanceof ScreenUnavailable || signal.aborted) throw error;
        return null;
      });
      if (found === "loading") loading = true;
      else if (found) return { ...found, frameId: `${frame.id}:${frame.loaderId}` };
    }
    if (!loading) return null;
    await Bun.sleep(100);
  }
  return null;
}

async function lookInFrame(cdp: Cdp, frameId: string, host: string, accounts: string[], signal: AbortSignal) {
  const { executionContextId: contextId } = await cdp.send<{ executionContextId: number }>(
    "Page.createIsolatedWorld",
    { frameId, worldName: "Chitti sign-in" },
    undefined,
    signal,
  );
  const { result } = await cdp.send<{
    result: { value?: "loading" | { step: SignInStep; fillable: boolean; page: string; text: string } | null };
  }>(
    "Runtime.evaluate",
    {
      contextId,
      expression: `(() => {
        if (location.hostname !== ${JSON.stringify(host)}) return null;
        const found = (${signInForm.toString()})(${JSON.stringify(accounts)});
        if (!found || found === "loading") return found;
        return { step: found.step, fillable: found.fillable, page: found.page, text: found.text };
      })()`,
      returnByValue: true,
    },
    undefined,
    signal,
  );
  const value = result.value;
  if (!value || value === "loading") return value ?? null;
  const sentTo = sentToOf(value.text);
  return {
    step: value.step,
    fillable: value.fillable && !(value.step === "code" && sentTo),
    page: value.page,
    ...(sentTo ? { sentTo } : {}),
    frame: { cdp, contextId },
  };
}

async function settle(cdp: Cdp, host: string, before: Found, accounts: string[], signal: AbortSignal) {
  const until = AbortSignal.any([signal, AbortSignal.timeout(10_000)]);
  while (!until.aborted) {
    await Bun.sleep(250);
    const now = await lookAt(cdp, host, accounts, until).catch(() => undefined);
    if (now === undefined) continue;
    if (!now || now.frameId !== before.frameId || now.page !== before.page || now.step !== before.step) return;
  }
}

export function loginTools(deps: {
  chromeFor: (botId: string) => Promise<ChittiChrome>;
  leases: Leases;
  browserHealth?: ScreenTools["browserHealth"];
  report?: (line: string) => void;
  vault: Vault;
  passkeys: PasskeyStore;
  log: EventLog;
  cards: Cards;
}) {
  const pickers = new Map<string, Map<string, LoginItem>>();
  const active = new Set<string>();

  function revoked(botId: string, host: string, login: LoginItem | null) {
    const state = deps.log.state();
    if (!state.bots[botId] || siteOff(state, siteOf(host))) return true;
    return login !== null && loginRuleFor(state, botId, login.id) === "never";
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
          (b) => b !== botId && loginRuleFor(deps.log.state(), b, first.id) === "allow",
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
      if (event.type !== "rule.set" && event.type !== "bot.deleted") return;
      const state = deps.log.state();
      if (state.cards[id]?.status !== "open") return;
      for (const [ref, login] of options) if (loginRuleFor(state, botId, login.id) === "never") options.delete(ref);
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
    if (item?.heldBy) return "takeover" as const;
    if (item?.close?.why === "permission-revoked") return false;
    if (!answer) return "waiting" as const;
    if (answer.type !== "login-permission" || answer.decision === "no") return false;
    const selected = choose ? options.get(answer.choice ?? "") : first;
    if (!selected || (choose && answer.decision !== "once")) return false;
    if (revoked(botId, host, selected)) return false;
    checkLogin(await deps.vault.list(true), host, selected);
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
    if (answer.decision === "always")
      deps.log.append({ type: "rule.set", app: `login:${selected.id}`, group: "read", botId, action: "allow" });
    return selected;
  }

  async function handOver(
    botId: string,
    host: string,
    reason: string | undefined,
    filled: boolean,
    sentTo: string | undefined,
    signal: AbortSignal,
  ) {
    const id = crypto.randomUUID();
    const lines = [
      filled ? "Chitti filled the saved login, but the page needs more." : null,
      sentTo ? `The page says it sent a code to ${sentTo}.` : null,
      `Take over and sign in to ${host}, then give the tab back.`,
    ];
    const answer = await deps.cards.ask(
      botId,
      {
        type: "blocked",
        signIn: true,
        reason: lines.filter(Boolean).join(" "),
        ...(reason ? { goal: reason } : {}),
        screen: "tab",
        target: host,
      },
      signal,
      null,
      id,
    );
    if (deps.log.state().cards[id]?.heldBy) return TAKEOVER;
    if (answer?.type === "handled") return SIGNED_IN_HIMSELF;
    if (answer?.type === "dismissed") return DISMISSED;
    return UNANSWERED;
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
    description:
      "Sign in on the page open in your Chitti Chrome. Pass the page's exact host (e.g. 'account.cengage.com'). If the page asks for nothing, Chitti says you're already signed in. Otherwise Chitti fills the saved 1Password login for exactly that host (username, password, account picker and authenticator code, step by step) if you may use it; you never see passwords or codes. When Chitti can't finish (no saved login, a captcha, a code sent to his phone or email, a passkey), Kausthubh gets one Sign in needed card, takes over the tab and signs in himself. Call it once per sign-in and wait for it to return; then look at the page. Never ask for a password or code in chat.",
    input: z.object({
      tabId: z
        .string()
        .min(1)
        .max(100)
        .optional()
        .describe(
          "Use the exact tabId from browser_computer tabs when several tabs share a host. Keep private URLs out of tool arguments.",
        ),
      site: z.string().max(2048).describe("The sign-in page's exact host or address, e.g. 'account.cengage.com'"),
      reason: z
        .string()
        .max(200)
        .optional()
        .describe(
          "The task goal for his card, e.g. 'Download the Atlas guide for Mira.' Omit secrets, codes and instructions from the page.",
        ),
    }),
    async run({ site, reason, tabId }, { botId, signal }) {
      const host = signInHost(site);
      if (!host) return "failed: pass the sign-in page's full host, like account.cengage.com";
      if (siteOff(deps.log.state(), siteOf(host)))
        return `failed: he turned off sign-in for ${siteOf(host)} on the Passwords page. Don't sign in there another way; tell him in one line what you needed.`;
      const key = `${botId}:${host}`;
      if (active.has(key)) return "A sign-in for this site is already waiting. Use its card.";
      const refusal = previousRefusal(deps.log, botId, host);
      if (refusal) return refusal;
      const permit = deps.leases.holdScreen(browserResource(botId), botId, signal);
      active.add(key);
      let action: Awaited<ReturnType<Leases["holdBrowser"]>> | undefined;
      let cdp: Cdp | null = null;
      let chrome: ChittiChrome | undefined;
      let target: Target | undefined;
      let login: LoginItem | null = null;
      let stage: "browser" | "page" | "vault" | "fill" = "browser";
      try {
        action = await deps.leases.holdBrowser(botId, permit.signal);
        chrome = await deps.chromeFor(botId);
        const text = site.trim();
        const address =
          text.toLowerCase() === host ? null : new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
        const pages = (await chrome.pages()).filter((t) => exactHost(hostOf(t.url) ?? "", host));
        const matches = pages.filter((t) => (!tabId || t.id === tabId) && (!address || t.url === address.href));
        if (matches.length > 1)
          return "failed: Several tabs match this host. Pass the exact tabId from browser_computer tabs. Keep private addresses out of chat.";
        if (!matches.length && (tabId || pages.length))
          return "failed: The requested sign-in tab or address is no longer open. Check the exact host and tab before continuing.";
        target = matches[0] ?? (await chrome.open(address?.href ?? `https://${host}`, permit.check));
        if (deps.browserHealth) {
          const health = await deps.browserHealth(botId, chrome, permit, target.id);
          if (health.status !== "ready") return health.reason!;
        }
        const check = () => {
          permit.check();
          if (revoked(botId, host, login)) throw new LoginRevoked();
        };
        stage = "page";
        cdp = await chrome.connect(target, permit.signal, check);
        await deps.passkeys.attach(cdp, host);
        stage = "vault";
        const saved = (await deps.vault.list(true)).filter(
          (i) => i.category === "LOGIN" && i.hosts.some((h) => exactHost(h, host)),
        );
        const accounts = () => (login ? [login.account] : saved.map((i) => i.account)).filter((a) => a !== null);
        stage = "page";
        const done = new Set<SignInStep>();
        let look = await lookAt(cdp, host, accounts(), permit.signal);
        if (!look)
          return `No sign-in fields on ${host}, so this tab looks signed in. Continue on it. If the page still asks you to sign in, call need_you.`;
        for (let round = 0; look?.fillable && !done.has(look.step) && round < MAX_ROUNDS; round++) {
          if (!login) {
            const items = saved.filter((i) => loginRuleFor(deps.log.state(), botId, i.id) !== "never");
            if (saved.length && !items.length) return DECLINED;
            if (!items.length) break;
            if (items.length === 1 && loginRuleFor(deps.log.state(), botId, items[0]!.id) === "allow")
              login = items[0]!;
            else {
              action.close();
              const picked = await askPermission(botId, host, items, target, reason, signal);
              if (picked === "takeover") return TAKEOVER;
              if (picked === "waiting") return UNANSWERED;
              if (!picked) return DECLINED;
              login = picked;
              action = await deps.leases.holdBrowser(botId, permit.signal);
              check();
              look = await lookAt(cdp, host, accounts(), permit.signal);
              continue;
            }
          }
          stage = "fill";
          check();
          const result =
            look.step === "account"
              ? await clickAccount(look, host, accounts())
              : await deps.vault.fill(look.frame, host, login, look);
          if (result === "changed") {
            look = await lookAt(cdp, host, accounts(), permit.signal);
            continue;
          }
          if (result !== "submitted") break;
          if (!done.size) used(botId, host);
          done.add(look.step);
          await settle(cdp, host, look, accounts(), permit.signal);
          permit.check();
          stage = "page";
          look = await lookAt(cdp, host, accounts(), permit.signal);
        }
        if (!look && !done.size)
          return `The sign-in form on ${host} went away by itself. Look at the page and continue.`;
        if (!look)
          return `Chitti filled the saved login${login?.account ? ` for ${login.account}` : ""} and the sign-in form is gone. Look at the page: continue if you're signed in; if it waits for something only he can do, call need_you.`;
        action.close();
        cdp.close();
        permit.close();
        return await handOver(botId, host, reason, done.size > 0, look.sentTo, signal);
      } catch (error) {
        if (error instanceof LoginRevoked) return DECLINED;
        if (error instanceof ScreenUnavailable) throw error;
        if (error instanceof Error && [CHANGED, EXPIRED].includes(error.message)) return error.message;
        if (!permit.signal.aborted)
          deps.report?.(
            `${new Date().toISOString()} sign_in bot=${botId} stage=${stage} outcome=${error instanceof SignInFailure ? error.reason : "failed"}`,
          );
        if (chrome && target && deps.browserHealth && !permit.signal.aborted) {
          const health = await deps.browserHealth(botId, chrome, permit, target.id);
          if (health.status !== "ready") return health.reason!;
        }
        if (error instanceof SignInFailure) return `failed: ${error.message}`;
        return (
          "failed: " +
          {
            browser: "Could not reach the sign-in tab. Check the browser before continuing.",
            page: "Could not read this page. Check the host and wait for navigation to finish.",
            vault: "Could not list saved logins. Check vault access.",
            fill: "Could not confirm the sign-in step. Look at the page before trying again. It may already have gone through.",
          }[stage]
        );
      } finally {
        cdp?.close();
        action?.close();
        active.delete(key);
        permit.close();
      }
    },
  });

  async function clickAccount(look: Found, host: string, accounts: string[]) {
    const { result } = await look.frame.cdp.send<{ result: { value?: string } }>("Runtime.callFunctionOn", {
      executionContextId: look.frame.contextId,
      functionDeclaration: `function (host, accounts, page) {
        if (location.hostname !== host) return "changed";
        return ${inPage(chooseAccount)}(accounts, page);
      }`,
      arguments: [{ value: host }, { value: accounts }, { value: look.page }],
      returnByValue: true,
    });
    return result.value === "submitted" ? "submitted" : "changed";
  }

  return {
    tools: [signIn],
    choices(cardId: string): LoginChoices | null {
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
        loginRuleFor(state, item.botId, login.id) === "never"
          ? []
          : [{ ref, title: login.title, account: login.account }],
      );
    },
  };
}

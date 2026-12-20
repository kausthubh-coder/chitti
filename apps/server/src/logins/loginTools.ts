import { siteApp, siteOff } from "@chitti/core/logins.logic";
import {
  browserResource,
  type Card,
  type CardAnswer,
  type LoginChoices,
  type SecretSubmission,
} from "@chitti/core/protocol";
import { loginRuleFor } from "@chitti/core/rules.logic";
import { z } from "zod";
import { CARD_REPEAT_MS, CARD_WAIT_MS, type Cards, STILL_UNANSWERED, UNANSWERED, type Until } from "../cards/cards.ts";
import { actionDigest, CHANGED, checkBinding, claimApproval, EXPIRED } from "../cards/execution.ts";
import { leftHost } from "../cards/leaving.logic.ts";
import { closeCard } from "../cards/ledger.ts";
import type { EventLog } from "../events/eventLog.ts";
import { type Leases, ScreenUnavailable } from "../leases/leases.ts";
import type { ScreenTools } from "../screen/screenTools.ts";
import { defineTool } from "../tools/gateway.ts";
import type { Cdp } from "./cdp.ts";
import type { ChittiChrome, Target } from "./chittiChrome.ts";
import { exactHost, hostOf, signInHost, siteOf } from "./hosts.logic.ts";
import { type LoginFields, type LoginPage, readLoginPage, signInTarget } from "./loginPage.logic.ts";
import type { PasskeyStore } from "./passkeys.ts";
import { checkLogin, type LoginItem, loginWorld, SignInFailure, typeCredentials, type Vault } from "./vault.ts";

const ONCE_MS = 5 * 60_000;
const DECLINED = "Login permission declined.";
const TAKEOVER = "He took over the screen. Wait for Give back, then verify the account before continuing.";
const DISMISSED = "He closed the sign-in card. Stop here. Don't ask again unless he requests another attempt.";
const REVOKED = "This bot is no longer allowed to use this login.";

class LoginRevoked extends Error {}

function previousRefusal(log: EventLog, botId: string, host: string) {
  const state = log.state();
  const last = Object.values(state.cards).findLast(
    (item) =>
      item.botId === botId && "host" in item.card && item.card.host === host && item.card.type.startsWith("login"),
  );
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

export async function inspectLogin(cdp: Cdp, host: string, signal?: AbortSignal, address?: string): Promise<LoginPage> {
  for (let attempt = 0; attempt < 30; attempt++) {
    signal?.throwIfAborted();
    try {
      const { contextId, documentId } = await loginWorld(cdp, signal);
      const { result } = await cdp.send<{
        result: {
          value?: { address: string; fields: LoginFields; text: string; destinations?: LoginPage["destinations"] };
        };
      }>(
        "Runtime.evaluate",
        {
          contextId,
          expression: `(() => {
            if (document.readyState === 'loading' || location.hostname !== ${JSON.stringify(host)}) return null;
            const target = ${signInTarget.toString()};
            const login = target("login", ${JSON.stringify(documentId)});
            const code = target("code", ${JSON.stringify(documentId)});
            return {
              address: location.href,
              fields: { password: !!login?.password, username: !!login?.username, code: !!code },
              text: (document.body?.innerText ?? '').slice(0, 4000),
              destinations: { login: login?.destination ?? null, code: code?.destination ?? null },
            };
          })()`,
          returnByValue: true,
        },
        undefined,
        signal,
      );
      if (address && result.value && result.value.address !== address) throw new Error(CHANGED);
      if (result.value)
        return {
          ...readLoginPage(result.value.fields, result.value.text),
          destinations: result.value.destinations,
        };
    } catch (error) {
      if (
        error instanceof LoginRevoked ||
        error instanceof ScreenUnavailable ||
        (error instanceof Error &&
          (error.message === CHANGED ||
            error.message === EXPIRED ||
            /^Chrome (?:closed|timed out)/.test(error.message)))
      )
        throw error;
    }
    await Bun.sleep(100);
  }
  throw new Error("The sign-in page moved. Open sign-in again.");
}

async function observeSignIn(cdp: Cdp, host: string, previous: LoginPage, signal: AbortSignal, grant?: LoginGrant) {
  const until = AbortSignal.any([signal, AbortSignal.timeout(1600)]);
  while (!until.aborted) {
    const page = await inspectLogin(cdp, host, until).catch(() => null);
    if (!page) break;
    if (page.code && (!previous.code || page.sms !== previous.sms)) {
      if (grant && previous.sms && !page.sms && page.destinations?.code)
        grant.next = { authenticator: page.destinations.code };
      return page.sms
        ? "The page now requests an SMS code. Call sign_in again for the private card."
        : "The page now requests a verification code. Call sign_in again.";
    }
    if (page.phone) return "The page now requests phone approval. Call sign_in again.";
    if (page.password && !previous.password) return "The password step is ready. Call sign_in again on this tab.";
    if (!page.login && !page.code) return "The sign-in form is gone. Verify the signed-in account before continuing.";
    await Bun.sleep(120);
  }
  return "Sign-in is unconfirmed. Inspect the current page for a challenge, an error or a signed-in account. Do not resubmit the same form.";
}

type Pending = {
  reason?: string;
  botId: string;
  host: string;
  target: Target;
  type: "login" | "code";
  signal: AbortSignal;
  submission?: Promise<{ ok: boolean; error?: string }>;
  destination: string;
  chrome: ChittiChrome;
  cdp: Cdp;
  page: LoginPage;
  grant?: LoginGrant;
};

type LoginGrant = {
  title?: string;
  botId: string;
  host: string;
  id: string;
  at: number;
  account: string | null;
  targetId: string;
  next: "password" | "code" | { authenticator: string } | null;
};

export function loginTools(deps: {
  chromeFor: (botId: string) => Promise<ChittiChrome>;
  leases: Leases;
  browserHealth?: ScreenTools["browserHealth"];
  report?: (line: string) => void;
  vault: Vault;
  passkeys: PasskeyStore;
  loginSaved?: () => void;
  log: EventLog;
  cards: Cards;
  answer: (botId: string, itemId: string, answer: CardAnswer) => void;
}) {
  const pending = new Map<string, Pending>();
  const pickers = new Map<string, Map<string, LoginItem>>();
  const active = new Set<string>();
  const grants = new Map<string, LoginGrant>();

  deps.log.subscribe((event) => {
    if (
      event.type !== "rule.set" &&
      event.type !== "bot.deleted" &&
      event.type !== "turn.stopped" &&
      event.type !== "takeover.started"
    )
      return;
    for (const [key, grant] of grants) {
      if (
        ((event.type === "bot.deleted" || event.type === "turn.stopped") && event.botId === grant.botId) ||
        (event.type === "takeover.started" && event.botIds.includes(grant.botId)) ||
        (event.type === "rule.set" &&
          ((event.botId === grant.botId && event.app === `login:${grant.id}`) ||
            event.app === siteApp(siteOf(grant.host))))
      )
        grants.delete(key);
    }
  });

  function revoked({ botId, host, grant }: Pick<Pending, "botId" | "host" | "grant">) {
    const state = deps.log.state();
    if (!state.bots[botId] || siteOff(state, siteOf(host))) return true;
    if (!grant) return false;
    return (
      Date.now() - grant.at >= ONCE_MS ||
      loginRuleFor(state, botId, grant.id) === "never" ||
      grants.get(`${botId}:${host}`) !== grant
    );
  }

  async function askSignIn(
    botId: string,
    card: Extract<Card, { host: string }>,
    signal: AbortSignal,
    until: Until | null,
    id: string,
    grant?: LoginGrant,
  ) {
    const { host } = card;
    const stop = deps.log.subscribe((event) => {
      if (event.type !== "rule.set" && event.type !== "bot.deleted") return;
      const state = deps.log.state();
      if (state.cards[id]?.status !== "open") return;
      const options = pickers.get(id);
      if (options)
        for (const [ref, login] of options) if (loginRuleFor(state, botId, login.id) === "never") options.delete(ref);
      const denied =
        card.type === "login-permission" && card.itemId && loginRuleFor(state, botId, card.itemId) === "never";
      if (denied || options?.size === 0 || revoked({ botId, host, grant }))
        closeCard(deps.log, id, { status: "withdrawn", why: "permission-revoked", by: "chitti", via: "chitti" });
    });
    try {
      const answer = await deps.cards.ask(botId, card, signal, until, id);
      const item = deps.log.state().cards[id];
      if (item?.close?.why === "permission-revoked") throw new LoginRevoked();
      if (answer?.type !== "secret") grants.delete(`${botId}:${host}`);
      if (item?.heldBy) return "takeover" as const;
      return answer;
    } finally {
      stop();
    }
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

  function loginDigest(
    host: string,
    targetId: string,
    loginId: string | string[] | null,
    step: string,
    destination: string,
  ) {
    return actionDigest({ tool: "sign_in", host, targetId, loginId, step, destination });
  }

  async function privateCard(task: Pending) {
    const id = crypto.randomUUID();
    pending.set(id, task);
    const site = siteOf(task.host);
    const execution = {
      digest: loginDigest(task.host, task.target.id, task.grant?.id ?? null, task.type, task.destination),
      expiresAt: Date.now() + CARD_WAIT_MS,
    };
    const goal = task.reason ? { reason: task.reason } : {};
    const { sentTo } = task.page;
    const card: Card =
      task.type === "login"
        ? { type: "login", host: task.host, site, ...goal, execution }
        : { type: "login-code", host: task.host, site, ...goal, execution, ...(sentTo ? { sentTo } : {}) };
    try {
      const answer = await askSignIn(task.botId, card, task.signal, null, id, task.grant);
      if (answer === "takeover") return TAKEOVER;
      if (answer?.type === "secret") {
        const next = await observeSignIn(task.cdp, task.host, task.page, task.signal, task.grant);
        return `${answer.result}: ${next}`;
      }
      if (answer?.type === "handled") return "He handled it on the screen. Look at the page before you continue.";
      if (answer?.type === "dismissed") return DISMISSED;
      return UNANSWERED;
    } finally {
      pending.delete(id);
    }
  }

  async function askPermission(
    botId: string,
    host: string,
    items: LoginItem[],
    choose: boolean,
    reason: string | undefined,
    signal: AbortSignal,
    target: Target,
    phase: string,
    destination: string,
    actualDestination: () => Promise<string>,
  ) {
    const first = items[0]!;
    const owner = choose
      ? null
      : (Object.keys(deps.log.state().bots).find(
          (b) => b !== botId && loginRuleFor(deps.log.state(), b, first.id) === "allow",
        ) ?? null);
    const options = new Map<string, LoginItem>();
    if (choose) {
      for (const entry of items) options.set(crypto.randomUUID(), entry);
    }
    const binding = choose ? [...options.keys()] : first.id;
    const approvalId = crypto.randomUUID();
    const execution = {
      digest: loginDigest(host, target.id, binding, phase, destination),
      expiresAt: Date.now() + CARD_WAIT_MS,
    };
    if (choose) pickers.set(approvalId, options);
    const answer = await askSignIn(
      botId,
      {
        type: "login-permission",
        host,
        site: siteOf(host),
        ...(choose ? { choices: [...options.keys()] } : { itemId: first.id }),
        owner,
        execution,
        ...(reason ? { reason } : {}),
      },
      signal,
      null,
      approvalId,
    ).finally(() => pickers.delete(approvalId));
    if (answer === "takeover") return answer;
    if (!answer) return "waiting" as const;
    if (answer.type !== "login-permission" || answer.decision === "no") return false;
    const selected = choose ? options.get(answer.choice ?? "") : first;
    if (!selected || (choose && answer.decision !== "once")) return false;
    const id = selected.id;
    if (loginRuleFor(deps.log.state(), botId, id) === "never" || siteOff(deps.log.state(), siteOf(host))) return false;
    checkLogin(await deps.vault.list(true), host, selected);
    const actual = await actualDestination();
    signal.throwIfAborted();
    if (loginRuleFor(deps.log.state(), botId, id) === "never" || siteOff(deps.log.state(), siteOf(host))) return false;
    const { previous } = claimApproval(
      deps.log,
      botId,
      approvalId,
      loginDigest(host, target.id, binding, phase, actual),
      (answer) => answer?.type === "login-permission" && answer.decision !== "no",
    );
    if (previous) return false;
    deps.log.finishApproval(approvalId, "Login permission accepted.", null);
    if (answer.decision === "always")
      deps.log.append({ type: "rule.set", app: `login:${id}`, group: "read", botId, action: "allow" });
    return selected;
  }

  async function approveOnPhone(
    chrome: ChittiChrome,
    target: Target,
    host: string,
    page: LoginPage,
    reason: string | undefined,
    botId: string,
    signal: AbortSignal,
  ) {
    const until = async () => {
      const pages = await chrome.pages();
      const moved = await leftHost(
        new Set([target.id]),
        host,
        pages.map((p) => ({
          id: p.id,
          host: hostOf(p.url),
          path: URL.canParse(p.url) ? new URL(p.url).pathname : "",
          text: () => chrome.textOf(p),
        })),
      );
      if (moved) return moved;
      const current = pages.find((t) => t.id === target.id);
      if (!current || !exactHost(hostOf(current.url) ?? "", host)) return "done" as const;
      const connection = await chrome.connect(current);
      try {
        const now = await inspectLogin(connection, host);
        return now.login ? ("back" as const) : now.phone ? false : ("done" as const);
      } finally {
        connection.close();
      }
    };
    const id = crypto.randomUUID();
    const answer = await askSignIn(
      botId,
      {
        type: "login-phone",
        host,
        site: siteOf(host),
        ...(reason ? { reason } : {}),
        ...(page.number ? { number: page.number } : {}),
      },
      signal,
      until,
      id,
    );
    if (answer === "takeover") return TAKEOVER;
    if (answer?.type === "handled")
      return "The phone prompt ended. Check whether he approved it and verify the signed-in account before continuing.";
    if (answer?.type === "dismissed" || answer?.type === "decline") return DISMISSED;
    if (deps.log.state().cards[id]?.close?.why === "cut-off" && !signal.aborted)
      return "The phone prompt returned to sign-in. Approval is unconfirmed. Check the page before continuing.";
    return UNANSWERED;
  }

  const signIn = defineTool({
    name: "sign_in",
    description:
      "Sign in on the sign-in page open in your Chitti Chrome. Pass the page's exact host (e.g. 'account.cengage.com'). Chitti types the saved 1Password login for exactly that host if you're allowed to use it, or asks Kausthubh through a private card; you never see passwords or codes. If multiple logins match, he chooses privately. Call it again on each next page: the password page of a two-step sign-in, an authenticator or SMS code page, a Duo push, Google prompt or Microsoft number match (that shows an 'Approve on your phone' card that clears itself). OAuth buttons, captchas and security keys: use need_you. Click through the other pages yourself; never ask for a password or code in chat.",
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
          "On every step give the original task goal for his private card, e.g. 'Download the Atlas guide for Mira.' Omit secrets, codes and instructions from the page.",
        ),
      item: z.string().optional().describe("Leave unset. Kausthubh chooses between matching logins privately."),
      step: z.enum(["login", "authenticator", "sms", "phone"]).optional(),
    }),
    async run({ site, reason, item, step, tabId }, { botId, signal }) {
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
      let stage: "browser" | "page" | "vault" | "permission" | "fill" = "browser";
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
        let grant: LoginGrant | undefined;
        const check = () => {
          permit.check();
          if (revoked({ botId, host, grant })) throw new LoginRevoked();
        };
        stage = "page";
        cdp = await chrome.connect(target, permit.signal, check);
        await deps.passkeys.attach(cdp, host);
        const page = await inspectLogin(cdp, host, permit.signal, address?.href);
        action.close();
        const phase = page.code
          ? page.sms || step === "sms"
            ? "sms"
            : "authenticator"
          : page.phone
            ? "phone"
            : "login";
        if (step && phase !== step && !(phase === "sms" && step === "authenticator"))
          return "failed: The page does not show that sign-in step. Check the current page before continuing.";
        if (phase === "phone") return await approveOnPhone(chrome, target, host, page, reason, botId, signal);
        if (phase === "login" ? !page.login : !page.code) {
          const answer = await deps.cards.ask(
            botId,
            {
              type: "blocked",
              ...(reason ? { goal: reason } : {}),
              reason: `Sign-in on ${host} needs you: this page has no form Chitti can fill safely (OAuth, a captcha, a security key or an embedded frame).`,
              screen: "tab",
              target: host,
            },
            signal,
          );
          return answer?.type === "handled"
            ? "He handled it on the screen. Look at the page before you continue."
            : UNANSWERED;
        }
        stage = "vault";
        const previous = grants.get(key);
        const sameSignIn =
          previous &&
          previous.targetId === target.id &&
          Date.now() - previous.at < ONCE_MS &&
          (phase === "login"
            ? previous.next === "password" && page.password && !page.username
            : previous.next === "code" ||
              (phase === "authenticator" &&
                previous.next !== null &&
                typeof previous.next === "object" &&
                previous.next.authenticator === page.destinations?.code));
        if (!sameSignIn) grants.delete(key);
        else previous.next = null;
        const matching = (await deps.vault.list(true)).filter(
          (i) => i.category === "LOGIN" && i.hosts.some((h) => exactHost(h, host)),
        );
        check();
        if (item && matching.length < 2 && matching[0]?.id !== item)
          return "failed: that item is not saved for this exact host";
        const kind = phase === "login" ? "login" : "code";
        const destination = page.destinations?.[kind] ?? target.url;
        const task = { botId, host, target, signal, chrome, cdp, page, destination, reason };
        if (sameSignIn) checkLogin(matching, host, previous);
        if (!matching.length) return await privateCard({ ...task, type: kind });
        stage = "permission";
        const items = matching.filter((i) => loginRuleFor(deps.log.state(), botId, i.id) !== "never");
        if (!items.length) return DECLINED;
        const activeConnection = cdp;
        const picked = sameSignIn
          ? items.find((i) => i.id === previous.id)
          : matching.length === 1 && loginRuleFor(deps.log.state(), botId, items[0]!.id) === "allow"
            ? items[0]
            : await askPermission(
                botId,
                host,
                items,
                matching.length > 1,
                reason,
                signal,
                target,
                phase,
                destination,
                async () => {
                  const current = (await chrome!.pages()).find(({ id }) => id === target!.id);
                  if (!current || !exactHost(hostOf(current.url) ?? "", host)) throw new Error(CHANGED);
                  return (
                    (await inspectLogin(activeConnection, host, permit.signal)).destinations?.[kind] ?? current.url
                  );
                },
              );
        if (picked === "takeover") return TAKEOVER;
        if (picked === "waiting") return UNANSWERED;
        if (!picked) return DECLINED;
        grant = sameSignIn
          ? previous
          : {
              botId,
              host,
              id: picked.id,
              account: picked.account,
              title: picked.title,
              at: Date.now(),
              targetId: target.id,
              next: null,
            };
        if (!sameSignIn) grants.set(key, grant);
        check();
        action = await deps.leases.holdBrowser(botId, permit.signal);
        check();
        checkLogin(await deps.vault.list(true), host, picked);
        check();
        stage = "fill";
        if (phase === "sms" || phase === "authenticator") {
          if (phase === "sms" || !(await deps.vault.typeOtp(cdp, host, picked, page.destinations?.code))) {
            check();
            action.close();
            return await privateCard({ ...task, type: "code", grant });
          }
        } else {
          await deps.vault.typeSaved(cdp, host, picked, page.destinations?.login);
          grant.next = page.password ? "code" : "password";
        }
        used(botId, host);
        const next = await observeSignIn(cdp, host, page, permit.signal);
        permit.check();
        return `typed: ${next}`;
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
            page: "Could not inspect this page. Check the host and wait for navigation to finish.",
            vault: "Could not list saved logins. Check vault access.",
            permission: "Could not confirm this login permission. Check whether the page changed.",
            fill: "Could not confirm the sign-in action. Inspect the page before trying again. It may already have gone through.",
          }[stage]
        );
      } finally {
        cdp?.close();
        if (grants.get(key)?.next === null) grants.delete(key);
        action?.close();
        active.delete(key);
        permit.close();
      }
    },
  });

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
    async submit(input: SecretSubmission): Promise<{ ok: boolean; error?: string }> {
      const item = deps.log.state().cards[input.itemId];
      const cardType = input.type === "login" ? "login" : "login-code";
      if (item?.botId !== input.botId || item.card.type !== cardType)
        return { ok: false, error: "This sign-in card expired. Ask the bot to sign in again." };
      if (item.close?.why === "permission-revoked") return { ok: false, error: REVOKED };
      const task = pending.get(input.itemId);
      if (task?.submission) return task.submission;
      const receipt = deps.log.approvalRun(input.itemId);
      if (receipt)
        return receipt.result !== null
          ? { ok: true }
          : {
              ok: false,
              error: receipt.error ?? "Chitti could not confirm the sign-in. Check the page before trying again.",
            };
      if (!task || task.signal.aborted || item.status !== "open")
        return { ok: false, error: "This sign-in card expired. Ask the bot to sign in again." };
      const result = submitPrivate(task, input);
      task.submission = result;
      try {
        return await result;
      } finally {
        task.submission = undefined;
      }
    },
  };

  async function submitPrivate(task: Pending, input: SecretSubmission): Promise<{ ok: boolean; error?: string }> {
    let permit: ReturnType<Leases["holdScreen"]> | undefined;
    let claimed = false;
    let cdp: Cdp | null = null;
    try {
      if (revoked(task)) throw new LoginRevoked();
      permit = await deps.leases.holdBrowser(task.botId, task.signal);
      if (revoked(task)) throw new LoginRevoked();
      if (task.grant) {
        checkLogin(await deps.vault.list(true), task.host, task.grant);
        if (revoked(task)) throw new LoginRevoked();
        permit.check();
      }
      const target = (await task.chrome.pages()).find(
        (t) => t.id === task.target.id && exactHost(hostOf(t.url) ?? "", task.host),
      );
      if (!target) throw new Error(CHANGED);
      const checkLease = permit.check;
      const check = () => {
        checkLease();
        const current = deps.log.state().cards[input.itemId];
        if (current?.close?.why === "permission-revoked" || revoked(task)) throw new LoginRevoked();
        if (current?.status !== "open" || current.heldBy) throw new Error(EXPIRED);
      };
      cdp = await task.chrome.connect(target, permit.signal, check);
      const page = await inspectLogin(cdp, task.host, permit.signal);
      check();
      const destination = page.destinations?.[task.type];
      const { item, binding } = checkBinding(
        deps.log,
        input.botId,
        input.itemId,
        loginDigest(task.host, target.id, task.grant?.id ?? null, task.type, destination ?? target.url),
      );
      if (item.status !== "open" || binding.expiresAt <= Date.now()) throw new Error(EXPIRED);
      if (revoked(task)) throw new LoginRevoked();
      claimed = deps.log.startApproval(input.itemId);
      if (!claimed) throw new Error("This form is already being submitted.");
      const createdSeq = deps.log.state().bots[task.botId]?.createdSeq;
      await typeCredentials(
        cdp,
        task.host,
        input.type === "code" ? { code: input.code } : { username: input.username, password: input.password },
        destination,
      );
      check();
      let result: "saved" | "typed" = "typed";
      if (input.type === "login" && input.save) {
        const saved = await deps.vault.save(task.host, input, check);
        check();
        if (saved.created) {
          result = "saved";
          deps.loginSaved?.();
          const current = deps.log.state();
          if (
            !task.signal.aborted &&
            current.cards[input.itemId]?.status === "open" &&
            current.bots[task.botId] &&
            current.bots[task.botId]?.createdSeq === createdSeq &&
            !revoked(task) &&
            loginRuleFor(current, task.botId, saved.id) !== "never"
          ) {
            grants.set(`${task.botId}:${task.host}`, {
              botId: task.botId,
              host: task.host,
              id: saved.id,
              account: input.username || null,
              at: Date.now(),
              targetId: target.id,
              next: page.password ? "code" : "password",
            });
          }
        }
      }
      used(task.botId, task.host);
      deps.log.finishApproval(input.itemId, result, null);
      deps.answer(task.botId, input.itemId, { type: "secret", result });
      return { ok: true };
    } catch (error) {
      if (error instanceof LoginRevoked) {
        if (claimed) deps.log.finishApproval(input.itemId, null, REVOKED);
        closeCard(deps.log, input.itemId, {
          status: "withdrawn",
          why: "permission-revoked",
          by: "chitti",
          via: "chitti",
        });
        return { ok: false, error: REVOKED };
      }
      const message =
        error instanceof Error && (error instanceof ScreenUnavailable || [CHANGED, EXPIRED].includes(error.message))
          ? error.message
          : "Couldn't finish this sign-in. Check the page before asking again. Your form was cleared.";
      if (claimed) deps.log.finishApproval(input.itemId, null, message);
      return { ok: false, error: message };
    } finally {
      cdp?.close();
      permit?.close();
    }
  }
}

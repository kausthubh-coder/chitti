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
import { exactHost, hostOf, matchesHost, signInHost, siteOf } from "./hosts.logic.ts";
import { type FoundControls, type PageFields, type SignInPage, signInPage } from "./loginFields.ts";
import type { PasskeyStore } from "./passkeys.ts";
import { checkLogin, type LoginItem, type Vault, VaultProblem } from "./vault.ts";

const ONE_SIGN_IN_MS = 10 * 60_000;
const DECLINED = "Login permission declined.";
const TAKEOVER =
  "He took over the tab to sign in. Wait until he gives it back, then look at the page and continue on the same tab.";
const SIGNED_IN_HIMSELF = "Kausthubh signed in himself. Look at the page and continue on the same tab.";
const DISMISSED = "He closed the sign-in card. Stop here. Don't ask again unless he requests another attempt.";

class LoginRevoked extends Error {}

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
  browserHealth?: ScreenTools["browserHealth"];
  report?: (line: string) => void;
  vault: Vault;
  passkeys: PasskeyStore;
  log: EventLog;
  cards: Cards;
}) {
  const pickers = new Map<string, Map<string, LoginItem>>();
  const active = new Set<string>();
  const picks = new Map<string, { login: LoginItem; until: number }>();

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
    if (answer.decision === "always")
      deps.log.append({ type: "rule.set", app: `login:${selected.id}`, group: "read", botId, action: "allow" });
    return selected;
  }

  async function handOver(
    botId: string,
    host: string,
    reason: string | undefined,
    why: string | undefined,
    signal: AbortSignal,
  ) {
    const id = crypto.randomUUID();
    const step = `Take over and sign in to ${host}, then give the tab back.`;
    const answer = await deps.cards.ask(
      botId,
      {
        type: "blocked",
        signIn: true,
        reason: why ? `${why} ${step}` : step,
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
      "Sign in on the page open in your Chitti Chrome with a login saved in 1Password. First call it with only the site: it lists the page's fields and buttons with refs, or says there is nothing to fill. Then call it again with fields: the refs of the username, password or code field that are on the page now, and of the button that sends them. Chitti checks that the saved login belongs to that field's site, types the values, presses the button and returns what the page shows next. Name the fields again for each next step. You never see passwords or codes. When only he can finish (no saved login, a captcha, a code sent to his phone or email, a passkey, a rejected password), call it with askHim: he gets one Sign in needed card, takes over the tab and signs in himself. Never ask for a password or code in chat.",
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
      fields: z
        .object({
          username: z.string().max(40).optional(),
          password: z.string().max(40).optional(),
          code: z.string().max(40).optional().describe("The authenticator code field"),
          submit: z
            .string()
            .max(40)
            .optional()
            .describe("The button that sends the form. Leave it out only when the page sends the form by itself."),
        })
        .refine((fields) => fields.username || fields.password || fields.code, "Name at least one field.")
        .optional()
        .describe("Refs from the last sign_in result"),
      askHim: z
        .string()
        .trim()
        .min(1)
        .max(200)
        .optional()
        .describe(
          "Why only he can finish, in one plain sentence for his card, e.g. 'The site texted a code to your phone ending 4282.'",
        ),
    }),
    async run({ site, reason, tabId, fields, askHim }, { botId, signal }) {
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
      let loginHost = host;
      let stage: "browser" | "page" | "vault" | "fill" | "after" = "browser";
      const release = () => {
        action?.close();
        cdp?.close();
        permit.close();
      };
      try {
        action = await deps.leases.holdBrowser(botId, permit.signal);
        chrome = await deps.chromeFor(botId);
        const text = site.trim();
        const address =
          text.toLowerCase() === host ? null : new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
        const pages = (await chrome.pages()).filter((t) =>
          tabId ? t.id === tabId : exactHost(hostOf(t.url) ?? "", host),
        );
        target =
          pages.find((t) => t.url === address?.href) ??
          (pages.length > 1 ? await chrome.activePage(pages) : null) ??
          pages[0] ??
          (await chrome.open(address?.href ?? `https://${host}`, permit.check));
        if (deps.browserHealth) {
          const health = await deps.browserHealth(botId, chrome, permit, target.id);
          if (health.status !== "ready") return health.reason!;
        }
        const check = () => {
          permit.check();
          if (revoked(botId, loginHost, login)) throw new LoginRevoked();
        };
        stage = "page";
        cdp = await chrome.connect(target, permit.signal, check);
        await deps.passkeys.attach(cdp, host);
        if (askHim) {
          release();
          return await handOver(botId, host, reason, askHim, signal);
        }
        const tab = await signInPage(cdp, permit.signal);
        const page = await readWhenLoaded(tab);
        if (!hasFields(page))
          return `No sign-in fields on ${host}, so this tab looks signed in. Continue on it. If the page asks you to pick an account or press Sign in, do that first. If only he can finish, call sign_in with askHim.`;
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
        const seen = await locate();
        if (!seen) return await changed();
        loginHost = seen[names[0]!]!.host;
        check();
        stage = "vault";
        const matching = (await deps.vault.list(true)).filter(
          (item) => item.category === "LOGIN" && item.hosts.some((h) => matchesHost(h, loginHost)),
        );
        const exact = matching.filter((item) => item.hosts.some((h) => exactHost(h, loginHost)));
        const saved = exact.length ? exact : matching;
        const items = saved.filter((item) => loginRuleFor(deps.log.state(), botId, item.id) !== "never");
        if (saved.length && !items.length) return DECLINED;
        if (!items.length) {
          release();
          return await handOver(botId, host, reason, undefined, signal);
        }
        const allowed = items.filter((item) => loginRuleFor(deps.log.state(), botId, item.id) === "allow");
        const signInKey = `${botId}:${siteOf(loginHost)}`;
        const kept = picks.get(signInKey);
        if (kept && kept.until > Date.now() && items.some((item) => item.id === kept.login.id)) login = kept.login;
        else if (allowed.length === 1) login = allowed[0]!;
        else {
          action.close();
          const picked = await askPermission(botId, loginHost, items, target, reason, signal);
          if (picked === "takeover") return TAKEOVER;
          if (picked === "waiting") return UNANSWERED;
          if (!picked) return DECLINED;
          login = picked;
          picks.set(signInKey, { login, until: Date.now() + ONE_SIGN_IN_MS });
          action = await deps.leases.holdBrowser(botId, permit.signal);
        }
        check();
        const found = await locate();
        if (!found || names.some((name) => found[name]!.host !== loginHost)) return await changed();
        stage = "fill";
        const before = await tab.read();
        const result = await deps.vault.fill(loginHost, login, names, (values) => tab.fill(loginHost, values, found));
        if (result === "changed") return await changed();
        if (result === "no-code") {
          picks.delete(signInKey);
          release();
          return await handOver(botId, host, reason, "The saved login has no authenticator code.", signal);
        }
        used(botId, loginHost);
        const who = `the saved login${login.account ? ` for ${login.account}` : ""}`;
        if (result === "disabled")
          return `Chitti typed ${who}, but the button stayed off. The page may need something else first.\n${controlLines(await tab.read(), host)}`;
        stage = "after";
        const after = await readAfterSubmit(tab, before, permit.signal);
        permit.check();
        if (!hasFields(after)) {
          picks.delete(signInKey);
          return `Chitti filled ${who} and the sign-in form is gone. Look at the page: continue if you're signed in; if only he can finish, call sign_in with askHim.`;
        }
        return `Chitti filled ${who}. This is on the page now. Name the next fields. If it rejected the login or needs something only he can do, call sign_in with askHim instead of filling it again.\n${controlLines(after, host)}`;
      } catch (error) {
        if (error instanceof LoginRevoked) return DECLINED;
        if (error instanceof ScreenUnavailable) throw error;
        if (error instanceof Error && [CHANGED, EXPIRED].includes(error.message)) return error.message;
        if (!permit.signal.aborted)
          deps.report?.(
            `${new Date().toISOString()} sign_in bot=${botId} stage=${stage} outcome=${error instanceof VaultProblem ? error.reason : "failed"}`,
          );
        if (error instanceof VaultProblem && !permit.signal.aborted) {
          release();
          return await handOver(botId, host, reason, error.message, signal);
        }
        if (chrome && target && deps.browserHealth && !permit.signal.aborted) {
          const health = await deps.browserHealth(botId, chrome, permit, target.id);
          if (health.status !== "ready") return health.reason!;
        }
        return (
          "failed: " +
          {
            browser: "Could not reach the sign-in tab. Check the browser before continuing.",
            page: "Could not read this page. Check the host and wait for navigation to finish.",
            vault: "Could not list saved logins. Check vault access.",
            fill: "Could not confirm the sign-in step. Look at the page before trying again. It may already have gone through.",
            after: "Chitti filled the saved login but couldn't read the next page. Look at it before trying again.",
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

import { siteOff } from "@chitti/core/logins.logic";
import { browserResource, type Card, type CardAnswer, type SecretSubmission } from "@chitti/core/protocol";
import { loginRuleFor } from "@chitti/core/rules.logic";
import { z } from "zod";
import { type Cards, UNANSWERED } from "../cards/cards.ts";
import { leftHost } from "../cards/leaving.logic.ts";
import { closeCard } from "../cards/ledger.ts";
import type { EventLog } from "../events/eventLog.ts";
import { type Leases, ScreenUnavailable } from "../leases/leases.ts";
import type { ScreenTools } from "../screen/screenTools.ts";
import { defineTool } from "../tools/gateway.ts";
import type { Cdp } from "./cdp.ts";
import type { ChittiChrome, Target } from "./chittiChrome.ts";
import { exactHost, hostOf, signInHost, siteOf } from "./hosts.logic.ts";
import { type LoginFields, type LoginPage, readLoginPage } from "./loginPage.logic.ts";
import type { PasskeyStore } from "./passkeys.ts";
import { typeCredentials, type Vault } from "./vault.ts";

const ONCE_MS = 5 * 60_000;

export async function inspectLogin(cdp: Cdp, host: string, signal?: AbortSignal): Promise<LoginPage> {
  for (let attempt = 0; attempt < 30; attempt++) {
    signal?.throwIfAborted();
    try {
      const { result } = await cdp.send<{ result: { value?: { fields: LoginFields; text: string } } }>(
        "Runtime.evaluate",
        {
          expression: `(() => {
      if (document.readyState === 'loading' || location.hostname !== ${JSON.stringify(host)}) return null;
      const visible = (e) => e.getClientRects().length && !e.disabled && !e.readOnly;
      const inputs = [...document.querySelectorAll('input')].filter(visible);
      const named = (e) => /user|loginfmt|j_username/i.test(e.name + ' ' + e.id);
      return {
        fields: {
          password: inputs.some(e => e.type === 'password'),
          username: inputs.some(e => e.type === 'email' || named(e)),
          code: inputs.some(e => e.autocomplete === 'one-time-code' || /otp|verification.?code|passcode|sms.?code/i.test(e.name + ' ' + e.id)),
        },
        text: (document.body?.innerText ?? '').slice(0, 4000),
      };
    })()`,
          returnByValue: true,
        },
      );
      if (result.value) return readLoginPage(result.value.fields, result.value.text);
    } catch (error) {
      if (
        error instanceof ScreenUnavailable ||
        (error instanceof Error && /^Chrome (?:closed|timed out)/.test(error.message))
      )
        throw error;
    }
    await Bun.sleep(100);
  }
  throw new Error("The sign-in page moved. Open sign-in again.");
}

type Pending = {
  botId: string;
  host: string;
  target: Target;
  type: "login" | "code";
  signal: AbortSignal;
  busy: boolean;
  chrome: ChittiChrome;
  loginId: string | null;
};

type Once = { id: string; at: number; targetId: string; next: "password" | "code" };

export function loginTools(deps: {
  chromeFor: (botId: string) => Promise<ChittiChrome>;
  leases: Leases;
  browserHealth?: ScreenTools["browserHealth"];
  vault: Vault;
  passkeys: PasskeyStore;
  log: EventLog;
  cards: Cards;
  answer: (botId: string, itemId: string, answer: CardAnswer) => void;
}) {
  const pending = new Map<string, Pending>();
  const active = new Set<string>();
  const onces = new Map<string, Once>();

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

  async function privateCard(task: Omit<Pending, "busy">, sentTo?: string) {
    const id = crypto.randomUUID();
    pending.set(id, { ...task, busy: false });
    const site = siteOf(task.host);
    const card: Card =
      task.type === "login"
        ? { type: "login", host: task.host, site }
        : { type: "login-code", host: task.host, site, ...(sentTo ? { sentTo } : {}) };
    try {
      const answer = await deps.cards.ask(task.botId, card, task.signal, null, id);
      if (task.loginId && loginRuleFor(deps.log.state(), task.botId, task.loginId) === "never")
        return "Login permission declined.";
      if (answer?.type === "secret")
        return answer.result === "saved"
          ? "saved: he entered a new login, Chitti typed it and saved it to 1Password. Look at the page; call sign_in again for a second step."
          : "typed: he entered it privately and Chitti typed it. Look at the page; call sign_in again for a second step.";
      if (answer?.type === "handled") return "He handled it on the screen. Look at the page before you continue.";
      if (answer?.type === "dismissed")
        return "He closed the sign-in card. Stop and tell him in one line what you needed.";
      return UNANSWERED;
    } finally {
      pending.delete(id);
    }
  }

  async function permitted(botId: string, host: string, id: string, reason: string | undefined, signal: AbortSignal) {
    const rule = loginRuleFor(deps.log.state(), botId, id);
    if (rule !== "ask") return rule === "allow";
    const bots = Object.keys(deps.log.state().bots);
    const owner = bots.find((b) => b !== botId && loginRuleFor(deps.log.state(), b, id) === "allow") ?? null;
    const answer = await deps.cards.ask(
      botId,
      { type: "login-permission", host, site: siteOf(host), itemId: id, owner, ...(reason ? { reason } : {}) },
      signal,
    );
    if (!answer) return "waiting";
    if (answer.type !== "login-permission" || answer.decision === "no") return false;
    if (answer.decision === "always")
      deps.log.append({ type: "rule.set", app: `login:${id}`, group: "read", botId, action: "allow" });
    return true;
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
    const answer = await deps.cards.ask(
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
    );
    if (answer?.type === "handled") return "He approved it. Look at the page before you continue.";
    if (answer?.type === "dismissed")
      return "The page went back to sign-in or he closed the card. Look at the page again before you try once more.";
    return UNANSWERED;
  }

  const signIn = defineTool({
    name: "sign_in",
    description:
      "Sign in on the sign-in page open in your Chitti Chrome. Pass the page's exact host (e.g. 'account.cengage.com'). Chitti types the saved 1Password login for exactly that host if you're allowed to use it, or asks Kausthubh through a private card; you never see passwords or codes. Call it again on each next page: the password page of a two-step sign-in, an authenticator or SMS code page, a Duo push, Google prompt or Microsoft number match (that shows an 'Approve on your phone' card that clears itself). OAuth buttons, captchas and security keys: use need_you. Click through the other pages yourself; never ask for a password or code in chat.",
    input: z.object({
      site: z.string().max(2048).describe("The sign-in page's exact host or address, e.g. 'account.cengage.com'"),
      reason: z
        .string()
        .max(200)
        .optional()
        .describe(
          "One short sentence he sees on the card: why you need this login, or what the page says, e.g. 'I want to check a Cengage receipt.' or 'Duo sent a push to \"Android\".'",
        ),
      item: z.string().optional().describe("The 1Password item ID, only when several saved logins match this host"),
      step: z.enum(["login", "authenticator", "sms", "phone"]).optional(),
    }),
    async run({ site, reason, item, step }, { botId, signal }) {
      const host = signInHost(site);
      if (!host) return "failed: pass the sign-in page's full host, like account.cengage.com";
      if (siteOff(deps.log.state(), siteOf(host)))
        return `failed: he turned off sign-in for ${siteOf(host)} on the Passwords page. Don't sign in there another way; tell him in one line what you needed.`;
      const key = `${botId}:${host}`;
      if (active.has(key)) return "A sign-in for this site is already waiting. Use its card.";
      const permit = deps.leases.holdScreen(browserResource(botId), botId, signal);
      active.add(key);
      let cdp: Cdp | null = null;
      let chrome: ChittiChrome | undefined;
      let target: Target | undefined;
      try {
        chrome = await deps.chromeFor(botId);
        target =
          (await chrome.pages()).find((t) => exactHost(hostOf(t.url) ?? "", host)) ??
          (await chrome.open(URL.canParse(site) ? site : `https://${host}`, permit.check));
        if (deps.browserHealth) {
          const health = await deps.browserHealth(botId, chrome, permit, target.id);
          if (health.status !== "ready") return health.reason!;
        }
        cdp = await chrome.connect(target, permit.signal, permit.check);
        await deps.passkeys.attach(cdp, host);
        const page = await inspectLogin(cdp, host, permit.signal);
        const phase = step ?? (page.code ? (page.sms ? "sms" : "authenticator") : page.phone ? "phone" : "login");
        if (phase === "phone") return await approveOnPhone(chrome, target, host, page, reason, botId, signal);
        if (phase === "login" ? !page.login : !page.code) {
          const answer = await deps.cards.ask(
            botId,
            {
              type: "blocked",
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
        const matching = (await deps.vault.list()).filter(
          (i) => i.category === "LOGIN" && i.hosts.some((h) => exactHost(h, host)),
        );
        const items = item ? matching.filter((i) => i.id === item) : matching;
        if (item && !items.length) return "failed: that item is not saved for this exact host";
        const task = { botId, host, target, signal, chrome };
        if (!items.length)
          return await privateCard({ ...task, type: phase === "login" ? "login" : "code", loginId: null }, page.sentTo);
        if (items.length > 1)
          return `failed: several saved logins match ${host} (${items.map((i) => `${i.title}: ${i.id}`).join(", ")}); pass item with one ID`;
        const picked = items[0]!;
        const once = onces.get(key);
        const sameSignIn =
          once?.id === picked.id &&
          once.targetId === target.id &&
          Date.now() - once.at < ONCE_MS &&
          (phase === "login" ? once.next === "password" && page.password && !page.username : once.next === "code");
        if (loginRuleFor(deps.log.state(), botId, picked.id) === "never") return "Login permission declined.";
        const allowed = sameSignIn || (await permitted(botId, host, picked.id, reason, signal));
        if (allowed === "waiting") return UNANSWERED;
        if (!allowed) return "Login permission declined.";
        permit.check();
        if (phase === "sms") {
          onces.set(key, { id: picked.id, at: Date.now(), targetId: target.id, next: "code" });
          return await privateCard({ ...task, type: "code", loginId: picked.id }, page.sentTo);
        }
        if (phase === "authenticator") {
          if (!(await deps.vault.typeOtp(cdp, host, picked.id)))
            return await privateCard({ ...task, type: "code", loginId: picked.id }, page.sentTo);
          onces.delete(key);
        } else {
          await deps.vault.typeSaved(cdp, host, picked.id);
          onces.set(key, {
            id: picked.id,
            at: Date.now(),
            targetId: target.id,
            next: page.password ? "code" : "password",
          });
        }
        used(botId, host);
        return "typed: Chitti typed the saved login and submitted. Look at the page; call sign_in again for a password page or second step.";
      } catch (error) {
        if (error instanceof ScreenUnavailable) throw error;
        if (chrome && target && deps.browserHealth && !permit.signal.aborted) {
          const health = await deps.browserHealth(botId, chrome, permit, target.id);
          if (health.status !== "ready") return health.reason!;
        }
        return "failed: sign-in could not finish. Look at the page, or use need_you for Take over; no credential was returned.";
      } finally {
        cdp?.close();
        active.delete(key);
        permit.close();
      }
    },
  });

  return {
    tools: [signIn],
    async submit(input: SecretSubmission): Promise<{ ok: boolean; error?: string }> {
      const task = pending.get(input.itemId);
      const item = deps.log.state().bots[input.botId]?.items.find((i) => i.id === input.itemId);
      if (
        !task ||
        task.botId !== input.botId ||
        task.signal.aborted ||
        task.type !== input.type ||
        item?.kind !== "card" ||
        item.answer
      )
        return { ok: false, error: "This sign-in card expired. Ask the bot to sign in again." };
      if (task.busy) return { ok: false, error: "This form is already being submitted." };
      if (task.loginId && loginRuleFor(deps.log.state(), task.botId, task.loginId) === "never") {
        closeCard(deps.log, input.itemId, {
          status: "withdrawn",
          why: "permission-revoked",
          by: "chitti",
          via: "chitti",
        });
        return { ok: false, error: "This bot is no longer allowed to use this login." };
      }
      let permit: ReturnType<Leases["holdScreen"]> | undefined;
      task.busy = true;
      let cdp: Cdp | null = null;
      try {
        permit = deps.leases.holdScreen(browserResource(task.botId), task.botId, task.signal);
        const target = (await task.chrome.pages()).find(
          (t) => t.id === task.target.id && exactHost(hostOf(t.url) ?? "", task.host),
        );
        if (!target) throw new Error("page moved");
        cdp = await task.chrome.connect(target, permit.signal, permit.check);
        const page = await inspectLogin(cdp, task.host, permit.signal);
        permit.check();
        await typeCredentials(
          cdp,
          task.host,
          input.type === "code" ? { code: input.code } : { username: input.username, password: input.password },
        );
        let result: "saved" | "typed" = "typed";
        if (input.type === "login" && input.save) {
          const saved = await deps.vault.save(task.host, input);
          if (saved.created) {
            result = "saved";
            deps.log.append({
              type: "rule.set",
              app: `login:${saved.id}`,
              group: "read",
              botId: task.botId,
              action: "allow",
            });
            onces.set(`${task.botId}:${task.host}`, {
              id: saved.id,
              at: Date.now(),
              targetId: target.id,
              next: page.password ? "code" : "password",
            });
          }
        }
        used(task.botId, task.host);
        deps.answer(task.botId, input.itemId, { type: "secret", result });
        return { ok: true };
      } catch (error) {
        if (error instanceof ScreenUnavailable) return { ok: false, error: error.message };
        return {
          ok: false,
          error: "Couldn't type or save this login. Check the page, then try again. Your form was cleared.",
        };
      } finally {
        task.busy = false;
        cdp?.close();
        permit?.close();
      }
    },
  };
}

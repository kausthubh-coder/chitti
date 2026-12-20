import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { alertFor } from "@chitti/core/notify.logic";
import { CardAnswer, type ChatItemOf, SecretSubmission } from "@chitti/core/protocol";
import { loginRuleFor } from "@chitti/core/rules.logic";
import { createCards, UNANSWERED } from "../cards/cards.ts";
import { decide } from "../commands/commands.logic.ts";
import { openEventLog } from "../events/eventLog.ts";
import { createLeases } from "../leases/leases.ts";
import type { ChittiChrome } from "./chittiChrome.ts";
import { type FakeLogin, fakeOp, totpNow } from "./fakeOp.ts";
import type { LoginFields } from "./loginPage.logic.ts";
import { loginTools } from "./loginTools.ts";
import type { PasskeyStore } from "./passkeys.ts";
import { onePassword } from "./vault.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const clean of cleanups.splice(0)) clean();
});

type Page = { fields: LoginFields; text: string };
const PASSWORD_PAGE: Page = { fields: { password: true, username: true, code: false }, text: "Sign in to Cengage" };
const SMS_PAGE: Page = {
  fields: { password: false, username: false, code: true },
  text: "We texted a code to •••-4282.",
};
const TOTP_PAGE: Page = {
  fields: { password: false, username: false, code: true },
  text: "Enter the code from your authenticator app",
};
const SAVED: FakeLogin = {
  id: "vault-id",
  title: "Cengage",
  url: "https://account.cengage.com/login",
  username: "student",
  password: "saved-secret-value",
  totp: "JBSWY3DPEHPK3PXP",
};

function setup(logins: FakeLogin[] = [], perBot = false) {
  const dir = mkdtempSync(join(tmpdir(), "chitti-signin-test-"));
  const log = openEventLog(join(dir, "events.sqlite"));
  const abort = new AbortController();
  cleanups.push(() => {
    abort.abort();
    log.close();
    rmSync(dir, { recursive: true, force: true });
  });
  for (const id of ["school", "inbox"])
    log.commit(crypto.randomUUID(), (s) =>
      decide(s, { type: "bot.create", id, about: "", apps: [] }, 1, () => crypto.randomUUID()),
    );
  const cards = createCards(log, () => crypto.randomUUID(), 1000);
  const answer = (botId: string, itemId: string, value: CardAnswer) => {
    const result = log.commit(crypto.randomUUID(), (s) =>
      decide(s, { type: "card.answer", botId, itemId, answer: value }, 2, () => crypto.randomUUID()),
    );
    return result;
  };
  const target = {
    id: "tab",
    type: "page",
    url: "https://account.cengage.com/login",
    title: "Sign in",
    webSocketDebuggerUrl: "",
  };
  let page = PASSWORD_PAGE;
  const typed: Record<string, string>[] = [];
  const cdp = {
    close() {},
    async send(method: string, params: { returnByValue?: boolean; arguments?: { value: unknown }[] }) {
      if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "main", loaderId: "document" } } };
      if (method === "Page.createIsolatedWorld") return { executionContextId: 1 };
      if (method === "Runtime.evaluate")
        return params.returnByValue ? { result: { value: page } } : { result: { objectId: "field" } };
      if (method === "Runtime.callFunctionOn") {
        typed.push(params.arguments![1]!.value as Record<string, string>);
        return { result: { value: true } };
      }
      return {};
    },
  };
  const chrome = {
    pages: async () => [target],
    connect: async (_target: unknown, _signal: AbortSignal, check: () => void) => ({
      ...cdp,
      send(...args: Parameters<typeof cdp.send>) {
        check();
        return cdp.send(...args);
      },
    }),
  } as unknown as ChittiChrome;
  const elsewhere = {
    pages: async () => [],
    open: async () => {
      throw new Error("wrong browser");
    },
  } as unknown as ChittiChrome;
  const op = fakeOp(logins);
  let onGet: (() => void) | undefined;
  let onList: (() => void) | undefined;
  const leases = createLeases(log);
  const service = loginTools({
    leases,
    chromeFor: async (botId: string) => (!perBot || botId === "inbox" ? chrome : elsewhere),
    vault: onePassword("agent", async (...args) => {
      const result = await op.command(...args);
      if (args[1][1] === "get") onGet?.();
      if (args[1][1] === "list") onList?.();
      return result;
    }),
    passkeys: { attach: async () => {}, sites: async () => [] } as unknown as PasskeyStore,
    log,
    cards,
    answer,
  });
  const run = (
    botId = "school",
    input: { site?: string; tabId?: string; item?: string; reason?: string; step?: string } = {},
  ) => service.tools[0]!.run({ site: "account.cengage.com", ...input }, { botId, signal: abort.signal });
  const card = (botId = "school") =>
    log.state().bots[botId]!.items.findLast((i): i is ChatItemOf<"card"> => i.kind === "card" && !i.answer);
  const waitCard = async (botId = "school") => {
    for (let n = 0; n < 50 && !card(botId); n++) await Bun.sleep(2);
    return card(botId)!;
  };
  const allow = (botId: string, action: "allow" | "never") =>
    log.append({ type: "rule.set", botId, app: `login:${SAVED.id}`, group: "read", action });
  const reveals = () => op.calls.filter((c) => c.includes("--reveal")).length;
  return {
    log,
    service,
    leases,
    run,
    card,
    waitCard,
    answer,
    allow,
    typed,
    op,
    reveals,
    target,
    abort,
    duringGet(callback: () => void) {
      onGet = callback;
    },
    duringList(callback: () => void) {
      onList = callback;
    },
    setPage: (p: Page) => {
      page = p;
    },
  };
}

const entry = (botId: string, itemId: string, save = true) => ({
  type: "login" as const,
  botId,
  itemId,
  username: "student",
  password: "typed-secret-value",
  authenticator: "",
  save,
});

test("a new login opens a private card, types and saves it, and only the word saved reaches the log and the bot", async () => {
  const f = setup();
  const waiting = f.run();
  const card = await f.waitCard();
  expect(card.card).toMatchObject({ type: "login", host: "account.cengage.com", site: "cengage.com" });
  expect(alertFor(f.log.state(), "school")).toMatchObject({
    title: "Sign in using the private form in chat.",
    body: "Only you can enter your login.",
  });
  expect(await f.service.submit(entry("school", card.id))).toEqual({ ok: true });
  const said = await waiting;
  expect(said).toStartWith("saved:");
  expect(f.typed).toEqual([{ username: "student", password: "typed-secret-value" }]);
  expect(f.op.logins).toMatchObject([
    { title: "account.cengage.com", url: "https://account.cengage.com", password: "typed-secret-value" },
  ]);
  const savedId = f.op.logins[0]!.id;
  expect(f.log.state().bots.school!.items.find((i) => i.id === card.id)).toMatchObject({
    answer: { type: "secret", result: "saved" },
  });
  expect(f.log.state().bots.school!.items.filter((i) => i.kind === "steps")).toEqual([]);
  expect(loginRuleFor(f.log.state(), "school", savedId)).toBe("ask");
  expect(loginRuleFor(f.log.state(), "inbox", savedId)).toBe("ask");
  expect(JSON.stringify(f.log.since(0))).not.toContain("typed-secret-value");
  expect(said).not.toContain("typed-secret-value");
});

test("saving the login never approves a later full sign-in for the same bot", async () => {
  const f = setup();
  const pending = f.run();
  const card = await f.waitCard();
  expect(await f.service.submit(entry("school", card.id))).toEqual({ ok: true });
  expect(await pending).toStartWith("saved:");
  const next = f.run();
  const decision = await f.waitCard();
  expect(decision.card.type).toBe("login-permission");
  expect(f.reveals()).toBe(0);
  f.answer("school", decision.id, { type: "login-permission", decision: "no" });
  expect(await next).toBe("Login permission declined.");
  expect(f.typed).toHaveLength(1);
});
test("saving grants the current code step only on the original tab", async () => {
  const f = setup();
  const pending = f.run();
  const card = await f.waitCard();
  expect(await f.service.submit(entry("school", card.id))).toEqual({ ok: true });
  await pending;
  f.setPage(SMS_PAGE);
  const sms = f.run();
  const code = await f.waitCard();
  expect(code.card.type).toBe("login-code");
  expect(await f.service.submit({ type: "code", botId: "school", itemId: code.id, code: "654321" })).toEqual({
    ok: true,
  });
  await sms;
  f.target.id = "other-tab";
  const next = f.run();
  const review = await f.waitCard();
  expect(review.card.type).toBe("login-permission");
  f.answer("school", review.id, { type: "login-permission", decision: "no" });
  expect(await next).toBe("Login permission declined.");
});
test("a one-time login types the credentials without writing to 1Password", async () => {
  const f = setup();
  const waiting = f.run();
  const card = await f.waitCard();
  expect(await f.service.submit(entry("school", card.id, false))).toEqual({ ok: true });
  expect(await waiting).toStartWith("typed:");
  expect(f.op.calls.filter((c) => c[1] === "create")).toHaveLength(0);
  expect(f.op.logins).toHaveLength(0);
});

test("another bot gets an allow card naming who saved it; Once types once, then asks again; No and Never refuse", async () => {
  const f = setup([{ ...SAVED }]);
  f.allow("school", "allow");
  const waiting = f.run("inbox", { reason: "Check a Cengage receipt" });
  const card = await f.waitCard("inbox");
  expect(card.card).toMatchObject({
    type: "login-permission",
    host: "account.cengage.com",
    site: "cengage.com",
    itemId: SAVED.id,
    owner: "school",
    reason: "Check a Cengage receipt",
  });
  expect(f.reveals()).toBe(0);
  f.answer("inbox", card.id, { type: "login-permission", decision: "once" });
  expect(await waiting).toStartWith("typed:");
  expect(f.typed).toEqual([{ username: "student", password: "saved-secret-value" }]);
  expect(loginRuleFor(f.log.state(), "inbox", SAVED.id)).toBe("ask");

  const again = f.run("inbox");
  const next = await f.waitCard("inbox");
  expect(next.card.type).toBe("login-permission");
  f.answer("inbox", next.id, { type: "login-permission", decision: "no" });
  expect(await again).toBe("Login permission declined.");

  f.allow("inbox", "never");
  expect(await f.run("inbox")).toBe("Login permission declined.");
  expect(f.card("inbox")).toBeUndefined();
  expect(f.reveals()).toBe(1);
});

test("Always is remembered for that bot, and its SMS code goes through the private form only", async () => {
  const f = setup([{ ...SAVED }]);
  const waiting = f.run();
  const card = await f.waitCard();
  f.answer("school", card.id, { type: "login-permission", decision: "always" });
  expect(await waiting).toStartWith("typed:");
  expect(loginRuleFor(f.log.state(), "school", SAVED.id)).toBe("allow");

  f.setPage(SMS_PAGE);
  const sms = f.run();
  const codeCard = await f.waitCard();
  expect(codeCard.card).toMatchObject({
    type: "login-code",
    host: "account.cengage.com",
    site: "cengage.com",
    sentTo: "•••-4282",
  });
  expect(await f.service.submit({ type: "code", botId: "school", itemId: codeCard.id, code: "654321" })).toEqual({
    ok: true,
  });
  expect(await sms).toStartWith("typed:");
  expect(f.typed.at(-1)).toEqual({ code: "654321" });
  expect(JSON.stringify(f.log.since(0))).not.toContain("654321");
  expect(await f.service.submit({ type: "code", botId: "school", itemId: codeCard.id, code: "654321" })).toEqual({
    ok: true,
  });
  expect(f.typed).toEqual([{ username: "student", password: "saved-secret-value" }, { code: "654321" }]);
});

test("an authenticator step types the saved item's current code without a card", async () => {
  const f = setup([{ ...SAVED }]);
  f.allow("school", "allow");
  f.setPage(TOTP_PAGE);
  expect(await f.run()).toStartWith("typed:");
  expect(f.typed).toEqual([{ code: totpNow(SAVED.totp!) }]);
  expect(f.reveals()).toBe(0);
  expect(f.card()).toBeUndefined();
});

test("an authenticator step with no saved TOTP asks for the code privately", async () => {
  const { totp: _, ...noTotp } = SAVED;
  const f = setup([noTotp]);
  f.allow("school", "allow");
  f.setPage(TOTP_PAGE);
  const waiting = f.run();
  const card = await f.waitCard();
  expect(card.card.type).toBe("login-code");
  f.answer("school", card.id, { type: "dismissed" });
  expect(await waiting).toStartWith("He closed the sign-in card.");
});

test("a private form cannot be submitted for another bot or after the tab left the host", async () => {
  const f = setup();
  const waiting = f.run();
  const card = await f.waitCard();
  expect(await f.service.submit(entry("inbox", card.id))).toMatchObject({ ok: false });
  f.target.url = "https://account.cengage.com/different-form";
  expect(await f.service.submit(entry("school", card.id))).toEqual({
    ok: false,
    error: "The details changed after approval.",
  });
  f.target.url = "https://evil.com/";
  expect(await f.service.submit(entry("school", card.id))).toMatchObject({ ok: false });
  expect(f.typed).toHaveLength(0);
  f.answer("school", card.id, { type: "dismissed" });
  await waiting;
});

test("a card answer cannot carry a secret, and a sign-in card refuses unrelated answers", async () => {
  expect(CardAnswer.safeParse({ type: "secret", result: "saved", password: "x" }).success).toBe(false);
  expect(SecretSubmission.safeParse({ type: "code", botId: "school", itemId: "x", code: "<script>" }).success).toBe(
    false,
  );
  const f = setup();
  const waiting = f.run();
  const card = await f.waitCard();
  expect(f.answer("school", card.id, { type: "approve" }).ok).toBe(false);
  f.answer("school", card.id, { type: "dismissed" });
  await waiting;
});

test("the private form types into the requesting bot's own browser", async () => {
  const f = setup([], true);
  const waiting = f.run("inbox");
  const card = await f.waitCard("inbox");
  expect(await f.service.submit(entry("inbox", card.id, false))).toEqual({ ok: true });
  expect(await waiting).toStartWith("typed:");
  expect(f.typed).toHaveLength(1);
});

test("Never refuses an SMS step before any card is posted", async () => {
  const f = setup([{ ...SAVED }]);
  f.allow("inbox", "never");
  f.setPage(SMS_PAGE);
  expect(await f.run("inbox")).toBe("Login permission declined.");
  expect(f.card("inbox")).toBeUndefined();
});

test("PermissionRevokedCloses (review): revoking a login while its SMS form waits withdraws it", async () => {
  const f = setup([{ ...SAVED }]);
  f.allow("inbox", "allow");
  f.setPage(SMS_PAGE);
  const waiting = f.run("inbox");
  const card = await f.waitCard("inbox");
  f.allow("inbox", "never");
  expect(await f.service.submit({ type: "code", botId: "inbox", itemId: card.id, code: "654321" })).toEqual({
    ok: false,
    error: "This bot is no longer allowed to use this login.",
  });
  expect(await waiting).toBe("Login permission declined.");
  expect(f.typed).toHaveLength(0);
  expect(f.log.state().cards[card.id]?.close).toMatchObject({
    status: "withdrawn",
    why: "permission-revoked",
    by: "chitti",
    via: "chitti",
  });
});

test("a login saved for a sibling host is not used, and an unrelated item ID is refused", async () => {
  const f = setup([{ ...SAVED, url: "https://cengage.com" }]);
  const waiting = f.run();
  const card = await f.waitCard();
  expect(card.card.type).toBe("login");
  f.answer("school", card.id, { type: "dismissed" });
  await waiting;
  expect(await f.run("inbox", { item: "unrelated" })).toBe("failed: that item is not saved for this exact host");
  expect(f.reveals()).toBe(0);
});

test("a site that isn't a real host is refused before Chrome is touched", async () => {
  const f = setup();
  expect(await f.run("school", { site: "co.uk" })).toBe(
    "failed: pass the sign-in page's full host, like account.cengage.com",
  );
});

test("an Allow card nobody answers closes and tells the bot it wasn't answered, not declined", async () => {
  const f = setup([{ ...SAVED }]);
  expect(await f.run("inbox")).toBe(UNANSWERED);
  const allow = f.log.state().bots.inbox!.items.find((i) => i.kind === "card");
  expect(allow).toMatchObject({ card: { type: "login-permission" }, answer: { type: "dismissed" } });
  expect(f.reveals()).toBe(0);
});

test("a site he turned off refuses sign-in for every bot before the vault, a card or Chrome is used", async () => {
  const f = setup([{ ...SAVED }]);
  f.allow("school", "allow");
  f.log.append({ type: "rule.set", app: "site:cengage.com", group: "read", action: "never" });
  expect(await f.run("school")).toBe(
    "failed: he turned off sign-in for cengage.com on the Passwords page. Don't sign in there another way; tell him in one line what you needed.",
  );
  expect(f.op.calls).toEqual([]);
  expect(f.card()).toBeUndefined();
  f.log.append({ type: "rule.set", app: "site:cengage.com", group: "read", action: "allow" });
  expect(await f.run("school")).not.toStartWith("failed: he turned off");
});

test("sign_in refuses to type while Kausthubh has the browser", async () => {
  const { log, allow, run, typed } = setup([SAVED]);
  allow("school", "allow");
  expect(
    log.commit(crypto.randomUUID(), (state) =>
      decide(state, { type: "screen.take", botId: "school", screen: "tab", itemId: null }, 2, () =>
        crypto.randomUUID(),
      ),
    ).ok,
  ).toBe(true);
  await expect(run()).rejects.toThrow("Kausthubh has the screen");
  expect(typed).toEqual([]);
});

test("Never overrides an older Allow card even when answered Always", async () => {
  const f = setup([{ ...SAVED }]);
  const waiting = f.run("inbox");
  const card = await f.waitCard("inbox");
  f.allow("inbox", "never");
  f.answer("inbox", card.id, { type: "login-permission", decision: "always" });
  const result = await waiting;
  expect(f.reveals()).toBe(0);
  expect(f.typed).toHaveLength(0);
  expect(loginRuleFor(f.log.state(), "inbox", SAVED.id)).toBe("never");
  expect(result).toBe("Login permission declined.");
});

test("changing Allow to Ask requires permission before the next sign-in step", async () => {
  const f = setup([{ ...SAVED }]);
  f.allow("school", "allow");
  expect(await f.run()).toStartWith("typed:");
  f.log.append({ type: "rule.set", botId: "school", app: `login:${SAVED.id}`, group: "read", action: "ask" });
  f.setPage(TOTP_PAGE);
  const waiting = f.run();
  const card = await f.waitCard();
  expect(f.typed).toHaveLength(1);
  expect(card.card.type).toBe("login-permission");
  f.answer("school", card.id, { type: "login-permission", decision: "no" });
  expect(await waiting).toBe("Login permission declined.");
});

test.each([PASSWORD_PAGE, TOTP_PAGE])(
  "Never during a vault read stops the form from being filled on $text",
  async (page) => {
    const f = setup([{ ...SAVED }]);
    f.allow("school", "allow");
    f.setPage(page);
    f.duringGet(() => f.allow("school", "never"));
    const result = await f.run();
    expect(f.typed).toHaveLength(0);
    expect(result).toBe("Login permission declined.");
    expect(f.log.state().activity).toEqual([]);
  },
);

test("changing another bot's permission preserves Once on this tab", async () => {
  const f = setup([{ ...SAVED }]);
  const waiting = f.run();
  const card = await f.waitCard();
  f.answer("school", card.id, { type: "login-permission", decision: "once" });
  expect(await waiting).toStartWith("typed:");
  f.allow("inbox", "never");
  f.setPage(TOTP_PAGE);
  expect(await f.run()).toStartWith("typed:");
  expect(f.typed).toHaveLength(2);
});

test("the sign-in goal stays with the private form, code or manual step that asked for it", async () => {
  for (const [type, page] of [
    ["login", PASSWORD_PAGE],
    ["login-code", SMS_PAGE],
    ["blocked", { fields: { password: false, username: false, code: false }, text: "Continue in a frame" }],
  ] as const) {
    const f = setup();
    f.setPage(page);
    const reason = "Get the Atlas guide for Mira.";
    const waiting = f.run("school", { reason });
    const card = await f.waitCard();
    expect(card.card.type).toBe(type);
    expect(JSON.stringify(card.card)).toContain(reason);
    expect(JSON.stringify(alertFor(f.log.state(), "school"))).not.toContain("Mira");
    f.abort.abort();
    await waiting;
  }
});

test("a missing saved password gives a specific safe next step", async () => {
  const f = setup([{ ...SAVED, password: "" }]);
  f.allow("school", "allow");
  const result = await f.run();
  expect(result).toContain("no password");
  expect(result).not.toContain(SAVED.username);
  expect(f.typed).toHaveLength(0);
});

test("saved login reports the next challenge without claiming success", async () => {
  const f = setup([{ ...SAVED }]);
  f.allow("school", "allow");
  f.duringGet(() => f.setPage(SMS_PAGE));
  const result = await f.run();
  expect(result).toStartWith("typed:");
  expect(result).toContain("SMS");
  expect(result).not.toContain("4282");
  expect(f.typed).toHaveLength(1);
});

test("a private login reports the next challenge without returning the recipient or the login", async () => {
  const f = setup();
  const waiting = f.run();
  const card = await f.waitCard();
  expect(await f.service.submit(entry("school", card.id, false))).toEqual({ ok: true });
  f.setPage(SMS_PAGE);
  const result = await waiting;
  expect(result).toStartWith("typed:");
  expect(result).toContain("SMS");
  expect(result).not.toContain("4282");
  expect(result).not.toContain("student");
  expect(f.typed).toHaveLength(1);
});

test("a private code card cannot copy arbitrary page text into the event log", async () => {
  const f = setup();
  f.setPage({ ...SMS_PAGE, text: "We texted a code to •••-4282 and private site text." });
  const waiting = f.run();
  const card = await f.waitCard();
  f.answer("school", card.id, { type: "dismissed" });
  await waiting;
  expect(card.card.type).toBe("login-code");
  expect(JSON.stringify(f.log.since(0))).not.toContain("private site text");
});

test("a declined login cannot be requested again by changing the reason, page or step", async () => {
  const f = setup([{ ...SAVED }]);
  const first = f.run();
  const card = await f.waitCard();
  f.answer("school", card.id, { type: "login-permission", decision: "no" });
  expect(await first).toBe("Login permission declined.");
  f.target.url = "https://account.cengage.com/otp";
  f.setPage(SMS_PAGE);
  f.log.append({
    type: "item.added",
    item: { kind: "user", id: "pick", botId: "school", at: 3, privateToChat: true, text: "Option B" },
  });
  expect(await f.run("school", { reason: "Another request", item: SAVED.id })).toBe("Login permission declined.");
  expect(Object.keys(f.log.state().cards)).toEqual([card.id]);
  expect(f.reveals()).toBe(0);
});

test.each([
  PASSWORD_PAGE,
  SMS_PAGE,
  { fields: { username: false, password: false, code: false }, text: "Check for a Duo Push" },
])("closing the private request on $text stops retries until a new user message", async (page) => {
  const f = setup();
  f.setPage(page);
  const first = f.run();
  const card = await f.waitCard();
  f.answer("school", card.id, { type: "dismissed" });
  expect(await first).toStartWith("He closed the sign-in card.");
  f.setPage(PASSWORD_PAGE);
  f.log.append({ type: "item.added", item: { kind: "user", id: "other", botId: "inbox", at: 3, text: "Try again" } });
  expect(await f.run("school", { site: "https://ACCOUNT.cengage.com/login" })).toBe("Login permission declined.");
  expect(Object.keys(f.log.state().cards)).toEqual([card.id]);
  f.log.append({ type: "item.added", item: { kind: "user", id: "retry", botId: "school", at: 4, text: "Try again" } });
  const retry = f.run();
  const fresh = await f.waitCard();
  expect(fresh.id).not.toBe(card.id);
  f.answer("school", fresh.id, { type: "dismissed" });
  await retry;
  expect(f.typed).toHaveLength(0);
});

test("an unanswered sign-in request is not a refusal and does not prompt again immediately", async () => {
  const f = setup();
  expect(await f.run()).toBe(UNANSWERED);
  expect(await f.run()).toContain("didn't show another");
  expect(Object.keys(f.log.state().cards)).toHaveLength(1);
});

test("revoking access withdraws a waiting code without requiring a secret submission", async () => {
  const f = setup([{ ...SAVED }]);
  f.allow("school", "allow");
  f.setPage(SMS_PAGE);
  const waiting = f.run();
  const card = await f.waitCard();
  f.allow("school", "never");
  const closed = f.log.state().cards[card.id]?.close;
  expect(await waiting).toBe("Login permission declined.");
  expect(closed?.why).toBe("permission-revoked");
  expect(f.typed).toHaveLength(0);
});

test("turning a site off and back on cannot revive a pending permission or login form", async () => {
  for (const logins of [[], [SAVED]]) {
    const f = setup(logins);
    const waiting = f.run();
    const card = await f.waitCard();
    for (const action of ["never", "allow"] as const)
      f.log.append({ type: "rule.set", app: "site:cengage.com", group: "read", action });
    const result = logins.length
      ? f.answer("school", card.id, { type: "login-permission", decision: "always" })
      : await f.service.submit(entry("school", card.id));
    expect(await waiting).toBe("Login permission declined.");
    expect(result.ok).toBe(false);
    expect(f.typed).toHaveLength(0);
    expect(f.op.calls.some((c) => c[1] === "create")).toBe(false);
  }
});

test("revocation during the duplicate check stops the vault write and the new Allow rule", async () => {
  const f = setup();
  const waiting = f.run();
  const card = await f.waitCard();
  f.duringList(() => f.log.append({ type: "rule.set", app: "site:cengage.com", group: "read", action: "never" }));
  expect(await f.service.submit(entry("school", card.id))).toEqual({
    ok: false,
    error: "This bot is no longer allowed to use this login.",
  });
  expect(await waiting).toBe("Login permission declined.");
  expect(f.typed).toHaveLength(1);
  expect(f.op.calls.some((c) => c[1] === "create")).toBe(false);
  expect(f.log.state().rules).toEqual({ "site:cengage.com:read": "never" });
});

const SECOND = {
  ...SAVED,
  id: "private-id",
  title: "Personal account",
  username: "personal@example.org",
  password: "second-fixture",
};

test("only the private picker sees matching account names and Once follows that login to its code step", async () => {
  const f = setup([SAVED, SECOND]);
  const waiting = f.run();
  const card = await f.waitCard();
  expect(card?.card.type).toBe("login-permission");
  const choices = f.service.choices(card.id)!;
  expect(choices.map(({ title, account }) => [title, account])).toEqual([
    [SAVED.title, SAVED.username],
    [SECOND.title, SECOND.username],
  ]);
  expect(f.reveals()).toBe(0);
  expect(f.answer("school", card.id, { type: "login-permission", decision: "once" }).ok).toBe(false);
  expect(
    f.answer("school", card.id, { type: "login-permission", decision: "once", choice: crypto.randomUUID() }).ok,
  ).toBe(false);
  const answer = { type: "login-permission", decision: "once", choice: choices[1]!.ref } as const;
  for (const via of ["notification", "call"] as const) {
    const attempt = f.log.commit(crypto.randomUUID(), (state) =>
      decide(state, { type: "card.answer", botId: "school", itemId: card.id, answer, via }, Date.now(), () =>
        crypto.randomUUID(),
      ),
    );
    expect(attempt.ok).toBe(false);
  }
  expect(f.answer("school", card.id, answer).ok).toBe(true);
  expect(f.answer("school", card.id, answer).ok).toBe(false);
  const result = await waiting;
  expect(result).toStartWith("typed:");
  expect(f.service.choices(card.id)).toBeNull();
  expect(f.typed).toEqual([{ username: SECOND.username, password: SECOND.password }]);
  expect(loginRuleFor(f.log.state(), "school", SECOND.id)).toBe("ask");
  f.setPage(TOTP_PAGE);
  expect(await f.run()).toStartWith("typed:");
  expect(f.op.calls.filter((c) => c.includes("--otp")).map((c) => c[2])).toEqual([SECOND.id]);
  const recorded = JSON.stringify([result, f.log.since(0)]);
  for (const value of [SECOND.title, SECOND.username, SECOND.id, SECOND.password])
    expect(recorded).not.toContain(value);
  const again = f.run();
  const next = await f.waitCard();
  expect(f.answer("school", next.id, answer).ok).toBe(false);
  f.answer("school", next.id, { type: "login-permission", decision: "no" });
  expect(await again).toBe("Login permission declined.");
});

test("a bot cannot pick an account by ID, see a Never login or use a revoked choice", async () => {
  const f = setup([SAVED, SECOND, { ...SECOND, id: "third", title: "Third" }]);
  f.allow("school", "never");
  const waiting = f.run("school", { item: SECOND.id });
  const card = await f.waitCard();
  const choices = f.service.choices(card.id)!;
  expect(choices.map((c) => c.title)).toEqual([SECOND.title, "Third"]);
  f.log.append({ type: "rule.set", botId: "school", app: `login:${SECOND.id}`, group: "read", action: "never" });
  expect(f.service.choices(card.id)?.map((c) => c.title)).toEqual(["Third"]);
  f.answer("school", card.id, { type: "login-permission", decision: "once", choice: choices[0]!.ref });
  expect(await waiting).toBe("Login permission declined.");
  expect(f.reveals()).toBe(0);
});

test.each([PASSWORD_PAGE, TOTP_PAGE])(
  "a selected account cannot change while the browser is busy on $text",
  async (page) => {
    const f = setup([SAVED, { ...SECOND }]);
    f.setPage(page);
    const waiting = f.run();
    const card = await f.waitCard();
    const choice = f.service.choices(card.id)![1]!.ref;
    const busy = await f.leases.holdBrowser("school", f.abort.signal);
    const queued = Promise.withResolvers<void>();
    const hold = f.leases.holdBrowser.bind(f.leases);
    f.leases.holdBrowser = (botId, signal) => {
      const result = hold(botId, signal);
      queued.resolve();
      return result;
    };
    try {
      expect(f.answer("school", card.id, { type: "login-permission", decision: "once", choice }).ok).toBe(true);
      await queued.promise;
      f.op.logins[1]!.username = "replacement";
    } finally {
      busy.close();
    }
    expect(await waiting).toBe("The details changed after approval.");
    expect(f.typed).toEqual([]);
    expect(f.reveals()).toBe(0);
    expect(f.log.state().activity).toEqual([]);
  },
);

test.each([PASSWORD_PAGE, TOTP_PAGE])(
  "an account edit during the vault read cancels the fill on $text",
  async (page) => {
    const f = setup([SAVED, { ...SECOND }]);
    f.setPage(page);
    const waiting = f.run();
    const card = await f.waitCard();
    const choice = f.service.choices(card.id)![1]!.ref;
    f.duringGet(() => {
      f.op.logins[1]!.username = "replacement";
    });
    expect(f.answer("school", card.id, { type: "login-permission", decision: "once", choice }).ok).toBe(true);
    expect(await waiting).toBe("The details changed after approval.");
    expect(f.typed).toEqual([]);
    expect(f.log.state().activity).toEqual([]);
  },
);

test("a vault account change during approval cancels the selected sign-in", async () => {
  const f = setup([SAVED, { ...SECOND }]);
  const waiting = f.run();
  const card = await f.waitCard();
  const choice = f.service.choices(card.id)![1]!.ref;
  f.op.logins[1]!.username = "replacement";
  f.answer("school", card.id, { type: "login-permission", decision: "once", choice });
  expect(await waiting).toBe("The details changed after approval.");
  expect(f.typed).toEqual([]);
});

test("closing a private code card consumes the selected login", async () => {
  const f = setup([SAVED, SECOND]);
  f.setPage(SMS_PAGE);
  const waiting = f.run();
  const picker = await f.waitCard();
  const choice = f.service.choices(picker.id)![0]!.ref;
  expect(alertFor(f.log.state(), "school")?.actions).toEqual([
    { type: "open", label: "Choose login", path: "/b/school" },
    { type: "answer", label: "Not now", answer: { type: "dismissed" } },
  ]);
  expect(f.answer("school", picker.id, { type: "login-permission", decision: "always", choice }).ok).toBe(false);
  f.answer("school", picker.id, { type: "login-permission", decision: "once", choice });
  const code = await f.waitCard();
  expect(code.card.type).toBe("login-code");
  f.answer("school", code.id, { type: "dismissed" });
  await waiting;
  f.setPage(TOTP_PAGE);
  expect(await f.run()).toBe("Login permission declined.");
  expect(f.card()).toBeUndefined();
  f.log.append({ type: "item.added", item: { kind: "user", id: "retry", botId: "school", at: 4, text: "Try again" } });
  const again = f.run();
  const next = await f.waitCard();
  expect(next?.card.type).toBe("login-permission");
  f.answer("school", next.id, { type: "dismissed" });
  await again;
  expect(f.typed).toEqual([]);
});

test("RevokedRetryWithholdsReceipt: retry after a selected login was used and revoked reveals nothing", async () => {
  const f = setup([SAVED, SECOND]);
  const waiting = f.run();
  const card = await f.waitCard();
  const choice = f.service.choices(card.id)![0]!.ref;
  const answer = { type: "login-permission", decision: "once", choice } as const;
  expect(f.answer("school", card.id, answer).ok).toBe(true);
  for (let n = 0; n < 50 && !f.typed.length; n++) await Bun.sleep(2);
  expect(f.typed).toHaveLength(1);
  f.allow("school", "never");
  await waiting;
  expect(f.answer("school", card.id, answer)).toMatchObject({ ok: false, error: "That card was already answered." });
  expect(f.service.choices(card.id)).toBeNull();
  expect(f.typed).toHaveLength(1);
});

test("revoked choices cannot come back on an old card, even if the login is allowed again", async () => {
  const f = setup([SAVED, SECOND]);
  const waiting = f.run();
  const picker = await f.waitCard();
  const choice = f.service.choices(picker.id)![0]!.ref;
  f.allow("school", "never");
  f.allow("school", "allow");
  const remaining = f.service.choices(picker.id);
  f.answer("school", picker.id, { type: "login-permission", decision: "once", choice });
  expect(await waiting).toBe("Login permission declined.");
  expect(remaining?.map((i) => i.title)).toEqual([SECOND.title]);
  expect(f.reveals()).toBe(0);
});

test("a newly added second login requires a private choice even when the cached login was allowed", async () => {
  const f = setup([{ ...SAVED }]);
  f.allow("school", "allow");
  f.duringGet(() => f.setPage(SMS_PAGE));
  expect(await f.run()).toStartWith("typed:");
  f.setPage(PASSWORD_PAGE);
  f.op.logins.push(SECOND);
  const waiting = f.run();
  const card = await f.waitCard();
  if (card) f.answer("school", card.id, { type: "login-permission", decision: "no" });
  expect(await waiting).toBe("Login permission declined.");
  expect(card.card).toMatchObject({ type: "login-permission", choices: [expect.any(String), expect.any(String)] });
  expect(f.typed).toHaveLength(1);
});

test.each([
  { site: "https://account.cengage.com/another" },
  { site: "account.cengage.com/another" },
  { site: "account.cengage.com", tabId: "closed-tab" },
  { site: "https://account.cengage.com/another", tabId: "tab" },
])("an explicit sign-in target cannot fall back to another page on the same host ($site)", async (input) => {
  const f = setup([SAVED]);
  f.allow("school", "allow");
  f.duringGet(() => f.setPage(SMS_PAGE));
  const result = await f.run("school", input);
  expect(result).toStartWith("failed:");
  expect(f.op.calls).toEqual([]);
  expect(f.typed).toHaveLength(0);
});

test("a step hint cannot send a saved authenticator code into an SMS challenge", async () => {
  const f = setup([SAVED]);
  f.allow("school", "allow");
  f.setPage(SMS_PAGE);
  const waiting = f.run("school", { step: "authenticator" });
  const card = await f.waitCard();
  if (card) f.answer("school", card.id, { type: "dismissed" });
  await waiting;
  expect(card?.card.type).toBe("login-code");
  expect(f.op.calls.some((c) => c.includes("--otp"))).toBe(false);
  expect(f.typed).toHaveLength(0);
});

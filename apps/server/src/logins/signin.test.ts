import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CardAnswer, ChatItemOf } from "@chitti/core/protocol";
import { loginRuleFor } from "@chitti/core/rules.logic";
import { createCards, STILL_UNANSWERED, UNANSWERED } from "../cards/cards.ts";
import { decide } from "../commands/commands.logic.ts";
import { openEventLog } from "../events/eventLog.ts";
import { createLeases } from "../leases/leases.ts";
import type { ChittiChrome } from "./chittiChrome.ts";
import { type FakeLogin, fakeOp, totpNow } from "./fakeOp.ts";
import type { SignInStep } from "./loginPage.logic.ts";
import { loginTools } from "./loginTools.ts";
import type { PasskeyStore } from "./passkeys.ts";
import { onePassword } from "./vault.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const clean of cleanups.splice(0)) clean();
});

type Step = { step: SignInStep; fillable?: boolean; text?: string } | null;
const SAVED: FakeLogin = {
  id: "vault-id",
  title: "Cengage",
  url: "https://account.cengage.com/login",
  username: "student",
  password: "saved-secret-value",
  totp: "JBSWY3DPEHPK3PXP",
};
const DONE = "Chitti filled the saved login for student and the sign-in form is gone.";
const SIGNED_IN = "No sign-in fields on account.cengage.com, so this tab looks signed in.";
const DECLINED = "Login permission declined.";

function setup(logins: FakeLogin[] = []) {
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
  const answer = (botId: string, itemId: string, value: CardAnswer) =>
    log.commit(crypto.randomUUID(), (s) =>
      decide(s, { type: "card.answer", botId, itemId, answer: value }, 2, () => crypto.randomUUID()),
    );
  const target = {
    id: "tab",
    type: "page",
    url: "https://account.cengage.com/login",
    title: "Sign in",
    webSocketDebuggerUrl: "",
  };
  let steps: Step[] = [{ step: "username" }, { step: "password" }, null];
  let loader = 0;
  const typed: Record<string, string>[] = [];
  const clicked: string[][] = [];
  const current = () => steps[0] ?? null;
  const cdp = {
    close() {},
    async send(method: string, params: { functionDeclaration?: string; arguments?: { value: unknown }[] }) {
      if (method === "Page.getFrameTree")
        return { frameTree: { frame: { id: "main", loaderId: `doc-${loader}`, url: target.url } } };
      if (method === "Page.createIsolatedWorld") return { executionContextId: 1 };
      if (method === "Runtime.evaluate") {
        const step = current();
        return {
          result: {
            value: step && {
              step: step.step,
              fillable: step.fillable ?? true,
              page: target.url,
              text: step.text ?? "",
            },
          },
        };
      }
      if (method === "Runtime.callFunctionOn") {
        const values = params.arguments![1]!.value;
        if (params.functionDeclaration?.includes("submitSignIn")) typed.push(values as Record<string, string>);
        else clicked.push(values as string[]);
        steps = steps.slice(1);
        loader++;
        return { result: { value: "submitted" } };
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
  const op = fakeOp(logins);
  const service = loginTools({
    leases: createLeases(log),
    chromeFor: async () => chrome,
    vault: onePassword("agent", op.command),
    passkeys: { attach: async () => {}, sites: async () => [] } as unknown as PasskeyStore,
    log,
    cards,
  });
  const run = (botId = "school", input: { site?: string; tabId?: string; reason?: string } = {}) =>
    service.tools[0]!.run({ site: "account.cengage.com", ...input }, { botId, signal: abort.signal });
  const card = (botId = "school") =>
    log.state().bots[botId]!.items.findLast((i): i is ChatItemOf<"card"> => i.kind === "card" && !i.answer);
  const waitCard = async (botId = "school") => {
    for (let n = 0; n < 200 && !card(botId); n++) await Bun.sleep(2);
    return card(botId)!;
  };
  const allow = (botId: string, action: "allow" | "never", id = SAVED.id) =>
    log.append({ type: "rule.set", botId, app: `login:${id}`, group: "read", action });
  const reveals = () => op.calls.filter((c) => c.includes("--reveal")).length;
  const say = (botId: string, text: string) =>
    log.append({ type: "item.added", item: { kind: "user", id: crypto.randomUUID(), botId, at: 3, text } });
  return {
    log,
    service,
    run,
    card,
    waitCard,
    answer,
    allow,
    say,
    typed,
    clicked,
    op,
    reveals,
    setSteps: (next: Step[]) => {
      steps = next;
    },
  };
}

test("an allowed bot signs in through every step in one call and never hears the password", async () => {
  const f = setup([SAVED]);
  f.allow("school", "allow");
  const result = await f.run();
  expect(result).toStartWith(DONE);
  expect(result).not.toContain(SAVED.password);
  expect(f.typed).toEqual([{ username: "student" }, { username: "student", password: "saved-secret-value" }]);
  expect(f.card()).toBeUndefined();
});

test("a page that asks for nothing is already signed in, with no card and no vault read", async () => {
  const f = setup([SAVED]);
  f.allow("school", "allow");
  f.setSteps([null]);
  expect(await f.run()).toStartWith(SIGNED_IN);
  expect(f.reveals()).toBe(0);
  expect(f.card()).toBeUndefined();
});

test("an authenticator step types the saved item's current code without a card", async () => {
  const f = setup([SAVED]);
  f.allow("school", "allow");
  f.setSteps([{ step: "password" }, { step: "code" }, null]);
  expect(await f.run()).toStartWith(DONE);
  expect(f.typed[1]).toEqual({ code: totpNow(SAVED.totp!) });
});

test("an account picker is clicked with the saved account, then the password goes in", async () => {
  const f = setup([SAVED]);
  f.allow("school", "allow");
  f.setSteps([{ step: "account" }, { step: "password" }, null]);
  expect(await f.run()).toStartWith(DONE);
  expect(f.clicked).toEqual([["student"]]);
  expect(f.typed).toEqual([{ username: "student", password: "saved-secret-value" }]);
});

test("no saved login for the exact host shows one Sign in needed card; Give back tells the bot he signed in", async () => {
  const f = setup([{ ...SAVED, url: "https://cengage.com" }]);
  const waiting = f.run("school", { reason: "Download the Atlas guide." });
  const card = await f.waitCard();
  expect(card.card).toEqual({
    type: "blocked",
    signIn: true,
    reason: "Take over and sign in to account.cengage.com, then give the tab back.",
    goal: "Download the Atlas guide.",
    screen: "tab",
    target: "account.cengage.com",
  });
  expect(card.waiter).toMatchObject({ kind: "tool", tool: "sign_in" });
  f.log.commit(crypto.randomUUID(), (s) =>
    decide(s, { type: "screen.take", botId: "school", itemId: card.id, screen: "tab" }, 3, () => crypto.randomUUID()),
  );
  expect(await waiting).toStartWith("He took over the tab to sign in.");
  const epoch = f.log.state().leases["browser:school"]!.epoch;
  f.log.commit(crypto.randomUUID(), (s) =>
    decide(s, { type: "screen.give", botId: "school", epoch, heldMs: 5000, cancel: false }, 4, () =>
      crypto.randomUUID(),
    ),
  );
  expect(f.log.state().bots.school!.queue?.map((q) => q.text)).toEqual([
    "Kausthubh signed in himself. Look at the page and continue on the same tab.",
  ]);
  expect(f.reveals()).toBe(0);
});

test("a filled step that doesn't move on goes to the card once, without typing the same step again", async () => {
  const f = setup([SAVED]);
  f.allow("school", "allow");
  f.setSteps([{ step: "password" }, { step: "password" }]);
  const waiting = f.run();
  const card = await f.waitCard();
  expect(card.card).toMatchObject({
    type: "blocked",
    signIn: true,
    reason:
      "Chitti filled the saved login, but the page needs more. Take over and sign in to account.cengage.com, then give the tab back.",
  });
  expect(f.typed).toHaveLength(1);
  f.answer("school", card.id, { type: "handled", how: "approved-elsewhere", heldMs: 0 });
  expect(await waiting).toBe("Kausthubh signed in himself. Look at the page and continue on the same tab.");
});

test("a form Chitti can't fill and a code sent elsewhere go to the card with where the code went", async () => {
  const f = setup([SAVED]);
  f.allow("school", "allow");
  f.setSteps([{ step: "code", text: "We texted a code to •••-4282." }]);
  const waiting = f.run();
  const card = await f.waitCard();
  expect(card.card).toMatchObject({
    reason:
      "The page says it sent a code to •••-4282. Take over and sign in to account.cengage.com, then give the tab back.",
  });
  expect(f.op.calls.some((c) => c.includes("--otp"))).toBe(false);
  f.answer("school", card.id, { type: "dismissed" });
  expect(await waiting).toStartWith("He closed the sign-in card.");

  const g = setup([SAVED]);
  g.allow("school", "allow");
  g.setSteps([{ step: "password", fillable: false }]);
  const next = g.run();
  const unfillable = await g.waitCard();
  expect(unfillable.card).toMatchObject({ type: "blocked", signIn: true });
  expect(g.typed).toEqual([]);
  g.answer("school", unfillable.id, { type: "dismissed" });
  await next;
});

test("an authenticator page with no saved TOTP goes to the card", async () => {
  const f = setup([{ ...SAVED, totp: undefined }]);
  f.allow("school", "allow");
  f.setSteps([{ step: "code" }]);
  const waiting = f.run();
  const card = await f.waitCard();
  expect(card.card).toMatchObject({ type: "blocked", signIn: true });
  f.answer("school", card.id, { type: "dismissed" });
  await waiting;
  expect(f.typed).toEqual([]);
});

test("closing the card stops retries until he writes again", async () => {
  const f = setup();
  const first = f.run();
  const card = await f.waitCard();
  f.answer("school", card.id, { type: "dismissed" });
  expect(await first).toStartWith("He closed the sign-in card.");
  f.say("inbox", "Try again");
  expect(await f.run("school", { site: "https://ACCOUNT.cengage.com/login", reason: "Other goal" })).toBe(DECLINED);
  expect(Object.keys(f.log.state().cards)).toEqual([card.id]);
  f.say("school", "Try again");
  const retry = f.run();
  const fresh = await f.waitCard();
  expect(fresh.id).not.toBe(card.id);
  f.answer("school", fresh.id, { type: "dismissed" });
  await retry;
});

test("an unanswered sign-in card is not a refusal and does not prompt again immediately", async () => {
  const f = setup();
  expect(await f.run()).toBe(UNANSWERED);
  expect(await f.run()).toBe(STILL_UNANSWERED);
  expect(Object.keys(f.log.state().cards)).toHaveLength(1);
});

test("another bot gets an allow card naming who saved it; Once fills once, then asks again; No and Never refuse", async () => {
  const f = setup([SAVED]);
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
  expect(await waiting).toStartWith(DONE);
  expect(loginRuleFor(f.log.state(), "inbox", SAVED.id)).toBe("ask");

  f.setSteps([{ step: "password" }, null]);
  const again = f.run("inbox");
  const next = await f.waitCard("inbox");
  expect(next.card.type).toBe("login-permission");
  f.answer("inbox", next.id, { type: "login-permission", decision: "no" });
  expect(await again).toBe(DECLINED);

  f.say("inbox", "Try again");
  f.allow("inbox", "never");
  expect(await f.run("inbox")).toBe(DECLINED);
  expect(f.card("inbox")).toBeUndefined();
});

test("Always is remembered for that bot", async () => {
  const f = setup([SAVED]);
  const waiting = f.run("inbox");
  const card = await f.waitCard("inbox");
  f.answer("inbox", card.id, { type: "login-permission", decision: "always" });
  expect(await waiting).toStartWith(DONE);
  expect(loginRuleFor(f.log.state(), "inbox", SAVED.id)).toBe("allow");
  f.setSteps([{ step: "password" }, null]);
  expect(await f.run("inbox")).toStartWith(DONE);
});

test("Never set while the allow card is open withdraws it and nothing is typed", async () => {
  const f = setup([SAVED]);
  const waiting = f.run("inbox");
  const card = await f.waitCard("inbox");
  f.allow("inbox", "never");
  f.answer("inbox", card.id, { type: "login-permission", decision: "always" });
  expect(await waiting).toBe(DECLINED);
  expect(f.log.state().cards[card.id]?.close?.why).toBe("permission-revoked");
  expect(f.reveals()).toBe(0);
  expect(loginRuleFor(f.log.state(), "inbox", SAVED.id)).toBe("never");
});

test("an allow card nobody answers tells the bot it wasn't answered", async () => {
  const f = setup([SAVED]);
  expect(await f.run("inbox")).toBe(UNANSWERED);
  expect(f.reveals()).toBe(0);
});

test("two saved logins for the host need his private pick; the bot never sees account names", async () => {
  const other: FakeLogin = { ...SAVED, id: "second", title: "Cengage 2", username: "other-student" };
  const f = setup([SAVED, other]);
  f.allow("school", "allow");
  const waiting = f.run();
  const card = await f.waitCard();
  expect(card.card).toMatchObject({ type: "login-permission", owner: null });
  const choices = f.service.choices(card.id)!;
  expect(choices.map((c) => c.account)).toEqual(["student", "other-student"]);
  f.answer("school", card.id, { type: "login-permission", decision: "once", choice: choices[1]!.ref });
  const result = await waiting;
  expect(result).toStartWith("Chitti filled the saved login for other-student");
  expect(f.typed[0]).toEqual({ username: "other-student" });
  expect(f.service.choices(card.id)).toBeNull();
});

test("a site that isn't a real host is refused before Chrome is touched", async () => {
  const f = setup();
  expect(await f.run("school", { site: "co.uk" })).toBe(
    "failed: pass the sign-in page's full host, like account.cengage.com",
  );
});

test("a site he turned off refuses sign-in for every bot before the vault, a card or Chrome is used", async () => {
  const f = setup([SAVED]);
  f.allow("school", "allow");
  f.log.append({ type: "rule.set", app: "site:cengage.com", group: "read", action: "never" });
  expect(await f.run("school")).toBe(
    "failed: he turned off sign-in for cengage.com on the Passwords page. Don't sign in there another way; tell him in one line what you needed.",
  );
  expect(f.op.calls).toEqual([]);
  expect(f.card()).toBeUndefined();
});

test("sign_in refuses to fill while Kausthubh has the browser", async () => {
  const f = setup([SAVED]);
  f.allow("school", "allow");
  f.log.commit(crypto.randomUUID(), (state) =>
    decide(state, { type: "screen.take", botId: "school", screen: "tab", itemId: null }, 2, () => crypto.randomUUID()),
  );
  await expect(f.run()).rejects.toThrow("Kausthubh has the screen");
  expect(f.typed).toEqual([]);
});

test("a saved login with no password gives a specific next step", async () => {
  const f = setup([{ ...SAVED, password: "" }]);
  f.allow("school", "allow");
  f.setSteps([{ step: "password" }]);
  expect(await f.run()).toBe("failed: This saved login has no password. Check the saved login in Passwords.");
});

test("a vault account change after approval cancels the fill", async () => {
  const f = setup([SAVED]);
  const waiting = f.run("inbox");
  const card = await f.waitCard("inbox");
  f.op.logins[0]!.username = "someone-else";
  f.answer("inbox", card.id, { type: "login-permission", decision: "once" });
  expect(await waiting).toBe("The details changed after approval.");
  expect(f.typed).toEqual([]);
});

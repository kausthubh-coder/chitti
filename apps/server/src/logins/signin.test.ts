import { afterEach, expect, setSystemTime, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CardAnswer, ChatItemOf } from "@chitti/core/protocol";
import { loginAccessFor } from "@chitti/core/rules.logic";
import { createCards, STILL_UNANSWERED, UNANSWERED } from "../cards/cards.ts";
import { decide } from "../commands/commands.logic.ts";
import { openEventLog } from "../events/eventLog.ts";
import { createLeases } from "../leases/leases.ts";
import type { ChittiChrome } from "./chittiChrome.ts";
import { type FakeLogin, fakeOp, fakeToken, totpNow } from "./fakeOp.ts";
import { loginTools } from "./loginTools.ts";
import type { PasskeyStore } from "./passkeys.ts";
import { onePassword } from "./vault.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const clean of cleanups.splice(0)) clean();
});

type Field = "username" | "password" | "code";
type Step = { fields: Field[]; text?: string; host?: string; label?: string; result?: string } | null;
type Input = {
  site?: string;
  tabId?: string;
  reason?: string;
  fields?: Partial<Record<Field | "submit", string>>;
};
const TYPES = { username: "text", password: "password", code: "text" };
const SAVED: FakeLogin = {
  id: "vault-id",
  title: "Cengage",
  url: "https://account.cengage.com/login",
  username: "student",
  password: "saved-secret-value",
  totp: "JBSWY3DPEHPK3PXP",
};
const DONE = "Chitti filled the saved login for student and the sign-in form is gone.";
const NEXT = "Chitti filled the saved login for student. This is on the page now.";
const SIGNED_IN = "No sign-in fields on account.cengage.com, so this tab looks signed in.";
const DECLINED = "Login permission declined.";
const HE_SIGNS_IN = "Call need_you so he can take over and sign in on this tab himself.";

function setup(logins: FakeLogin[] = [], token: string | null = "ops_test-token") {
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
      decide(s, { type: "bot.create", id, job: "", apps: [] }, 1, () => crypto.randomUUID()),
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
  let steps: Step[] = [{ fields: ["username"] }, { fields: ["password"] }, null];
  let loader = 1;
  const tabs = { all: [target], shown: target.id };
  const typed: Record<string, string>[] = [];
  const current = () => steps[0] ?? null;
  const cdp = {
    close() {},
    on: () => () => {},
    async send(
      method: string,
      params: {
        objectId?: string;
        backendNodeId?: number;
        functionDeclaration?: string;
        arguments?: { value?: unknown; objectId?: string }[];
      },
    ) {
      const step = current();
      const controls = step ? [...step.fields, "submit" as const] : [];
      if (method === "Runtime.evaluate") return { result: { value: "complete" } };
      if (method === "Page.getFrameTree") return { frameTree: { frame: { loaderId: `document${loader}`.slice(-8) } } };
      if (method === "DOM.getDocument")
        return {
          root: {
            nodeName: "HTML",
            children: controls.map((name, index) => ({
              backendNodeId: loader * 10 + index,
              nodeName: name === "submit" ? "BUTTON" : "INPUT",
            })),
          },
        };
      if (method === "DOM.resolveNode") {
        const name = controls[params.backendNodeId! - loader * 10];
        if (!name) throw new Error("No node with given id found");
        return { object: { objectId: name } };
      }
      if (method === "Runtime.callFunctionOn") {
        const host = step?.host ?? "account.cengage.com";
        const name = params.objectId as Field | "submit";
        if (params.functionDeclaration!.includes("isConnected")) return { result: { value: host } };
        if (!params.functionDeclaration!.includes("dispatchEvent"))
          return {
            result: {
              value: {
                host,
                kind: name === "submit" ? "button" : "field",
                type: name === "submit" ? "button" : TYPES[name],
                label: name === "submit" ? "Continue" : (step?.label ?? name),
                text: step?.text ?? "",
              },
            },
          };
        typed.push(params.arguments![1]!.value as Record<string, string>);
        if (step?.result) return { result: { value: step.result } };
        steps = steps.slice(1);
        loader++;
        return { result: { value: "submitted" } };
      }
      return {};
    },
  };
  const chrome = {
    pages: async () => tabs.all,
    activePage: async (pages: (typeof target)[]) => pages.find((page) => page.id === tabs.shown) ?? null,
    connect: async (tab: typeof target, _signal: AbortSignal, check: () => void) => ({
      ...cdp,
      async send(...args: Parameters<typeof cdp.send>) {
        check();
        if (tab.id !== target.id && args[0] === "DOM.getDocument") return { root: { nodeName: "HTML" } };
        return cdp.send(...args);
      },
    }),
  } as unknown as ChittiChrome;
  const op = fakeOp(logins);
  const service = loginTools({
    leases: createLeases(log),
    chromeFor: async () => chrome,
    vault: onePassword(fakeToken(token), op.command),
    passkeys: { attach: async () => {}, sites: async () => [] } as unknown as PasskeyStore,
    log,
    cards,
  });
  const run = (botId = "school", input: Input = {}) =>
    service.tools[0]!.run({ site: "account.cengage.com", ...input }, { botId, signal: abort.signal });
  const refs = () =>
    Object.fromEntries(
      [...(current()?.fields ?? []), "submit" as const].map((name, index) => [
        name,
        `${`document${loader}`.slice(-8)}-${loader * 10 + index}`,
      ]),
    ) as Input["fields"];
  const fill = (botId = "school", input: Input = {}) => run(botId, { fields: refs(), ...input });
  const card = (botId = "school") =>
    log.state().bots[botId]!.items.findLast((i): i is ChatItemOf<"card"> => i.kind === "card" && !i.answer);
  const waitCard = async (botId = "school") => {
    for (let n = 0; n < 200 && !card(botId); n++) await Bun.sleep(2);
    return card(botId)!;
  };
  const allow = (botId: string, action: "allow" | "never", id = SAVED.id) =>
    log.append({ type: "login.access", botId, login: id, access: action });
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
    tabs,
    target,
    refs,
    fill,
    op,
    reveals,
    setSteps: (next: Step[]) => {
      steps = next;
    },
  };
}

test("the bot names the fields it sees, one step at a time, and never hears the password", async () => {
  const f = setup([SAVED]);
  f.allow("school", "allow");
  const listed = await f.run();
  expect(listed).toContain(`${f.refs()!.username} text "username"`);
  expect(listed).toContain(`${f.refs()!.submit} button "Continue"`);
  expect(f.typed).toEqual([]);
  expect(f.reveals()).toBe(0);
  const next = await f.fill();
  expect(next).toStartWith(NEXT);
  expect(next).toContain(`${f.refs()!.password} password "password"`);
  const done = await f.fill();
  expect(done).toStartWith(DONE);
  expect(listed + next + done).not.toContain(SAVED.password);
  expect(f.typed).toEqual([{ username: "student" }, { password: "saved-secret-value" }]);
  expect(f.card()).toBeUndefined();
});

test("a field with no usual name, on another host of the saved login's site, is filled", async () => {
  const f = setup([{ ...SAVED, url: "https://www.cengage.com" }]);
  f.allow("school", "allow");
  f.setSteps([{ fields: ["username", "password"], label: "Ref 7", host: "sso.cengage.com" }, null]);
  expect(await f.run()).toContain('text "Ref 7" in a frame on sso.cengage.com');
  expect(await f.fill()).toStartWith(DONE);
  expect(f.typed).toEqual([{ username: "student", password: "saved-secret-value" }]);
});

test("a login is never typed into a field on a site it isn't saved for", async () => {
  const f = setup([SAVED]);
  f.allow("school", "allow");
  f.setSteps([{ fields: ["username", "password"], host: "account-cengage.com" }]);
  expect(await f.fill()).toBe(`No saved login for account-cengage.com. ${HE_SIGNS_IN}`);
  expect(f.card()).toBeUndefined();
  expect(f.typed).toEqual([]);
  expect(f.reveals()).toBe(0);
});

test("refs from an earlier page fill nothing and bring back the current fields", async () => {
  const f = setup([SAVED]);
  f.allow("school", "allow");
  const old = f.refs();
  await f.fill();
  const stale = await f.run("school", { fields: old });
  expect(stale).toStartWith("The page changed, so nothing was filled.");
  expect(stale).toContain(f.refs()!.password!);
  expect(f.typed).toHaveLength(1);
});

test("a page that asks for nothing is already signed in, with no card and no vault read", async () => {
  const f = setup([SAVED]);
  f.allow("school", "allow");
  f.setSteps([null]);
  expect(await f.run()).toStartWith(SIGNED_IN);
  expect(f.reveals()).toBe(0);
  expect(f.card()).toBeUndefined();
});

test("fields are filled in the tab that listed them, though another tab on the same address is showing now", async () => {
  const f = setup([SAVED]);
  f.allow("school", "allow");
  f.setSteps([{ fields: ["username", "password"] }, null]);
  const site = f.target.url;
  const settings = { ...f.target, id: "settings" };
  f.tabs.all = [settings, f.target];
  expect(await f.run("school", { site })).toContain('password "password"');
  f.tabs.shown = settings.id;
  expect(await f.fill("school", { site })).toStartWith(DONE);
  expect(f.typed).toEqual([{ username: "student", password: "saved-secret-value" }]);
});

test("a form that closed before it was filled is one to open again, not a sign-in and not his step", async () => {
  const f = setup([SAVED]);
  f.allow("school", "allow");
  f.setSteps([{ fields: ["password"] }]);
  await f.run();
  const fields = f.refs();
  f.setSteps([null]);
  expect(await f.run("school", { fields })).toBe(
    "The form closed, so nothing was filled. Open it again, then call sign_in with only the site.",
  );
  expect(f.typed).toEqual([]);
  expect(f.reveals()).toBe(0);
});

test("an authenticator step types the saved item's current code without a card", async () => {
  const f = setup([SAVED]);
  f.allow("school", "allow");
  f.setSteps([{ fields: ["password"] }, { fields: ["code"] }, null]);
  await f.fill();
  const before = totpNow(SAVED.totp!);
  expect(await f.fill()).toStartWith(DONE);
  expect(Object.keys(f.typed[1]!)).toEqual(["code"]);
  expect([before, totpNow(SAVED.totp!)]).toContain(f.typed[1]!.code!);
});

test("no saved login for the site sends the bot to need_you", async () => {
  const f = setup([{ ...SAVED, url: "https://cengage.example.com" }]);
  expect(await f.fill()).toBe(`No saved login for account.cengage.com. ${HE_SIGNS_IN}`);
  expect(f.card()).toBeUndefined();
  expect(f.reveals()).toBe(0);
});

test("a button that stays off is reported with what is on the page", async () => {
  const f = setup([SAVED]);
  f.allow("school", "allow");
  f.setSteps([{ fields: ["password"], result: "disabled", text: "I'm not a robot" }]);
  const result = await f.fill();
  expect(result).toContain("the button stayed off");
  expect(result).toContain("I'm not a robot");
});

test("an authenticator page with no saved TOTP is his to finish", async () => {
  const f = setup([{ ...SAVED, totp: undefined }]);
  f.allow("school", "allow");
  f.setSteps([{ fields: ["code"] }]);
  expect(await f.fill()).toBe(`The saved login has no authenticator code. ${HE_SIGNS_IN}`);
  expect(f.card()).toBeUndefined();
  expect(f.typed).toEqual([]);
});

test("saying no to a login stops retries until he writes again", async () => {
  const f = setup([SAVED]);
  const first = f.fill();
  const card = await f.waitCard();
  f.answer("school", card.id, { type: "login-permission", decision: "no" });
  expect(await first).toBe(DECLINED);
  f.say("inbox", "Try again");
  expect(await f.run("school", { site: "https://ACCOUNT.cengage.com/login", reason: "Other goal" })).toBe(DECLINED);
  expect(Object.keys(f.log.state().cards)).toEqual([card.id]);
  f.say("school", "Try again");
  const retry = f.fill();
  const fresh = await f.waitCard();
  expect(fresh.id).not.toBe(card.id);
  f.answer("school", fresh.id, { type: "login-permission", decision: "no" });
  await retry;
});

test("an unanswered login card is not a refusal and does not prompt again immediately", async () => {
  const f = setup([SAVED]);
  expect(await f.fill()).toBe(UNANSWERED);
  expect(await f.fill()).toBe(STILL_UNANSWERED);
  expect(Object.keys(f.log.state().cards)).toHaveLength(1);
});

test("another bot gets an allow card naming who saved it; Once fills once, then asks again; No and Never refuse", async () => {
  const f = setup([SAVED]);
  f.allow("school", "allow");
  const waiting = f.fill("inbox", { reason: "Check a Cengage receipt" });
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
  expect(await waiting).toStartWith(NEXT);
  expect(await f.fill("inbox")).toStartWith(DONE);
  expect(Object.keys(f.log.state().cards)).toHaveLength(1);
  expect(loginAccessFor(f.log.state(), "inbox", SAVED.id)).toBe("ask");

  f.setSteps([{ fields: ["password"] }, null]);
  const again = f.fill("inbox");
  const next = await f.waitCard("inbox");
  expect(next.card.type).toBe("login-permission");
  f.answer("inbox", next.id, { type: "login-permission", decision: "no" });
  expect(await again).toBe(DECLINED);

  f.say("inbox", "Try again");
  f.allow("inbox", "never");
  expect(await f.fill("inbox")).toBe(DECLINED);
  try {
    setSystemTime(Date.now() + 30 * 24 * 60 * 60_000);
    expect(await f.fill("inbox")).toBe(DECLINED);
  } finally {
    setSystemTime();
  }
  expect(f.card("inbox")).toBeUndefined();
});

test("Always is remembered for that bot", async () => {
  const f = setup([SAVED]);
  const waiting = f.fill("inbox");
  const card = await f.waitCard("inbox");
  f.answer("inbox", card.id, { type: "login-permission", decision: "always" });
  expect(await waiting).toStartWith(NEXT);
  expect(loginAccessFor(f.log.state(), "inbox", SAVED.id)).toBe("allow");
  f.setSteps([{ fields: ["password"] }, null]);
  expect(await f.fill("inbox")).toStartWith(DONE);
});

test("Never set while the allow card is open withdraws it and nothing is typed", async () => {
  const f = setup([SAVED]);
  const waiting = f.fill("inbox");
  const card = await f.waitCard("inbox");
  f.allow("inbox", "never");
  f.answer("inbox", card.id, { type: "login-permission", decision: "always" });
  expect(await waiting).toBe(DECLINED);
  expect(f.log.state().cards[card.id]?.close?.why).toBe("permission-revoked");
  expect(f.reveals()).toBe(0);
  expect(loginAccessFor(f.log.state(), "inbox", SAVED.id)).toBe("never");
});

test("an allow card nobody answers tells the bot it wasn't answered", async () => {
  const f = setup([SAVED]);
  expect(await f.fill("inbox")).toBe(UNANSWERED);
  expect(f.reveals()).toBe(0);
});

test("two saved logins for the host need his private pick; the bot never sees account names", async () => {
  const other: FakeLogin = { ...SAVED, id: "second", title: "Cengage 2", username: "other-student" };
  const f = setup([SAVED, other]);
  const waiting = f.fill();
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

test("Always on one of several logins is remembered, so the next sign-in needs nothing from him", async () => {
  const other: FakeLogin = { ...SAVED, id: "second", title: "Cengage 2", username: "other-student" };
  const f = setup([SAVED, other]);
  const waiting = f.fill();
  const card = await f.waitCard();
  const second = f.service.choices(card.id)!.find((choice) => choice.account === "other-student")!;
  f.answer("school", card.id, { type: "login-permission", decision: "always", choice: second.ref });
  expect(await waiting).toStartWith("Chitti filled the saved login for other-student");
  expect(loginAccessFor(f.log.state(), "school", "second")).toBe("allow");
  expect(loginAccessFor(f.log.state(), "school", SAVED.id)).toBe("ask");
  expect(await f.fill()).toStartWith("Chitti filled the saved login for other-student");
  f.setSteps([{ fields: ["username"] }, null]);
  expect(await f.fill()).toStartWith("Chitti filled the saved login for other-student");
  expect(Object.keys(f.log.state().cards)).toHaveLength(1);
});

test("two logins he always allows still need his pick", async () => {
  const other: FakeLogin = { ...SAVED, id: "second", title: "Cengage 2", username: "other-student" };
  const f = setup([SAVED, other]);
  f.allow("school", "allow");
  f.allow("school", "allow", "second");
  const waiting = f.fill();
  const card = await f.waitCard();
  expect(f.service.choices(card.id)).toHaveLength(2);
  f.answer("school", card.id, { type: "login-permission", decision: "no" });
  expect(await waiting).toBe(DECLINED);
});

test("without 1Password the bot hears why and that he has to sign in, and no login is asked for", async () => {
  const f = setup([SAVED], null);
  f.allow("school", "allow");
  expect(await f.fill()).toBe(`1Password isn't connected. ${HE_SIGNS_IN}`);
  expect(f.card()).toBeUndefined();
  expect(f.op.calls).toEqual([]);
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
  f.log.append({ type: "site.signIn", site: "cengage.com", on: false });
  expect(await f.run("school")).toBe(
    "failed: he turned off sign-in for cengage.com on the Passwords page. Don't sign in there another way; tell him in one line what you needed.",
  );
  expect(f.op.calls).toEqual([]);
  expect(f.card()).toBeUndefined();
});

test("sign_in waits while Kausthubh has the browser and fills once he gives it back", async () => {
  const f = setup([SAVED]);
  f.allow("school", "allow");
  f.log.commit(crypto.randomUUID(), (state) =>
    decide(state, { type: "screen.take", botId: "school", screen: "tab", itemId: null }, 2, () => crypto.randomUUID()),
  );
  const filling = f.fill();
  await Bun.sleep(20);
  expect(f.typed).toEqual([]);
  f.log.commit(crypto.randomUUID(), (state) =>
    decide(state, { type: "screen.give", botId: "school", heldMs: 5000, cancel: false }, 3, () => crypto.randomUUID()),
  );
  expect(await filling).toContain("Chitti filled the saved login");
  expect(f.typed).toHaveLength(1);
});

test("taking over while a login card is open closes it and types nothing", async () => {
  const f = setup([SAVED]);
  const waiting = f.fill().catch((error) => error.message);
  const card = await f.waitCard();
  f.log.commit(crypto.randomUUID(), (state) =>
    decide(state, { type: "screen.take", botId: "school", screen: "tab", itemId: null }, 2, () => crypto.randomUUID()),
  );
  expect(await waiting).toBe("Kausthubh has the screen.");
  expect(f.log.state().cards[card.id]!.status).toBe("withdrawn");
  expect(f.typed).toEqual([]);
});

test("a saved login with no password is his to finish", async () => {
  const f = setup([{ ...SAVED, password: "" }]);
  f.allow("school", "allow");
  f.setSteps([{ fields: ["password"] }]);
  expect(await f.fill()).toBe(`The saved login has no password. ${HE_SIGNS_IN}`);
  expect(f.card()).toBeUndefined();
  expect(f.typed).toEqual([]);
});

test("a vault account change after approval cancels the fill", async () => {
  const f = setup([SAVED]);
  const waiting = f.fill("inbox");
  const card = await f.waitCard("inbox");
  f.op.logins[0]!.username = "someone-else";
  f.answer("inbox", card.id, { type: "login-permission", decision: "once" });
  expect(await waiting).toBe("The details changed after approval.");
  expect(f.typed).toEqual([]);
});

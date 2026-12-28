import { expect, setSystemTime } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browserResource, type CardAnswer, type ChatItemOf, type RunOrigin } from "@chitti/core/protocol";
import { loginAccessFor } from "@chitti/core/rules.logic";
import { testPermissions } from "../approvals/testPermissions.ts";
import { createCards, STILL_UNANSWERED, UNANSWERED } from "../cards/cards.ts";
import { decide } from "../commands/commands.logic.ts";
import type { Accounts } from "../connections/accounts.ts";
import { openEventLog } from "../events/eventLog.ts";
import { createLeases } from "../leases/leases.ts";
import { afterConcurrentTest, serialTest, concurrentTest as test } from "../testFixtures.ts";
import type { ChittiChrome } from "./chittiChrome.ts";
import type { CodeHints } from "./codePage.logic.ts";
import { emailedCode } from "./emailedCode.ts";
import { type FakeLogin, fakeOp, fakeToken, totpNow } from "./fakeOp.ts";
import { loginTools } from "./loginTools.ts";
import type { PasskeyStore } from "./passkeys.ts";
import { onePassword } from "./vault.ts";

type Field = "username" | "password" | "code";
type Step = {
  fields: Field[];
  text?: string;
  host?: string;
  label?: string;
  result?: string;
  breaks?: true;
  hints?: Partial<CodeHints>;
} | null;
type Input = {
  site?: string;
  tabId?: string;
  reason?: string;
  fields?: Partial<Record<Field | "submit", string>>;
  ask_him?: { account: string | null };
  waiting?: string[];
  origin?: RunOrigin;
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
const ASK_HIM =
  "Call sign_in again with ask_him and only the password or code field and its button. He types it in a private box.";
const BOX_CLOSED =
  "He closed the card without typing it. Stop this step, say in one line what stays open, and go on with everything else. Don't ask again unless he brings it up.";
const ANOTHER_CODE =
  "This page has no button for a new code, so get one the way you got this one, once: press the button that asked for the code again with the code field empty, or reload the form and fill it in again. If that button submits something he already allowed, his yes still covers it: call confirm_action with exactly the same details and it goes through without a card. Then call sign_in again with the code field.";
const NOT_WAITING = { ok: false as const, error: "This card is no longer waiting." };

function setup(logins: FakeLogin[] = [], token: string | null = "ops_test-token", boxEveryMs = 10_000) {
  const dir = mkdtempSync(join(tmpdir(), "chitti-signin-test-"));
  const log = openEventLog(join(dir, "events.sqlite"));
  const abort = new AbortController();
  afterConcurrentTest(() => {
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
  let openedAt = Date.now();
  const tabs = { all: [target], shown: target.id };
  const visited = [target.url];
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
        expression?: string;
        arguments?: { value?: unknown; objectId?: string }[];
      },
    ) {
      const step = current();
      const controls = step ? [...step.fields, "submit" as const] : [];
      if (method === "Runtime.evaluate")
        return { result: { value: params.expression === "performance.timeOrigin" ? openedAt : "complete" } };
      if (method === "Page.getNavigationHistory")
        return { currentIndex: visited.length - 1, entries: visited.map((url, id) => ({ id, url })) };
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
        const fills = params.functionDeclaration!.includes("dispatchEvent");
        if (!fills && params.functionDeclaration!.includes("isConnected"))
          return { result: { value: { host, address: `https://${host}/login` } } };
        if (params.functionDeclaration!.includes("codeHints"))
          return {
            result: {
              value: {
                boxes: 1,
                maxLength: -1,
                pattern: "",
                inputMode: "",
                type: "text",
                near: step?.text ?? "",
                title: "",
                ...step?.hints,
              },
            },
          };
        if (!fills)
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
        if (step?.breaks) return { result: {}, exceptionDetails: {} };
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
  const op = fakeOp(structuredClone(logins));
  const mail = {
    inbox: {} as Record<string, object[]>,
    reads: [] as string[],
    args: {} as object,
    unreadable: false,
    perPage: Number.POSITIVE_INFINITY,
    addresses: {} as Record<string, string>,
    verdicts: {} as Record<string, string>,
    opened: [] as string[],
    onRead: () => {},
  };
  const reports: string[] = [];
  const woken: string[] = [];
  const accounts = {
    connections: async () =>
      Object.keys(mail.inbox).map((name) => ({
        id: `gmail_${name}`,
        name,
        integration: "gmail",
        identityLabel: mail.addresses[name] ?? null,
        lastHealth: { status: "active" },
      })),
    call: async (path: string, args: object, _signal: AbortSignal, before: (account: object) => void) => {
      const name = path.split("/")[1]!;
      before({ id: `gmail_${name}`, name });
      if (path.endsWith("/GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID")) {
        const id = (args as { message_id: string }).message_id;
        mail.opened.push(id);
        const message = mail.inbox[name]!.find((each) => (each as { messageId: string }).messageId === id);
        if (!message || !mail.verdicts[id]) return { text: "null", isError: true };
        const headers = [{ name: "Authentication-Results", value: mail.verdicts[id] }];
        const structuredResult = { ...message, payload: { mimeType: "text/plain", headers } };
        return { text: JSON.stringify(structuredResult), isError: false, structuredResult };
      }
      mail.reads.push(path);
      mail.args = args;
      if (mail.unreadable) return { text: "null", isError: false, structuredResult: undefined };
      const asked = String((args as { query: string }).query);
      const edge = (word: string, none: number) => Number(new RegExp(`${word}:(\\d+)`).exec(asked)?.[1] ?? none) * 1000;
      const messages = structuredClone(mail.inbox[name]!).filter((message) => {
        const { messageTimestamp, subject, messageText } = message as Record<string, string>;
        const at = Number(messageTimestamp);
        const words = !asked.includes("{code codes passcode otp pin}") || /\bcode/i.test(`${subject} ${messageText}`);
        return words && at >= edge("after", 0) && at < edge("before", Number.POSITIVE_INFINITY);
      });
      mail.onRead();
      const start = Number((args as { page_token?: string }).page_token ?? 0);
      const next = start + mail.perPage;
      const structuredResult = {
        messages: messages.slice(start, next),
        ...(next < messages.length ? { nextPageToken: String(next) } : {}),
      };
      return { text: JSON.stringify(structuredResult), isError: false, structuredResult };
    },
  } as unknown as Accounts;
  const service = loginTools({
    leases: createLeases(log),
    chromeFor: async () => chrome,
    vault: onePassword(fakeToken(token), op.command),
    passkeys: { attach: async () => {}, sites: async () => [] } as unknown as PasskeyStore,
    log,
    cards,
    permissions: testPermissions(log),
    accounts,
    pickUp: (botId) => void woken.push(botId),
    emailedCode: emailedCode({
      log,
      permissions: testPermissions(log),
      accounts,
      waitMs: 200,
      everyMs: 10,
      boxEveryMs,
      report: (line) => reports.push(line),
    }),
  });
  const mailTo = (name: string, code: string, extra: object = {}) =>
    mail.inbox[name]!.push({
      messageId: crypto.randomUUID(),
      messageTimestamp: Date.now(),
      sender: "Cengage <no-reply@cengage.com>",
      subject: "Your sign-in code",
      messageText: `Hi Rowan, your code is ${code}.`,
      ...extra,
    });
  const giveMail = (...names: string[]) => {
    for (const name of names) mail.inbox[name] = [];
    log.append({ type: "bot.updated", botId: "school", patch: { apps: names.map((name) => `gmail/${name}`) } });
  };
  const run = (botId = "school", { origin, ...input }: Input = {}) =>
    service.tools[0]!.run(
      { site: "account.cengage.com", ...input },
      { botId, signal: abort.signal, ...(origin ? { origin } : {}) },
    );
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
  const take = (itemId: string | null = null) =>
    log.commit(crypto.randomUUID(), (state) =>
      decide(state, { type: "screen.take", botId: "school", screen: "tab", itemId }, 2, () => crypto.randomUUID()),
    );
  const give = () =>
    log.commit(crypto.randomUUID(), (state) =>
      decide(state, { type: "screen.give", botId: "school", heldMs: 5000, cancel: false }, 3, () =>
        crypto.randomUUID(),
      ),
    );
  const written = () =>
    readdirSync(dir)
      .filter((name) => name.startsWith("events"))
      .map((name) => readFileSync(join(dir, name), "latin1"))
      .join();
  const heard = () => (log.state().bots.school!.queue ?? []).map(({ answerId, text }) => ({ answerId, text }));
  const until = async (ready: () => boolean) => {
    for (let n = 0; n < 1000 && !ready(); n++) await Bun.sleep(5);
    expect(ready()).toBe(true);
  };
  return {
    log,
    mail,
    reports,
    woken,
    heard,
    until,
    mailTo,
    giveMail,
    take,
    give,
    written,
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
    openPage: (at: number) => {
      openedAt = at;
    },
    refresh: () => {
      loader++;
    },
    visit: (url: string) => {
      visited.push(url);
      target.url = url;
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
  expect(await f.fill()).toBe(`No saved login for account-cengage.com. ${ASK_HIM}`);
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

test("no saved login for the site sends the bot to the private box", async () => {
  const f = setup([{ ...SAVED, url: "https://cengage.example.com" }]);
  expect(await f.fill()).toBe(`No saved login for account.cengage.com. ${ASK_HIM}`);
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
  const waiting = f.fill();
  const card = await f.waitCard();
  expect(card.card).toMatchObject({ box: { kind: "code", account: "student" } });
  expect(f.mail.reads).toEqual([]);
  await f.service.enter(card.id, "551902");
  expect(await waiting).toStartWith("Chitti filled what he typed");
  expect(f.typed).toEqual([{ code: "551902" }]);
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

serialTest(
  "another bot gets an allow card naming who saved it; Once fills once, then asks again; No and Never refuse",
  async () => {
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
  },
);

const LOGIN = "https://accounts.cengage.com/signin";
const PASSKEY: Step = null;

async function saysOnce(f: ReturnType<typeof setup>, site = f.target.url) {
  const waiting = f.fill("school", { site });
  f.answer("school", (await f.waitCard()).id, { type: "login-permission", decision: "once" });
  return await waiting;
}

async function asksAgain(f: ReturnType<typeof setup>, site = f.target.url) {
  const before = f.typed.length;
  const waiting = f.fill("school", { site });
  const card = await f.waitCard();
  expect(card.card.type).toBe("login-permission");
  expect(f.typed).toHaveLength(before);
  f.answer("school", card.id, { type: "login-permission", decision: "no" });
  expect(await waiting).toBe(DECLINED);
}

for (const url of [LOGIN, "https://account.cengage.com/login"])
  test(`one yes carries email, passkey, password and code pages on ${new URL(url).host}`, async () => {
    const f = setup([SAVED]);
    f.visit(url);
    f.setSteps([{ fields: ["username"] }, PASSKEY]);
    const passkey = await saysOnce(f);
    expect(passkey).toContain("may still be a step of the sign-in");
    const looked = await f.run("school", { site: url });
    expect(looked).toContain("may still be a step of the sign-in");
    expect(looked).not.toContain("signed in");
    f.visit(`${url}/password`);
    f.setSteps([{ fields: ["password"] }, { fields: ["code"] }, null]);
    expect(await f.fill("school", { site: f.target.url })).toContain('text "code"');
    expect(await f.fill("school", { site: f.target.url })).toStartWith(DONE);
    expect(f.typed.map((values) => Object.keys(values))).toEqual([["username"], ["password"], ["code"]]);
    expect(Object.keys(f.log.state().cards)).toHaveLength(1);
  });

test("on a host only for signing in, a phone page after the password keeps the yes for the code, not for a new sign-in", async () => {
  const f = setup([SAVED]);
  f.visit(LOGIN);
  f.setSteps([{ fields: ["username", "password"] }, null]);
  expect(await saysOnce(f)).toContain("may still be a step of the sign-in");
  f.setSteps([{ fields: ["password"] }]);
  await asksAgain(f);
  f.say("school", "Try again");
  f.setSteps([{ fields: ["username", "password"] }, null]);
  await saysOnce(f);
  f.setSteps([{ fields: ["code"] }, null]);
  expect(await f.fill("school", { site: LOGIN })).toStartWith(DONE);
  expect(Object.keys(f.typed.at(-1)!)).toEqual(["code"]);
  f.setSteps([{ fields: ["code"] }, null]);
  await asksAgain(f);
});

for (const [what, app] of [
  ["no fields", null],
  ["a search box", { fields: ["username"], label: "Search" }],
] as [string, Step][])
  test(`a finished sign-in asks again next time when the site's own page has ${what}`, async () => {
    for (const next of ["username", "password", "code"] as const) {
      const f = setup([SAVED]);
      f.setSteps([{ fields: ["username", "password"] }, app]);
      await saysOnce(f);
      f.visit("https://account.cengage.com/home");
      f.setSteps([null]);
      expect(await f.run()).toStartWith(SIGNED_IN);
      f.setSteps([{ fields: [next], host: "account.cengage.com" }, null]);
      f.refresh();
      await asksAgain(f);
    }
  });

test("a yes ends when the tab went anywhere else, even if it came back to the sign-in", async () => {
  const f = setup([SAVED]);
  f.visit(LOGIN);
  f.setSteps([{ fields: ["username"] }, PASSKEY]);
  await saysOnce(f);
  f.visit("https://reader.cengage.com/shelf");
  f.visit(LOGIN);
  f.setSteps([{ fields: ["password"] }, null]);
  await asksAgain(f);
});

serialTest("a yes is for its own tab and ends after ten minutes", async () => {
  const f = setup([SAVED]);
  f.visit(LOGIN);
  f.setSteps([{ fields: ["username"] }, PASSKEY]);
  await saysOnce(f);
  f.setSteps([{ fields: ["password"] }, null]);
  const { id } = f.target;
  f.target.id = "another-tab";
  await asksAgain(f);
  f.say("school", "Try again");

  f.target.id = id;
  f.setSteps([{ fields: ["username"] }, PASSKEY]);
  await saysOnce(f);
  f.setSteps([{ fields: ["password"] }, null]);
  try {
    setSystemTime(Date.now() + 10 * 60_000 + 1);
    await asksAgain(f);
  } finally {
    setSystemTime();
  }
});

test("a form the site shows again after a wrong password needs no second yes", async () => {
  const f = setup([SAVED]);
  f.setSteps([{ fields: ["username", "password"] }, { fields: ["username", "password"], text: "Tick the box." }, null]);
  expect(await saysOnce(f)).toContain("Tick the box.");
  expect(await f.fill()).toStartWith(DONE);
  expect(Object.keys(f.log.state().cards)).toHaveLength(1);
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
  expect(await f.fill()).toBe(`1Password isn't connected. ${ASK_HIM}`);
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
  expect(await f.fill()).toBe(`The saved login has no password. ${ASK_HIM}`);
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

const HIS = "his-own-secret-value";
const FOR_HIM = { ask_him: { account: "student@cengage.com" }, reason: "Download the Atlas guide." };

test("ask_him shows one private box, types what he enters into the named field, and the bot never hears it", async () => {
  const f = setup();
  f.setSteps([{ fields: ["password"] }, null]);
  const waiting = f.fill("school", FOR_HIM);
  const card = await f.waitCard();
  expect(card.card).toEqual({
    type: "blocked",
    reason: "account.cengage.com wants the password for student@cengage.com.",
    goal: "Download the Atlas guide.",
    screen: "tab",
    target: "account.cengage.com",
    tab: "tab",
    box: { kind: "password", account: "student@cengage.com" },
  });
  expect(f.typed).toEqual([]);
  expect(await f.service.enter(card.id, HIS)).toEqual({ ok: true });
  const result = await waiting;
  expect(result).toBe(
    "Chitti filled what he typed and the sign-in form is gone. Look at the page before you continue.",
  );
  expect(f.typed).toEqual([{ password: HIS }]);
  expect(f.log.state().cards[card.id]).toMatchObject({ status: "answered", close: { by: "you" } });
  expect(f.written()).toContain("student@cengage.com");
  expect(result + f.written()).not.toContain(HIS);
  expect(await f.service.enter(card.id, "again")).toEqual(NOT_WAITING);
  expect(f.typed).toHaveLength(1);
});

test("a code box works without 1Password, and a rejected code comes back as what the page says", async () => {
  const f = setup([], null);
  f.setSteps([{ fields: ["code"] }, { fields: ["code"], text: "Wrong code." }]);
  const waiting = f.fill("school", { ask_him: { account: null } });
  const card = await f.waitCard();
  expect(card.card).toMatchObject({
    reason: "account.cengage.com wants a code.",
    box: { kind: "code", account: null },
  });
  expect(await f.service.enter(card.id, "551902")).toEqual({ ok: true });
  expect(await waiting).toContain("Wrong code.");
  expect(f.typed).toEqual([{ code: "551902" }]);
  expect(f.op.calls).toEqual([]);
  expect(f.written()).not.toContain("551902");
});

test("the box names the host the field is really on, not the page around it", async () => {
  const f = setup();
  f.setSteps([{ fields: ["password"], host: "login.other-site.com" }, null]);
  const waiting = f.fill("school", FOR_HIM);
  const card = await f.waitCard();
  expect(card.card).toMatchObject({
    target: "login.other-site.com",
    reason: "login.other-site.com wants the password for student@cengage.com.",
  });
  await f.service.enter(card.id, HIS);
  await waiting;
});

for (const [what, step] of [
  ["its host changed", { fields: ["password"], host: "account-cengage.com" }],
  ["the field is gone", null],
] as [string, Step][])
  test(`nothing he typed goes in when ${what} while the card was open`, async () => {
    const f = setup();
    f.setSteps([{ fields: ["password"] }]);
    const waiting = f.fill("school", FOR_HIM);
    const card = await f.waitCard();
    f.setSteps([step]);
    expect(await f.service.enter(card.id, HIS)).toEqual({
      ok: false,
      error: "The page changed, so nothing was typed.",
    });
    expect(await waiting).toStartWith("The page changed, so nothing was filled.");
    expect(f.typed).toEqual([]);
    expect(f.log.state().cards[card.id]!.status).toBe("withdrawn");
    expect(f.written()).not.toContain(HIS);
  });

test("ask_him takes one password or code field, never a username or two fields", async () => {
  const f = setup();
  const refusal = "failed: with ask_him, name one field, the password or the code, and its button.";
  expect(await f.fill("school", FOR_HIM)).toBe(refusal);
  f.setSteps([{ fields: ["password", "code"] }]);
  expect(await f.fill("school", FOR_HIM)).toBe(refusal);
  expect(f.card()).toBeUndefined();
});

test("Not now types nothing and the bot can't ask again until he writes", async () => {
  const f = setup();
  f.setSteps([{ fields: ["password"] }]);
  const waiting = f.fill("school", FOR_HIM);
  const card = await f.waitCard();
  f.answer("school", card.id, { type: "dismissed" });
  expect(await waiting).toBe(BOX_CLOSED);
  expect(await f.service.enter(card.id, HIS)).toEqual(NOT_WAITING);
  expect(await f.fill("school", FOR_HIM)).toBe(BOX_CLOSED);
  expect(f.typed).toEqual([]);
  f.say("school", "Try again");
  const retry = f.fill("school", FOR_HIM);
  await f.service.enter((await f.waitCard()).id, HIS);
  await retry;
  expect(f.typed).toEqual([{ password: HIS }]);
});

test("a box nobody answers closes, and what he types late goes nowhere", async () => {
  const f = setup();
  f.setSteps([{ fields: ["password"] }]);
  const waiting = f.fill("school", FOR_HIM);
  const card = await f.waitCard();
  expect(await waiting).toBe(UNANSWERED);
  expect(await f.service.enter(card.id, HIS)).toEqual(NOT_WAITING);
  expect(f.typed).toEqual([]);
});

for (const from of ["the box card", "the screen"])
  test(`taking over from ${from} closes the box, types nothing, and sign_in works again after he gives it back`, async () => {
    const f = setup();
    f.setSteps([{ fields: ["password"] }, null]);
    const waiting = f.fill("school", FOR_HIM).catch((error) => error.message);
    const card = await f.waitCard();
    f.take(from === "the box card" ? card.id : null);
    expect(await waiting).toBe("Kausthubh has the screen.");
    expect(await f.service.enter(card.id, HIS)).toEqual(NOT_WAITING);
    expect(f.log.state().cards[card.id]!.status).not.toBe("open");
    expect(f.typed).toEqual([]);
    f.setSteps([null]);
    f.give();
    expect(await f.run()).toStartWith(SIGNED_IN);
  });

test("a site he turned off while the box was open gets nothing", async () => {
  const f = setup();
  f.setSteps([{ fields: ["password"] }]);
  const waiting = f.fill("school", FOR_HIM);
  const card = await f.waitCard();
  f.log.append({ type: "site.signIn", site: "cengage.com", on: false });
  expect((await f.service.enter(card.id, HIS)).ok).toBe(false);
  await waiting;
  expect(f.typed).toEqual([]);
});

const CODE_STEP: Step[] = [{ fields: ["password"] }, { fields: ["code"], text: "We emailed you a code." }, null];
const MAILED = "Chitti filled the emailed code and the sign-in form is gone. Look at the page before you continue.";

async function atCodeStep(f: ReturnType<typeof setup>) {
  f.allow("school", "allow");
  f.setSteps(CODE_STEP);
  await f.fill();
}

test("an emailed code is found and typed by Chitti, and the bot, the log and the record never get it", async () => {
  const f = setup([{ ...SAVED, totp: undefined }]);
  f.giveMail("school");
  await atCodeStep(f);
  f.mailTo("school", "482913");
  const result = await f.fill();
  expect(result).toBe(MAILED);
  expect(f.typed.at(-1)).toEqual({ code: "482913" });
  expect(f.card()).toBeUndefined();
  expect(f.written()).toContain("gmail/school/GMAIL_FETCH_EMAILS");
  expect(f.written()).not.toContain("482913");
  expect(f.written()).not.toContain("Hi Rowan");
});

serialTest("it waits for a mail that is still on its way, and works on a site with no saved login", async () => {
  const f = setup();
  f.giveMail("school");
  f.setSteps([{ fields: ["code"] }, null]);
  const waiting = f.fill();
  setTimeout(() => f.mailTo("school", "482913"), 40);
  expect(await waiting).toBe(MAILED);
  expect(f.typed).toEqual([{ code: "482913" }]);
  expect(f.mail.reads.length).toBeGreaterThan(1);
});

test("the authenticator code is used first and the mailbox is left alone", async () => {
  const f = setup([SAVED]);
  f.giveMail("school");
  await atCodeStep(f);
  f.mailTo("school", "482913");
  expect(await f.fill()).toStartWith(DONE);
  expect(f.typed.at(-1)!.code).not.toBe("482913");
  expect(f.mail.reads).toEqual([]);
});

test("a code from before this sign-in, from another site, or one of two goes to the private box", async () => {
  for (const fill of [
    (f: ReturnType<typeof setup>) => f.mailTo("school", "482913", { messageTimestamp: Date.now() - 60_000 }),
    (f: ReturnType<typeof setup>) => f.mailTo("school", "482913", { sender: "x@cengage-login.com" }),
    (f: ReturnType<typeof setup>) => {
      f.mailTo("school", "482913");
      f.mailTo("school", "771204");
    },
  ]) {
    const f = setup([{ ...SAVED, totp: undefined }]);
    f.giveMail("school");
    await atCodeStep(f);
    fill(f);
    if (Date.now() - (f.mail.inbox.school![0] as { messageTimestamp: number }).messageTimestamp > 50_000)
      expect(await f.fill()).toEndWith(ANOTHER_CODE);
    const waiting = f.fill();
    const card = await f.waitCard();
    expect(card.card).toMatchObject({ box: { kind: "code", account: "student" } });
    expect(f.typed).toHaveLength(1);
    f.answer("school", card.id, { type: "dismissed" });
    expect(await waiting).toBe(BOX_CLOSED);
  }
});

test("Chitti looks at all new mail, not only the site's, and a reply it can't read is not taken as no mail", async () => {
  const f = setup([{ ...SAVED, totp: undefined }]);
  f.giveMail("school");
  await atCodeStep(f);
  f.mailTo("school", "482913");
  f.mail.unreadable = true;
  const waiting = f.fill();
  f.answer("school", (await f.waitCard()).id, { type: "dismissed" });
  await waiting;
  expect(f.mail.reads).toHaveLength(1);
  expect(f.mail.args).toMatchObject({
    max_results: 10,
    query: expect.stringMatching(/^after:\d+ -in:sent -in:drafts -in:chats$/),
  });
  expect(f.typed).toHaveLength(1);
});

test("only a mailbox this bot may read without asking is opened", async () => {
  const f = setup([{ ...SAVED, totp: undefined }]);
  f.giveMail("school", "personal");
  f.log.append({ type: "bot.updated", botId: "school", patch: { apps: ["gmail/school"] } });
  await atCodeStep(f);
  f.mailTo("personal", "771204");
  f.mailTo("school", "482913");
  expect(await f.fill()).toBe(MAILED);
  expect(new Set(f.mail.reads)).toEqual(new Set(["gmail/school/GMAIL_FETCH_EMAILS"]));

  for (const rule of [
    { says: "asks" },
    { says: "never" },
    { says: "never", when: "the mail is from a bank" },
  ] as const) {
    const ruled = setup([{ ...SAVED, totp: undefined }]);
    ruled.giveMail("school");
    ruled.log.append({
      type: "rule.saved",
      rule: {
        id: "r",
        botId: "school",
        kinds: ["read"],
        where: { type: "app", app: "gmail", account: "school" },
        savedAt: 1,
        ...rule,
      },
    });
    await atCodeStep(ruled);
    ruled.mailTo("school", "482913");
    const waiting = ruled.fill();
    ruled.answer("school", (await ruled.waitCard()).id, { type: "dismissed" });
    await waiting;
    expect(ruled.mail.reads).toEqual([]);
  }
});

test("losing the mailbox while it is being read means its code is not used", async () => {
  const f = setup([{ ...SAVED, totp: undefined }]);
  f.giveMail("school");
  await atCodeStep(f);
  f.mailTo("school", "482913");
  f.mail.onRead = () => void f.log.append({ type: "bot.updated", botId: "school", patch: { apps: [] } });
  const waiting = f.fill();
  f.answer("school", (await f.waitCard()).id, { type: "dismissed" });
  await waiting;
  expect(f.typed).toHaveLength(1);
});

test("the emailed code is not typed when the field moved to another host while Chitti looked", async () => {
  const f = setup([{ ...SAVED, totp: undefined }]);
  f.giveMail("school");
  await atCodeStep(f);
  f.mailTo("school", "482913");
  f.mail.onRead = () => f.setSteps([{ fields: ["code"], host: "account-cengage.com" }]);
  expect(await f.fill()).toStartWith("The page changed, so nothing was filled.");
  expect(f.typed).toHaveLength(1);
});

test("a rejected emailed code is never typed twice; he gets the box", async () => {
  const f = setup([{ ...SAVED, totp: undefined }]);
  f.giveMail("school");
  f.allow("school", "allow");
  f.setSteps([{ fields: ["password"] }, { fields: ["code"] }, { fields: ["code"], text: "Wrong code." }]);
  await f.fill();
  f.mailTo("school", "482913");
  expect(await f.fill()).toContain("Wrong code.");
  expect(await f.fill()).toEndWith(ANOTHER_CODE);
  const waiting = f.fill();
  f.answer("school", (await f.waitCard()).id, { type: "dismissed" });
  await waiting;
  expect(f.typed.filter((values) => values.code)).toEqual([{ code: "482913" }]);
});

test("a code that came after the bot opened the page and pressed Continue itself is typed", async () => {
  for (const listsFirst of [true, false]) {
    const f = setup();
    f.giveMail("school");
    f.setSteps([{ fields: ["code"] }, null]);
    f.openPage(Date.now() - 58_000);
    f.mailTo("school", "482913", { messageTimestamp: Date.now() - 6_000 });
    if (listsFirst) await f.run();
    expect(await f.fill()).toBe(MAILED);
    expect(f.typed).toEqual([{ code: "482913" }]);
    expect(f.card()).toBeUndefined();
  }
});

test("a code from an earlier try is never typed: before this page opened, now or on a page left open", async () => {
  for (const [opened, mailed] of [
    [30_000, 40_000],
    [60 * 60_000, 61 * 60_000],
  ] as const) {
    const f = setup();
    f.giveMail("school");
    f.setSteps([{ fields: ["code"] }, null]);
    f.openPage(Date.now() - opened);
    f.mailTo("school", "482913", { messageTimestamp: Date.now() - mailed });
    expect(await f.fill()).toEndWith(ANOTHER_CODE);
    const waiting = f.fill();
    f.answer("school", (await f.waitCard()).id, { type: "dismissed" });
    await waiting;
    expect(f.typed).toEqual([]);
  }
});

test("a code he typed himself and the page rejected is not typed again from the mail", async () => {
  const f = setup();
  f.giveMail("school");
  f.setSteps([{ fields: ["code"] }, { fields: ["code"], text: "Wrong code." }]);
  f.openPage(Date.now() - 58_000);
  f.mailTo("school", "482913", { messageTimestamp: Date.now() - 6_000 });
  const asked = f.fill("school", { ask_him: { account: null } });
  await f.service.enter((await f.waitCard()).id, "482913");
  expect(await asked).toContain("Wrong code.");
  expect(await f.fill()).toEndWith(ANOTHER_CODE);
  const waiting = f.fill();
  f.answer("school", (await f.waitCard()).id, { type: "dismissed" });
  await waiting;
  expect(f.typed).toEqual([{ code: "482913" }]);
});

test("a code Chitti already used is not typed again, and the box says so and stays open", async () => {
  const f = setup();
  f.giveMail("school");
  f.setSteps([{ fields: ["code"] }, { fields: ["code"], text: "Enter the new code." }]);
  f.openPage(Date.now() - 58_000);
  f.mailTo("school", "482913", { messageTimestamp: Date.now() - 6_000 });
  await f.fill();
  const waiting = f.fill("school", { ask_him: { account: null } });
  const { id } = await f.waitCard();
  expect(await f.service.enter(id, " 482913 ")).toEqual({
    ok: false,
    error: "This code was already used. Type a newer one, or close this if you didn't get one.",
  });
  expect(f.card()?.id).toBe(id);
  await f.service.enter(id, "551902");
  await waiting;
  expect(f.typed).toEqual([{ code: "482913" }, { code: "551902" }]);
  expect(f.written()).not.toContain("482913");
});

test("ask_him goes straight to the box, and taking over stops the look", async () => {
  const f = setup([{ ...SAVED, totp: undefined }]);
  f.giveMail("school");
  await atCodeStep(f);
  const asked = f.fill("school", { ask_him: { account: null } });
  f.answer("school", (await f.waitCard()).id, { type: "dismissed" });
  await asked;
  expect(f.mail.reads).toEqual([]);

  const g = setup([{ ...SAVED, totp: undefined }]);
  g.giveMail("school");
  await atCodeStep(g);
  const looking = g.fill().catch((error) => error.message);
  await Bun.sleep(30);
  g.take();
  g.mailTo("school", "482913");
  expect(await looking).toBe("Kausthubh has the screen.");
  expect(g.typed).toHaveLength(1);
  expect(g.card()).toBeUndefined();
});

test("a code that comes while the private box is open is typed by Chitti, and the box closes", async () => {
  for (const input of [{}, { ask_him: { account: null } }]) {
    const f = setup([], undefined, 20);
    f.giveMail("school");
    f.setSteps([{ fields: ["code"] }, null]);
    const waiting = f.fill("school", input);
    const card = await f.waitCard();
    const before = f.mail.reads.length;
    while (f.mail.reads.length < before + 3) await Bun.sleep(5);
    f.mailTo("school", "482913");
    expect(await waiting).toBe(MAILED);
    expect(f.typed).toEqual([{ code: "482913" }]);
    expect(f.log.state().cards[card.id]).toMatchObject({ status: "withdrawn", close: { by: "chitti" } });
    expect(await f.service.enter(card.id, "551902")).toEqual(NOT_WAITING);
    expect(f.typed).toHaveLength(1);
    expect(f.written()).not.toContain("482913");
    f.setSteps([{ fields: ["code"] }, null]);
    const again = f.fill("school", { ask_him: { account: null } });
    const next = await f.waitCard();
    expect(next.id).not.toBe(card.id);
    f.answer("school", next.id, { type: "dismissed" });
    expect(await again).toBe(BOX_CLOSED);
  }
});

test("when his typing comes first, his is used and the mailed code is not", async () => {
  const f = setup([], undefined, 20);
  f.giveMail("school");
  f.setSteps([{ fields: ["code"] }, { fields: ["code"], text: "Checking." }]);
  const waiting = f.fill("school", { ask_him: { account: null } });
  const card = await f.waitCard();
  f.mail.onRead = () => void f.service.enter(card.id, "551902");
  f.mailTo("school", "482913");
  expect(await waiting).toStartWith("Chitti filled what he typed.");
  await Bun.sleep(60);
  expect(f.typed).toEqual([{ code: "551902" }]);
  expect(f.log.state().cards[card.id]).toMatchObject({ status: "answered", close: { by: "you" } });
});

test("while the box is open, two codes, another sender or an older mail leave it for him, and a password box never looks", async () => {
  for (const send of [
    (f: ReturnType<typeof setup>) => ["482913", "771204"].forEach((code) => void f.mailTo("school", code)),
    (f: ReturnType<typeof setup>) => f.mailTo("school", "482913", { sender: "x@cengage-login.com" }),
    (f: ReturnType<typeof setup>) => f.mailTo("school", "482913", { messageTimestamp: Date.now() - 60_000 }),
  ]) {
    const f = setup([], undefined, 20);
    f.giveMail("school");
    f.setSteps([{ fields: ["code"] }, null]);
    const waiting = f.fill("school", { ask_him: { account: null } });
    const card = await f.waitCard();
    send(f);
    await Bun.sleep(80);
    expect(f.mail.reads.length).toBeGreaterThan(0);
    expect(f.card()?.id).toBe(card.id);
    f.answer("school", card.id, { type: "dismissed" });
    expect(await waiting).toBe(BOX_CLOSED);
    const reads = f.mail.reads.length;
    await Bun.sleep(60);
    expect(f.mail.reads).toHaveLength(reads);
    expect(f.typed).toEqual([]);
  }
  const f = setup([], undefined, 20);
  f.giveMail("school");
  f.setSteps([{ fields: ["password"] }]);
  const waiting = f.fill("school", FOR_HIM);
  const card = await f.waitCard();
  await Bun.sleep(60);
  f.answer("school", card.id, { type: "dismissed" });
  await waiting;
  expect(f.mail.reads).toEqual([]);
});

test("a run his routine or a mail started may read the mailbox like one he started in chat", async () => {
  for (const origin of [
    { type: "routine", routineId: "nightly" },
    { type: "signal", kind: "gmail", signalId: "gmail:school:1", routineId: "watch" },
  ] as const) {
    const f = setup();
    f.giveMail("school");
    f.setSteps([{ fields: ["code"] }, null]);
    f.mailTo("school", "482913");
    expect(await f.fill("school", { origin })).toBe(MAILED);
    expect(f.typed).toEqual([{ code: "482913" }]);
  }
});

const HALDEN = "halden.fa.ocs.oraclecloud.com";
const byOracle = {
  sender: "halden.fa.sender@workflow.email.us-ashburn-1.ocs.oraclecloud.com",
  subject: "Confirm your identity",
};

test("another employer's form on the same system, or a late first call, never makes a waiting code look old", async () => {
  for (const looksAtTheOther of [true, false]) {
    const f = setup();
    f.giveMail("school");
    f.openPage(Date.now() - 45_000);
    f.setSteps([{ fields: ["code"], host: HALDEN }, null]);
    f.visit(`https://${HALDEN}/apply/email`);
    f.mailTo("school", "482913", { ...byOracle, messageTimestamp: Date.now() - 6_000 });
    if (looksAtTheOther) {
      f.tabs.all.push({ ...f.target, id: "other", url: "https://quill.fa.us2.oraclecloud.com/apply/email" });
      await f.run("school", { site: "quill.fa.us2.oraclecloud.com" });
    }
    await f.run("school", { site: HALDEN });
    expect(await f.fill("school", { site: HALDEN })).toBe(MAILED);
    expect(f.typed).toEqual([{ code: "482913" }]);
  }
});

const byGreenhouse = {
  sender: "Greenhouse <no-reply@us.greenhouse-mail.io>",
  subject: "Security code for your application to Halden",
};
const greenhouseWords = (code: string) =>
  `Copy and paste this code into the security code field on your application: ${code} After you enter the code, resubmit your application.`;

test("a Greenhouse form inside an employer's page takes Greenhouse's code; the employer's own field never does", async () => {
  const f = setup();
  f.giveMail("school");
  f.visit("https://careers.halden.example/apply");
  const frame = {
    fields: ["code"] as Field[],
    host: "job-boards.greenhouse.io",
    text: "Enter the 8-character code to confirm you're a human.",
    hints: { boxes: 8, maxLength: 1, title: "Job Application for Analyst at Halden" },
  };
  f.setSteps([frame, { ...frame, text: "Wrong code." }]);
  f.openPage(Date.now() - 58_000);
  const at = { ...byGreenhouse, messageTimestamp: Date.now() - 6_000 };
  f.mailTo("school", "", { ...at, messageText: greenhouseWords("aB3dE6gH") });
  expect(await f.fill("school", { site: "careers.halden.example" })).toContain("Wrong code.");
  expect(f.typed).toEqual([{ code: "aB3dE6gH" }]);
  expect(await f.fill("school", { site: "careers.halden.example" })).toEndWith(ANOTHER_CODE);
  const again = f.fill("school", { site: "careers.halden.example" });
  f.answer("school", (await f.waitCard()).id, { type: "dismissed" });
  await again;
  expect(f.typed).toHaveLength(1);

  const g = setup();
  g.giveMail("school");
  g.visit("https://careers.halden.example/apply");
  g.setSteps([{ ...frame, host: "careers.halden.example" }, null]);
  g.mailTo("school", "", { ...byGreenhouse, messageText: greenhouseWords("aB3dE6gH") });
  const waiting = g.fill("school", { site: "careers.halden.example" });
  g.answer("school", (await g.waitCard()).id, { type: "dismissed" });
  await waiting;
  expect(g.typed).toEqual([]);
});

test("a code behind a page of other mail from the same site is found, and two codes on two pages are still two", async () => {
  for (const second of [null, "771204"]) {
    const f = setup();
    f.giveMail("school");
    f.mail.perPage = 3;
    f.setSteps([{ fields: ["code"] }, null]);
    if (second) f.mailTo("school", second);
    for (let n = 0; n < 4; n++) f.mailTo("school", "", { subject: "Thanks for applying", messageText: "We got it." });
    f.mailTo("school", "482913");
    const waiting = f.fill();
    if (second) f.answer("school", (await f.waitCard()).id, { type: "dismissed" });
    expect(await waiting).toBe(second ? BOX_CLOSED : MAILED);
    expect(f.typed).toEqual(second ? [] : [{ code: "482913" }]);
  }
});

test("a look that finds no code says why to the bot's card and in one line of counts and sender domains", async () => {
  const f = setup();
  f.giveMail("school");
  f.setSteps([{ fields: ["code"] }]);
  f.mailTo("school", "482913", { sender: "Rowan Vale <rowan@mail.halden.example>" });
  f.mailTo("school", "", { subject: "Lunch", messageText: "See you at noon." });
  f.mailTo("school", "771204", { sender: "x@quill.example", messageTimestamp: Date.now() - 60_000 });
  const waiting = f.fill();
  const card = await f.waitCard();
  const why = "A code came from mail.halden.example, and Chitti can't tell that it belongs to this page.";
  expect(card.card).toMatchObject({ reason: `account.cengage.com wants a code. ${why}` });
  expect(await waiting).toBe(`${why} ${UNANSWERED}`);
  expect(f.reports.map((line) => line.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "<time>"))).toEqual([
    "<time> emailed_code bot=school host=account.cengage.com outcome=unexpected_sender page_opened=<time> wants=up to 8 read=3 without_code=1 unexpected=1(mail.halden.example:gmail_no_check+doesnt_name_page) too_early=1(quill.example)",
  ]);
  expect(f.reports.join() + f.written()).not.toMatch(/482913|771204|Rowan|Lunch/);
});

const passed = (domain: string) => ({
  payload: {
    headers: [{ name: "Authentication-Results", value: `mx.google.com; dkim=pass; dmarc=pass header.from=${domain}` }],
  },
});

const GMAIL_SAYS = (dmarc: string) => `mx.google.com; dkim=pass; dmarc=${dmarc}`;

test("OpensTheMail: when the list leaves out Gmail's check, Chitti opens the mail that holds a code to read it", async () => {
  const f = setup();
  f.giveMail("school");
  f.setSteps([{ fields: ["code"] }, null]);
  const outside = {
    messageId: "m-code",
    sender: "Codes <codes@mailer-nine.example>",
    messageText: "Your code for account.cengage.com is 482913.",
  };
  f.mailTo("school", "", outside);
  f.mailTo("school", "", { messageId: "m-lunch", subject: "Lunch", messageText: "See you at noon." });
  f.mail.verdicts["m-code"] = GMAIL_SAYS("pass");
  expect(await f.fill()).toBe(MAILED);
  expect(f.typed).toEqual([{ code: "482913" }]);
  expect(f.mail.opened).toEqual(["m-code"]);
});

test("OpensTheMail: a code that says it's from the site but fails Gmail's check is never typed", async () => {
  const f = setup();
  f.giveMail("school");
  f.setSteps([{ fields: ["code"] }]);
  f.mailTo("school", "482913", { messageId: "m-forged" });
  f.mail.verdicts["m-forged"] = GMAIL_SAYS("fail");
  const waiting = f.fill();
  f.answer("school", (await f.waitCard()).id, { type: "dismissed" });
  await waiting;
  expect(f.typed).toEqual([]);
});

test("an unknown sender whose mail names only this page is used once a second look still shows one code", async () => {
  const outside = {
    sender: "Codes <codes@mailer-nine.example>",
    messageText: "Your code for account.cengage.com is 482913.",
    ...passed("mailer-nine.example"),
  };
  const f = setup();
  f.giveMail("school");
  f.setSteps([{ fields: ["code"] }, null]);
  f.mailTo("school", "", outside);
  expect(await f.fill()).toBe(MAILED);
  expect(f.mail.reads).toHaveLength(2);
  expect(f.typed).toEqual([{ code: "482913" }]);

  const g = setup();
  g.giveMail("school");
  g.setSteps([{ fields: ["code"] }, null]);
  g.mailTo("school", "", outside);
  let looks = 0;
  g.mail.onRead = () => {
    if (++looks === 1) g.mailTo("school", "771204");
  };
  expect(await g.fill()).toBe(MAILED);
  expect(g.typed).toEqual([{ code: "771204" }]);
});

test("an expired code sends the bot to the page's new-code button once, then he gets the box", async () => {
  const f = setup();
  f.giveMail("school");
  f.setSteps([{ fields: ["code"], text: "Enter the code. Send New Code" }, null]);
  f.openPage(Date.now() - 60 * 60_000);
  f.mailTo("school", "482913", { messageTimestamp: Date.now() - 61 * 60_000 });
  const why = "The code from cengage.com is older than this step, so it has probably expired.";
  expect(await f.fill()).toBe(
    `${why} Press "Send New Code" on the page once, then call sign_in again with the code field.`,
  );
  expect(f.card()).toBeUndefined();
  const again = f.fill();
  const card = await f.waitCard();
  expect(card.card).toMatchObject({ reason: `account.cengage.com wants a code. ${why}` });
  f.answer("school", card.id, { type: "dismissed" });
  await again;
  expect(f.typed).toEqual([]);

  const g = setup();
  g.giveMail("school");
  g.setSteps([{ fields: ["code"], text: "Enter the code. Send New Code" }, null]);
  g.openPage(Date.now() - 60 * 60_000);
  g.mailTo("school", "482913", { messageTimestamp: Date.now() - 61 * 60_000 });
  await g.fill();
  g.mailTo("school", "551902");
  expect(await g.fill()).toBe(MAILED);
  expect(g.typed).toEqual([{ code: "551902" }]);
});

const GREENHOUSE_STEP = {
  fields: ["code"] as Field[],
  host: "job-boards.eu.greenhouse.io",
  text: "Enter the 8-character code to confirm you're a human.",
  hints: { boxes: 8, maxLength: 1, title: "Job Application for Analyst at Halden" },
};

function parkedForm(minutesOpen: number) {
  const f = setup([], undefined, 20);
  f.giveMail("school");
  f.visit("https://job-boards.eu.greenhouse.io/halden/jobs/4481");
  f.setSteps([GREENHOUSE_STEP, { ...GREENHOUSE_STEP, text: "That code is wrong." }]);
  const opened = Date.now() - minutesOpen * 60_000;
  f.openPage(opened);
  const site = "job-boards.eu.greenhouse.io";
  const mailAt = (minute: number, code: string) =>
    f.mailTo("school", "", {
      ...byGreenhouse,
      messageTimestamp: opened + minute * 60_000,
      messageText: greenhouseWords(code),
    });
  return { ...f, mailAt, site };
}

test("a form left open two hours gets the code its site mailed after six minutes, once, with no card", async () => {
  const f = parkedForm(120);
  for (let n = 0; n < 60; n++)
    f.mailTo("school", "", { subject: "News", messageText: "Hello.", messageTimestamp: Date.now() - 60 * 60_000 });
  f.mailAt(6, "aB3dE6gH");
  f.mail.perPage = 10;
  expect(await f.fill("school", { site: f.site })).toContain("That code is wrong.");
  expect(f.typed).toEqual([{ code: "aB3dE6gH" }]);
  expect(f.card()).toBeUndefined();
  expect(await f.fill("school", { site: f.site })).toBe(
    `The code from us.greenhouse-mail.io is older than this step, so it has probably expired. ${ANOTHER_CODE}`,
  );
  expect(f.typed).toHaveLength(1);
  f.mailTo("school", "", { ...byGreenhouse, messageText: greenhouseWords("kL5mN7pQ") });
  f.setSteps([GREENHOUSE_STEP, null]);
  expect(await f.fill("school", { site: f.site })).toBe(MAILED);
  expect(f.typed).toEqual([{ code: "aB3dE6gH" }, { code: "kL5mN7pQ" }]);
  expect(f.written()).not.toMatch(/aB3dE6gH|kL5mN7pQ/);
});

test("work on another form of the same site, or a code typed there, leaves the parked form's code good", async () => {
  const f = parkedForm(120);
  f.mailAt(6, "aB3dE6gH");
  f.tabs.all.push({ ...f.target, id: "other", url: "https://job-boards.eu.greenhouse.io/quill/jobs/77" });
  await f.run("school", { site: "https://job-boards.eu.greenhouse.io/quill/jobs/77" });
  await f.run("school", { site: "https://job-boards.eu.greenhouse.io/halden/jobs/4481" });
  expect(await f.fill("school", { site: f.site })).toContain("That code is wrong.");
  expect(f.typed).toEqual([{ code: "aB3dE6gH" }]);
  f.mailAt(4, "rS4tU6vW");
  f.target.id = "second";
  f.tabs.shown = "second";
  f.setSteps([GREENHOUSE_STEP, null]);
  expect(await f.fill("school", { site: f.site })).toBe(MAILED);
  expect(f.typed).toEqual([{ code: "aB3dE6gH" }, { code: "rS4tU6vW" }]);
});

test("an expired code on a page with no new-code button is the bot's to ask for again once a form, then his", async () => {
  const f = parkedForm(120);
  expect(await f.fill("school", { site: f.site })).toBe(
    `The code this page asked for has probably expired. ${ANOTHER_CODE}`,
  );
  expect(f.card()).toBeUndefined();
  const page = "job-boards.eu.greenhouse.io/halden/jobs/4481";
  expect(f.service.takeSendAgain("school", page)).toEqual(expect.any(Number));
  expect(f.service.takeSendAgain("school", page)).toBeNull();
  const again = f.fill("school", { site: f.site });
  f.answer("school", (await f.waitCard()).id, { type: "dismissed" });
  expect(await again).toBe(BOX_CLOSED);
  expect(f.service.takeSendAgain("school", page)).toBeNull();
  expect(f.typed).toEqual([]);
  expect(f.reports.every((line) => /outcome=expired page_opened=\S+ /.test(line))).toBe(true);
  const said = Date.parse(/page_opened=(\S+)/.exec(f.reports[0]!)![1]!);
  expect(Math.round((Date.now() - said) / 60_000)).toBe(120);
});

test("a page left open longer than a code lasts asks for a new code, even with its old mail long gone", async () => {
  const f = setup();
  f.giveMail("school");
  f.setSteps([{ fields: ["code"], text: "Enter the code. Send New Code" }, null]);
  f.openPage(Date.now() - 3 * 60 * 60_000);
  expect(await f.fill()).toBe(
    'The code this page asked for has probably expired. Press "Send New Code" on the page once, then call sign_in again with the code field.',
  );
  f.mailTo("school", "551902");
  expect(await f.fill()).toBe(MAILED);
  expect(f.card()).toBeUndefined();
});

test("the page's own words pick the mailbox, and a mailbox he didn't connect goes to him with the reason", async () => {
  const text = "The code was sent to rowan.vale+jobs@gmail.com.";
  const f = setup();
  f.giveMail("school", "personal");
  f.mail.addresses = { school: "rv@halden.example", personal: "RowanVale@gmail.com" };
  f.setSteps([{ fields: ["code"], text }, null]);
  f.mailTo("school", "771204");
  f.mailTo("personal", "482913");
  expect(await f.fill()).toBe(MAILED);
  expect(new Set(f.mail.reads)).toEqual(new Set(["gmail/personal/GMAIL_FETCH_EMAILS"]));
  expect(f.typed).toEqual([{ code: "482913" }]);

  const g = setup();
  g.giveMail("school");
  g.mail.addresses = { school: "rv@halden.example" };
  g.setSteps([{ fields: ["code"], text }, null]);
  g.mailTo("school", "771204");
  const waiting = g.fill();
  const card = await g.waitCard();
  expect(card.card).toMatchObject({
    reason:
      "account.cengage.com wants a code. The page sent the code to rowan.vale+jobs@gmail.com, and this bot can't read that mailbox.",
  });
  g.answer("school", card.id, { type: "dismissed" });
  await waiting;
  expect(g.mail.reads).toEqual([]);
  expect(g.typed).toEqual([]);
});

test("split boxes take only a whole code from him, and a page that drops part of one gets nothing sent", async () => {
  const f = setup();
  f.setSteps([{ fields: ["code"], hints: { boxes: 6, maxLength: 1 } }, null]);
  const waiting = f.fill("school", { ask_him: { account: null } });
  const { id } = await f.waitCard();
  expect(await f.service.enter(id, "48291")).toEqual({
    ok: false,
    error: "This page takes 6 characters.",
  });
  expect(f.card()?.id).toBe(id);
  expect(f.typed).toEqual([]);
  expect(await f.service.enter(id, "482 913")).toEqual({ ok: true });
  expect(await waiting).toStartWith("Chitti filled what he typed");

  const g = setup();
  g.giveMail("school");
  g.setSteps([{ fields: ["code"], result: "not held" }]);
  g.mailTo("school", "482913");
  expect(await g.fill()).toStartWith("The page didn't keep the whole code, so Chitti sent nothing.");
  g.setSteps([{ fields: ["code"] }, null]);
  expect(await g.fill()).toBe(MAILED);
  expect(g.typed).toEqual([{ code: "482913" }, { code: "482913" }]);
});

test("a code box with other work waiting returns at once, and the mailed code goes into its own tab while the bot works", async () => {
  const f = setup([], undefined, 20);
  f.giveMail("school");
  f.setSteps([{ fields: ["code"] }, null]);
  const started = Date.now();
  const reply = await f.fill("school", { ask_him: { account: null }, waiting: ["Halden"] });
  expect(Date.now() - started).toBeLessThan(500);
  expect(reply).toBe(
    "The private box is in the chat. Chitti types the code itself when he enters it or its mail comes, and what the page says then arrives as a new message, also while you work. Leave that tab open and alone, and go on now with everything that doesn't wait for it, up to sending it. If only waiting, reply exactly [quiet].",
  );
  const card = await f.waitCard();
  expect(card).toMatchObject({ card: { tab: "tab", box: { kind: "code" } }, waiter: { waiting: ["Halden"] } });
  expect(f.log.state().leases[browserResource("school")]?.holder ?? null).toBeNull();
  expect(await f.run()).toBe(
    "The form in that tab already waits for its code in a private box. Leave it alone: what happens arrives as a new message. For another form, pass its full address.",
  );
  f.tabs.all.push({ ...f.target, id: "other", url: "https://account.cengage.com/other" });
  expect(await f.run()).toStartWith(SIGNED_IN);
  f.mailTo("school", "482913");
  await f.until(() => f.heard().length > 0);
  expect(f.typed).toEqual([{ code: "482913" }]);
  expect(f.log.state().cards[card.id]).toMatchObject({ status: "withdrawn", close: { by: "chitti" } });
  expect(f.heard()).toEqual([
    {
      answerId: `card:${card.id}`,
      text: `The private box for Halden is done. Finish it now, in the tab you left open.\n${MAILED}`,
    },
  ]);
  expect(f.woken).toEqual(["school"]);
  expect(f.written()).not.toContain("482913");
  const reads = f.mail.reads.length;
  await Bun.sleep(60);
  expect(f.mail.reads).toHaveLength(reads);
  expect(await f.service.enter(card.id, "551902")).toEqual(NOT_WAITING);
});

test("what he types in a waiting box goes in once, a page that changed says so, and Not now ends it", async () => {
  for (const [change, ok, said] of [
    [() => {}, true, "The private box for Halden and Quill is done. Finish them now, in the tab you left open.\n"],
    [
      (f: ReturnType<typeof setup>) => f.refresh(),
      false,
      "The private box for Halden and Quill closed, and nothing was sent.\nThe page changed, so nothing was filled.",
    ],
    [
      (f: ReturnType<typeof setup>) => void f.tabs.all.pop(),
      false,
      "The private box for Halden and Quill closed, and nothing was sent.\nThe tab with this form is gone.",
    ],
  ] as const) {
    const f = setup();
    f.setSteps([{ fields: ["code"] }, null]);
    await f.fill("school", { ask_him: { account: null }, waiting: ["Halden", "Quill"] });
    const { id } = await f.waitCard();
    change(f);
    expect((await f.service.enter(id, "551902")).ok).toBe(ok);
    expect(f.typed).toEqual(ok ? [{ code: "551902" }] : []);
    expect(f.heard()).toHaveLength(1);
    expect(f.heard()[0]!.text).toStartWith(said);
  }
  const f = setup([], undefined, 20);
  f.giveMail("school");
  f.setSteps([{ fields: ["code"] }, null]);
  await f.fill("school", { ask_him: { account: null }, waiting: ["Halden"] });
  f.answer("school", (await f.waitCard()).id, { type: "dismissed" });
  await Bun.sleep(30);
  const reads = f.mail.reads.length;
  await Bun.sleep(60);
  expect(f.mail.reads).toHaveLength(reads);
  f.mailTo("school", "482913");
  await Bun.sleep(80);
  expect(f.typed).toEqual([]);
  expect(f.heard()).toHaveLength(1);
  expect(f.heard()[0]!.text).toContain("closed the card without doing the step");
});

test("a waiting box takes one code when two come at once, also while the bot signs in on another tab of that site", async () => {
  const f = setup();
  f.setSteps([{ fields: ["code"] }, null]);
  await f.fill("school", { ask_him: { account: null }, waiting: ["Halden"] });
  const { id } = await f.waitCard();
  f.tabs.all.push({ ...f.target, id: "other", url: "https://account.cengage.com/other" });
  const [other, first, second] = await Promise.all([
    f.run(),
    f.service.enter(id, "551902"),
    f.service.enter(id, "661903"),
  ]);
  expect(other).toStartWith(SIGNED_IN);
  expect(first).toEqual({ ok: true });
  expect(second).toEqual(NOT_WAITING);
  expect(f.typed).toEqual([{ code: "551902" }]);
  expect(f.heard()).toHaveLength(1);
});

test("a waiting box that can't confirm its typing never says that nothing was sent", async () => {
  const f = setup();
  f.setSteps([{ fields: ["code"], breaks: true }]);
  await f.fill("school", { ask_him: { account: null }, waiting: ["Halden"] });
  const { id } = await f.waitCard();
  expect(await f.service.enter(id, "551902")).toEqual({ ok: false, error: "Couldn't tell if it was typed." });
  expect(f.heard().map(({ text }) => text)).toEqual([
    "The private box for Halden closed, and Chitti can't tell whether it went through.\nfailed: Could not confirm the sign-in step. Look at the page before trying again. It may already have gone through.",
  ]);
});

test("a waiting box types nothing for a stopped bot, or while he has its screen for something else", async () => {
  const f = setup();
  f.setSteps([{ fields: ["code"] }, null]);
  await f.fill("school", { ask_him: { account: null }, waiting: ["Halden"] });
  const { id } = await f.waitCard();
  const paused = (value: boolean) => f.log.append({ type: "bot.updated", botId: "school", patch: { paused: value } });
  paused(true);
  expect(await f.service.enter(id, "551902")).toEqual({
    ok: false,
    error: "This bot is stopped. Start it again first.",
  });
  paused(false);
  f.log.append({ type: "lease.changed", resource: browserResource("school"), holder: "human", epoch: 7 });
  expect(await f.service.enter(id, "551902")).toEqual({ ok: false, error: "Give the screen back first." });
  expect(f.typed).toEqual([]);
  expect(f.log.state().cards[id]!.status).toBe("open");
  f.log.append({ type: "lease.changed", resource: browserResource("school"), holder: null, epoch: 8 });
  expect(await f.service.enter(id, "551902")).toEqual({ ok: true });
});

serialTest("a box that waits longer than ten minutes looks every two minutes, only at mail about a code", async () => {
  const f = setup([], undefined, 10);
  f.giveMail("school");
  f.setSteps([{ fields: ["code"] }, null]);
  await f.fill("school", { ask_him: { account: null }, waiting: ["Halden"] });
  await f.waitCard();
  const query = () => (f.mail.args as { query: string }).query;
  await f.until(() => f.mail.reads.length > 0);
  expect(query()).not.toContain("{code codes");
  try {
    setSystemTime(Date.now() + 11 * 60_000);
    await f.until(() => query().includes("{code codes"));
    const reads = f.mail.reads.length;
    await Bun.sleep(80);
    expect(f.mail.reads.length).toBeLessThanOrEqual(reads + 1);
  } finally {
    setSystemTime();
  }
});

test("a waiting box types nothing while he has the screen, and giving it back sends the bot to look at that tab", async () => {
  const f = setup([], undefined, 20);
  f.giveMail("school");
  f.setSteps([{ fields: ["code"] }, null]);
  await f.fill("school", { ask_him: { account: null }, waiting: ["Halden"] });
  const { id } = await f.waitCard();
  f.take();
  expect(await f.service.enter(id, "551902")).toEqual(NOT_WAITING);
  f.mailTo("school", "482913");
  await Bun.sleep(100);
  expect(f.typed).toEqual([]);
  expect(f.log.state().cards[id]!.status).toBe("open");
  f.give();
  await Bun.sleep(60);
  expect(f.typed).toEqual([]);
  expect(f.heard().map(({ text }) => text)).toEqual([
    expect.stringMatching(
      /^Kausthubh took over for 5 seconds\. Look at the screen, .* This was for Halden: finish it now\.$/,
    ),
  ]);
  expect(await f.fill()).toBe(MAILED);
});

test("a restart's tidy-up leaves a box that a call still waits on", async () => {
  const f = setup();
  f.setSteps([{ fields: ["code"] }, null]);
  const waiting = f.fill("school", { ask_him: { account: null } });
  const { id } = await f.waitCard();
  f.service.closeLeftBoxes();
  expect(f.log.state().cards[id]!.status).toBe("open");
  expect(await f.service.enter(id, "551902")).toEqual({ ok: true });
  expect(await waiting).toStartWith("Chitti filled what he typed");
});

test("a restart leaves a waiting box he has taken over, and giving it back tells the bot once", async () => {
  const f = setup();
  f.setSteps([{ fields: ["code"] }, null]);
  await f.fill("school", { ask_him: { account: null }, waiting: ["Halden"] });
  const { id } = await f.waitCard();
  f.take();
  f.service.closeLeftBoxes();
  expect(f.log.state().cards[id]!.status).toBe("open");
  expect(f.heard()).toEqual([]);
  f.give();
  expect(f.log.state().cards[id]!.status).not.toBe("open");
  expect(f.heard()).toHaveLength(1);
});

test("a restart closes a waiting box and tells the bot to look and ask again", async () => {
  const f = setup();
  f.setSteps([{ fields: ["code"] }, null]);
  await f.fill("school", { ask_him: { account: null }, waiting: ["Halden"] });
  const { id } = await f.waitCard();
  f.service.closeLeftBoxes();
  expect(f.woken).toEqual(["school"]);
  expect(f.log.state().cards[id]).toMatchObject({ status: "withdrawn", close: { why: "restart" } });
  expect(f.heard().map(({ text }) => text)).toEqual([
    "Chitti restarted, so the private box for Halden closed. Look at that tab. If it still wants the code, call sign_in again with the code field and waiting.",
  ]);
  expect(await f.service.enter(id, "551902")).toEqual(NOT_WAITING);
});

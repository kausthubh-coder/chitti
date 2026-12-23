import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CardAnswer } from "@chitti/core/protocol";
import { loginAccessFor } from "@chitti/core/rules.logic";
import { testPermissions } from "../approvals/testPermissions.ts";
import { createCards } from "../cards/cards.ts";
import { decide } from "../commands/commands.logic.ts";
import type { Accounts } from "../connections/accounts.ts";
import { openEventLog } from "../events/eventLog.ts";
import { createLeases } from "../leases/leases.ts";
import type { ChittiChrome } from "./chittiChrome.ts";
import { type FakeLogin, fakeOp, fakeToken } from "./fakeOp.ts";
import { loginTools } from "./loginTools.ts";
import type { PasskeyStore } from "./passkeys.ts";
import { type OpCommand, onePassword, opProblem } from "./vault.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const clean of cleanups.splice(0)) clean();
});

type Name = "username" | "password" | "repeat" | "code" | "submit";
type Page = { url: string; fields: Name[]; text?: string; max?: number; checkFrame?: boolean };
type Typed = Partial<Record<Exclude<Name, "submit">, string>> & { pressed: boolean };

const EMAIL = "rowan@example.test";
const HALDEN = "https://halden.wd5.myworkdayjobs.com/careers/login";
const QUILL = "https://quill.wd1.myworkdayjobs.com/careers/login";
const FORM: Name[] = ["username", "password", "repeat", "submit"];
const DONE = `Chitti filled the new login for ${EMAIL}, saved in his 1Password and the sign-in form is gone.`;
const NEXT = `Chitti filled the new login for ${EMAIL}, saved in his 1Password. This is on the page now.`;
const signUpAt = (url: string, extra: Partial<Page> = {}): Page => ({ url, fields: FORM, ...extra });
const savedAt = (host: string): FakeLogin => ({
  id: `saved-${host}`,
  title: host,
  url: `https://${host}`,
  username: EMAIL,
  password: "from-before",
});

function setup({ logins = [], mailbox = EMAIL }: { logins?: FakeLogin[]; mailbox?: string | null } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "chitti-create-account-"));
  const log = openEventLog(join(dir, "events.sqlite"));
  const abort = new AbortController();
  cleanups.push(() => {
    abort.abort();
    log.close();
    rmSync(dir, { recursive: true, force: true });
  });
  log.commit("bot", (s) => decide(s, { type: "bot.create", id: "jobs", job: "", apps: [] }, 1, () => "jobs"));
  let page: Page = signUpAt(HALDEN);
  let after: (typed: Typed) => Page = () => ({ ...page, fields: [] });
  let loader = 1;
  let history: string[] = [];
  const typed: Typed[] = [];
  const order: string[] = [];
  const cdp = {
    close() {},
    on: () => () => {},
    async send(method: string, params: Record<string, unknown>) {
      const { url, fields, text = "", max = -1, checkFrame = false } = page;
      const { host } = new URL(url);
      switch (method) {
        case "Runtime.evaluate": {
          const expression = String(params.expression);
          if (expression === "performance.timeOrigin") return { result: { value: Date.now() } };
          return {
            result: { value: expression === "document.readyState" ? "complete" : { frame: checkFrame, words: text } },
          };
        }
        case "Page.getFrameTree":
          return { frameTree: { frame: { loaderId: `document${loader}`.slice(-8) } } };
        case "Page.getNavigationHistory":
          return { currentIndex: history.length, entries: [...history, url].map((visited) => ({ url: visited })) };
        case "DOM.getDocument":
          return {
            root: {
              nodeName: "HTML",
              children: fields.map((name, at) => ({
                backendNodeId: loader * 10 + at,
                nodeName: name === "submit" ? "BUTTON" : "INPUT",
              })),
            },
          };
        case "DOM.resolveNode": {
          const name = fields[(params.backendNodeId as number) - loader * 10];
          if (!name) throw new Error("No node with given id found");
          return { object: { objectId: name } };
        }
        case "Runtime.callFunctionOn": {
          const code = String(params.functionDeclaration);
          const name = params.objectId as Name;
          const fills = code.includes("dispatchEvent");
          if (!fills && code.includes("isConnected")) return { result: { value: { host, address: url } } };
          if (code.includes("minLength")) return { result: { value: { text, min: -1, max } } };
          if (!fills) {
            const button = name === "submit";
            const type = button ? "button" : name === "password" || name === "repeat" ? "password" : "text";
            const kind = button ? "button" : "field";
            return {
              result: { value: { host, kind, type, label: button ? "Create Account" : name, text, value: "" } },
            };
          }
          const [, values, username, password, repeat, codeField, submit] = params.arguments as {
            value?: Record<string, string>;
            objectId?: string;
          }[];
          const given = values!.value!;
          const now: Typed = {
            ...(username?.objectId ? { username: given.username } : {}),
            ...(password?.objectId ? { password: given.password } : {}),
            ...(repeat?.objectId ? { repeat: given.password } : {}),
            ...(codeField?.objectId ? { code: given.code } : {}),
            pressed: Boolean(submit?.objectId),
          };
          typed.push(now);
          order.push("typed");
          if (!now.pressed) return { result: { value: "filled" } };
          page = after(now);
          loader++;
          return { result: { value: "submitted" } };
        }
      }
      return {};
    },
  };
  const target = () => ({ id: "tab", type: "page", url: page.url, title: "", webSocketDebuggerUrl: "" });
  const chrome = {
    pages: async () => [target()],
    activePage: async (pages: object[]) => pages[0],
    connect: async (_target: object, _signal: AbortSignal, check: () => void) => ({
      ...cdp,
      send: async (method: string, params: Record<string, unknown>) => {
        check();
        return cdp.send(method, params);
      },
    }),
  } as unknown as ChittiChrome;
  const op = fakeOp(logins);
  const vault = { onCreate: null as null | ((create: () => Promise<string>) => Promise<string>) };
  const command: OpCommand = async (args, token, input) => {
    if (args[1] !== "create") return op.command(args, token, input);
    order.push("saved");
    const create = () => op.command(args, token, input);
    return vault.onCreate ? vault.onCreate(create) : create();
  };
  const start = () => {
    const cards = createCards(log, () => crypto.randomUUID(), 1000);
    const { tools } = loginTools({
      leases: createLeases(log),
      chromeFor: async () => chrome,
      vault: onePassword(fakeToken(), command),
      passkeys: { attach: async () => {}, sites: async () => [] } as unknown as PasskeyStore,
      log,
      cards,
      permissions: testPermissions(log),
      accounts: {
        connections: async () => (mailbox ? [{ identityLabel: mailbox }] : []),
      } as unknown as Accounts,
      emailedCode: async () => null,
    });
    return (name: string) => tools.find((tool) => tool.name === name)!;
  };
  let tool = start();
  const refs = () =>
    Object.fromEntries(page.fields.map((name, at) => [name, `${`document${loader}`.slice(-8)}-${loader * 10 + at}`]));
  const run = (name: string, input: object) => {
    const found = tool(name);
    return found.run(found.input.parse(input), { botId: "jobs", signal: abort.signal });
  };
  const create = (extra: object = {}) => {
    const { username, password, repeat, submit } = refs();
    const fields = { email: username, password, repeat, submit };
    return run("create_account", { site: page.url, email: EMAIL, fields, ...extra });
  };
  const openCard = () => Object.values(log.state().cards).find(({ status }) => status === "open");
  return {
    log,
    op,
    typed,
    order,
    vault,
    create,
    list: () => run("create_account", { site: page.url, email: EMAIL }),
    signIn: () => {
      const { username, password, submit } = refs();
      return run("sign_in", { site: page.url, fields: { username, password, submit } });
    },
    show: (next: Page, visited: string[] = []) => {
      page = next;
      history = visited;
      loader++;
    },
    leadsTo: (next: typeof after) => {
      after = next;
    },
    restart: () => {
      tool = start();
    },
    screen: (jobAccounts: boolean) =>
      log.append({
        type: "bot.updated",
        botId: "jobs",
        patch: {
          screenAccess: { browser: true, mac: true, downloads: "ask", ...(jobAccounts ? {} : { jobAccounts: false }) },
        },
      }),
    openCard,
    answers: async (answer: CardAnswer) => {
      for (let wait = 0; wait < 200 && !openCard(); wait++) await Bun.sleep(2);
      const card = openCard()!;
      log.commit(crypto.randomUUID(), (s) =>
        decide(s, { type: "card.answer", botId: "jobs", itemId: card.id, answer }, Date.now(), () =>
          crypto.randomUUID(),
        ),
      );
      return card.card;
    },
    written: () =>
      readdirSync(dir)
        .map((name) => readFileSync(join(dir, name), "latin1"))
        .join(),
  };
}

test("on a job site Chitti saves a new password first, then types it twice and presses the button, with no card", async () => {
  const f = setup();
  f.show(signUpAt(HALDEN, { text: "Password must be 8 to 12 characters with a symbol (# or $)." }));
  const listed = await f.list();
  expect(listed).toContain('password "repeat"');
  expect([f.typed, f.op.logins]).toEqual([[], []]);
  const result = await f.create();
  expect(result).toStartWith(DONE);
  expect(f.order).toEqual(["saved", "typed"]);
  const [saved] = f.op.logins;
  expect(saved).toEqual({
    id: "fake-1",
    title: "halden.wd5.myworkdayjobs.com",
    url: "https://halden.wd5.myworkdayjobs.com",
    username: EMAIL,
    password: expect.stringMatching(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[#$])[a-zA-Z\d#$]{12}$/),
    vault: "agent",
  });
  const { password } = saved!;
  expect(f.typed).toEqual([{ username: EMAIL, password, repeat: password, pressed: true }]);
  expect(f.log.state().cards).toEqual({});
  expect(loginAccessFor(f.log.state(), "jobs", "fake-1")).toBe("allow");
  expect(f.op.calls.flat().join(" ")).not.toContain(password);
  expect(listed + result + f.written()).not.toContain(password);
});

test("when 1Password won't save, nothing is typed, no account is made and one plain sentence says what to do", async () => {
  const f = setup();
  f.vault.onCreate = async () => {
    throw opProblem("[ERROR] (403) Forbidden: You do not have permission to perform this action");
  };
  expect(await f.create()).toBe(
    "Chitti can't save new logins because its 1Password token can only read them. On the Passwords page, connect a new token with Write items turned on. No account was made and nothing was typed. Tell him that in one line, and go on with everything else.",
  );
  expect([f.typed, f.op.logins, f.log.state().signUps]).toEqual([[], [], {}]);
  f.vault.onCreate = null;
  expect(await f.create()).toStartWith(DONE);
  expect(f.op.logins).toHaveLength(1);
});

test("when the site refuses, the next try types the same saved login, also after a restart", async () => {
  const f = setup();
  f.leadsTo(() => signUpAt(HALDEN, { text: "Tick the box to accept the terms." }));
  const refused = await f.create();
  expect(refused).toStartWith(NEXT);
  expect(refused).toContain("Tick the box to accept the terms.");
  f.restart();
  f.leadsTo(() => ({ url: HALDEN, fields: [] }));
  expect(await f.create()).toStartWith(DONE);
  expect(f.op.logins).toHaveLength(1);
  expect(f.typed.map(({ password }) => password)).toEqual(Array(2).fill(f.op.logins[0]!.password));
});

test("a save that 1Password finished but never confirmed is found again, not made twice", async () => {
  const f = setup();
  f.vault.onCreate = async (create) => {
    await create();
    throw opProblem("timed out");
  };
  expect(await f.create()).toStartWith("Chitti couldn't reach 1Password. No account was made and nothing was typed.");
  expect(f.typed).toEqual([]);
  f.vault.onCreate = null;
  expect(await f.create()).toStartWith(DONE);
  expect(f.op.logins).toHaveLength(1);
  expect(f.typed[0]!.password).toBe(f.op.logins[0]!.password);
});

test("a saved login for that employer means sign in, and another employer on the same system gets its own", async () => {
  const f = setup({ logins: [savedAt("halden.wd5.myworkdayjobs.com")] });
  expect(await f.create()).toBe(
    "Nothing was typed: a login for halden.wd5.myworkdayjobs.com is already saved. Open the site's sign-in form and call sign_in; don't make a second account.",
  );
  expect([f.typed, f.op.logins.length]).toEqual([[], 1]);
  f.log.append({ type: "login.access", botId: "jobs", login: "saved-halden.wd5.myworkdayjobs.com", access: "allow" });
  f.show({ url: QUILL, fields: ["username", "password", "submit"] });
  expect(await f.signIn()).toStartWith("No saved login for quill.wd1.myworkdayjobs.com.");
  expect(f.typed).toEqual([]);
  f.show(signUpAt(QUILL));
  expect(await f.create()).toStartWith(DONE);
  expect(f.op.logins.map(({ title }) => title)).toEqual([
    "halden.wd5.myworkdayjobs.com",
    "quill.wd1.myworkdayjobs.com",
  ]);
  expect(await f.create({ fields: undefined })).toStartWith("No form on quill.wd1.myworkdayjobs.com yet.");
  f.show(signUpAt(QUILL));
  expect(await f.create()).toStartWith("Nothing was typed: a login for quill.wd1.myworkdayjobs.com is already saved.");
});

test("employers that share one address are kept apart by the employer the page's address names", async () => {
  const f = setup();
  const at = (company: string) => `https://career5.successfactors.eu/career?company=${company}`;
  const bare = "https://career5.successfactors.eu/portalcareer";
  f.show(signUpAt(bare));
  expect(await f.create()).toStartWith("Nothing was typed: many employers share this address");
  f.show(signUpAt(bare), [at("Halden")]);
  expect(await f.create()).toStartWith(DONE);
  f.show(signUpAt(at("Quill")));
  expect(await f.create()).toStartWith(DONE);
  expect(f.op.logins.map(({ title, url }) => [title, url])).toEqual([
    ["halden on career5.successfactors.eu", at("halden")],
    ["quill on career5.successfactors.eu", at("quill")],
  ]);
  f.show({ url: at("Quill"), fields: ["username", "password", "submit"] });
  f.leadsTo(() => ({ url: at("Quill"), fields: [] }));
  expect(await f.signIn()).toStartWith(`Chitti filled the saved login for ${EMAIL}`);
  expect(f.typed.at(-1)!.password).toBe(f.op.logins[1]!.password);
});

test("with the switch off he is asked for each account, and a no types and saves nothing", async () => {
  const f = setup();
  f.screen(false);
  const refused = f.create({ reason: "Apply to Halden for Rowan." });
  expect(await f.answers({ type: "decline" })).toMatchObject({
    type: "approval",
    title: "Create an account on halden.wd5.myworkdayjobs.com?",
    rows: [
      ["Email", EMAIL],
      ["Password", "Chitti makes it and saves it in your 1Password"],
    ],
    goal: "Apply to Halden for Rowan.",
  });
  expect(await refused).toStartWith("Kausthubh said no to a new account here.");
  expect(await f.create()).toStartWith("Kausthubh said no to a new account here.");
  expect([f.typed, f.op.logins]).toEqual([[], []]);
  f.show(signUpAt(QUILL));
  const made = f.create();
  await f.answers({ type: "approve" });
  expect(await made).toStartWith(DONE);
  expect(f.op.logins).toHaveLength(1);
});

test("any other site asks him, whatever its page says about itself", async () => {
  const f = setup();
  f.show(signUpAt("https://shop.example/signup", { text: "Workday job application site myworkdayjobs.com" }));
  const asked = f.create();
  await f.answers({ type: "approve" });
  expect(await asked).toStartWith(DONE);
  f.show(signUpAt("https://other.example/signup"));
  const again = f.create();
  await f.answers({ type: "decline" });
  expect(await again).toStartWith("Kausthubh said no to a new account here.");
  expect(f.op.logins.map(({ title }) => title)).toEqual(["shop.example"]);
});

test("an email address that isn't known to be his needs his yes", async () => {
  const f = setup({ mailbox: null });
  const asked = f.create();
  await f.answers({ type: "decline" });
  await asked;
  expect(f.op.logins).toEqual([]);
});

test("turning the switch off while the password is being saved stops it before anything is typed", async () => {
  const f = setup();
  f.vault.onCreate = async (create) => {
    const made = await create();
    f.screen(false);
    return made;
  };
  expect(await f.create()).toBe("Login permission declined.");
  expect(f.typed).toEqual([]);
});

test("a bot check on the form is left for him: the login is saved and typed, and the button isn't pressed", async () => {
  for (const check of [{ checkFrame: true }, { text: "I'm not a robot" }]) {
    const f = setup();
    f.show(signUpAt(HALDEN, check));
    const result = await f.create();
    expect(result).toStartWith(`Chitti saved the new login for ${EMAIL} and typed it, but didn't press the button.`);
    expect(result).toContain("Call need_you for this tab with waiting");
    const { password } = f.op.logins[0]!;
    expect(f.typed).toEqual([{ username: EMAIL, password, repeat: password, pressed: false }]);
    expect(result).not.toContain(password);
  }
});

test("a page that is only a bot check gets the hand-off and nothing else", async () => {
  for (const check of [{ checkFrame: true }, { text: "Security Check" }]) {
    const f = setup();
    f.show({ url: HALDEN, fields: [], ...check });
    expect(await f.list()).toStartWith("This page has a bot check, and only he may pass one");
    expect([f.typed, f.op.logins]).toEqual([[], []]);
  }
});

test("a sign-in the site rejects opens the sign-up again with the same login", async () => {
  const f = setup();
  await f.create();
  f.show({ url: HALDEN, fields: ["username", "password", "submit"] });
  f.leadsTo(() => ({ url: HALDEN, fields: ["username", "password", "submit"], text: "Wrong email or password." }));
  expect(await f.signIn()).toContain("Wrong email or password.");
  f.show(signUpAt(HALDEN));
  f.leadsTo(() => ({ url: HALDEN, fields: [] }));
  expect(await f.create()).toStartWith(DONE);
  expect(f.op.logins).toHaveLength(1);
  expect(new Set(f.typed.map(({ password }) => password)).size).toBe(1);
});

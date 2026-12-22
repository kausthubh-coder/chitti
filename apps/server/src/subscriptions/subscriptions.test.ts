import { afterEach, expect, setSystemTime, test } from "bun:test";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Subscription } from "@chitti/core/protocol";
import { createChitti } from "../app.ts";
import { prepareCodexHome } from "../harness/codex/codexHome.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import { HarnessError, type HarnessEvent, type TurnRequest, type TurnResult } from "../harness/harness.ts";
import { createSubscriptions } from "./subscriptions.ts";

const closing: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
  setSystemTime();
});

class Login extends FakeHarness {
  readonly requests: TurnRequest[] = [];
  outUntil = 0;
  refusals = 0;
  constructor(readonly subscription: Subscription) {
    super(subscription.harness, 2);
  }
  override async run(request: TurnRequest, emit: (event: HarnessEvent) => void): Promise<TurnResult> {
    this.requests.push(request);
    if (this.refusals-- > 0)
      return { session: "", status: "failed", error: "Claude usage limit reached.", failure: "limit" };
    if (Date.now() >= this.outUntil) return super.run(request, emit);
    const session = request.session ?? `${this.subscription.id}-cut-short`;
    emit({ type: "session", session });
    emit({ type: "step", itemId: "sent", step: { kind: "tool", title: "Archived the May folder" } });
    this.past.set(session, [{ at: Date.now(), tool: "archive", input: "May", text: "archived May" }]);
    this.limitsValue = {
      harness: this.name,
      windows: [{ id: "five_hour", label: "5-hour", usedPercent: 100, resetsAt: this.outUntil }],
      blocked: true,
      at: Date.now(),
    };
    emit({ type: "limits", limits: this.limitsValue });
    return { session, status: "failed", error: "Claude usage limit reached.", failure: "limit" };
  }
}

const twoClaudes: Subscription[] = [
  { id: "claude", harness: "claude", name: "Claude", folder: null },
  { id: "claude-2", harness: "claude", name: "Claude 2", folder: "/logins/claude-2" },
];

function start(home = mkdtempSync(join(tmpdir(), "chitti-logins-")), prepare: (login: Login) => void = () => {}) {
  const logins: Record<string, Login> = {};
  const chitti = createChitti({
    home,
    toolsBaseUrl: "http://127.0.0.1:1",
    signalBatchMs: 0,
    harnesses: logins,
    openHarness: (subscription) => {
      const login = new Login(subscription);
      prepare(login);
      return login;
    },
  });
  let closed: Promise<void> | undefined;
  const close = () => (closed ??= chitti.close({ restarting: true }));
  closing.push(close);
  const bot = () => chitti.log.state().bots.infra!;
  return {
    home,
    chitti,
    logins,
    close,
    bot,
    send: (text: string) => chitti.dispatch(crypto.randomUUID(), { type: "chat.send", botId: "infra", text }),
    idle: () => until(() => !chitti.runner.isRunning("infra"), "the bot to finish"),
  };
}

function twoLogins() {
  const app = start();
  app.chitti.dispatch("bot", { type: "bot.create", id: "infra", about: "", apps: ["gmail/school"] });
  app.logins["claude-2"] = new Login(twoClaudes[1]!);
  app.chitti.log.append({ type: "subscriptions.changed", subscriptions: twoClaudes });
  return app;
}

async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 600; i++) {
    if (check()) return;
    await Bun.sleep(5);
  }
  throw new Error(`timed out waiting for ${what}`);
}

test("a limit in the middle of a turn is invisible: the next login finishes it knowing what was done", async () => {
  const app = twoLogins();
  app.logins.claude!.outUntil = Date.now() + 60_000;
  app.send("Archive the old folders");
  await app.idle();
  const taken = app.logins["claude-2"]!.requests;
  expect(taken).toHaveLength(1);
  expect(taken[0]!.text).toContain("Archive the old folders");
  expect(taken[0]!.text).toContain("archived May");
  expect(taken[0]!.text).toContain("Do not repeat actions that already succeeded.");
  expect(app.bot().items.map((item) => item.kind)).toEqual(["user", "steps", "steps", "bot"]);
  expect(app.bot().subscription).toBe("claude-2");
  app.send("Anything left?");
  await app.idle();
  expect(app.logins.claude!.requests).toHaveLength(1);
  expect(taken[1]!.session).toBe(app.bot().sessions["claude-2"]!.session);
});

test("with every login out he hears once, and the turn resumes by itself after a restart at the first reset", async () => {
  const app = twoLogins();
  const now = Date.now();
  setSystemTime(now);
  app.logins.claude!.outUntil = now + 60_000;
  app.logins["claude-2"]!.outUntil = now + 120_000;
  app.send("Archive the old folders");
  await app.idle();
  const messages = () => app.bot().items.flatMap((item) => (item.kind === "bot" ? [item.text] : []));
  expect(messages()).toEqual([expect.stringMatching(/^I'll be back around .* and pick this up automatically\.$/)]);
  expect(app.bot().items.some((item) => item.kind === "error")).toBe(false);
  await app.close();

  const again = start(app.home);
  await Bun.sleep(30);
  expect(Object.values(again.logins).flatMap((login) => login.requests)).toEqual([]);
  setSystemTime(now + 61_000);
  await again.chitti.runner.refreshLimits();
  await until(() => again.logins.claude!.requests.length > 0, "the turn to resume");
  await again.idle();
  expect(again.logins.claude!.requests).toHaveLength(1);
  expect(again.logins.claude!.requests[0]!.text).toContain("Archive the old folders");
  expect(again.logins.claude!.requests[0]!.text).toContain("Do not repeat actions that already succeeded.");
  expect(again.logins["claude-2"]!.requests).toEqual([]);
  expect(again.bot().queue).toBeUndefined();
});

test("a signed-out login is skipped, and signing in answers what was waiting", async () => {
  const app = twoLogins();
  const signedOut = { signedIn: false, name: null, plan: null };
  app.logins.claude!.accountValue = signedOut;
  await app.chitti.runner.refreshLimits();
  app.send("Check the server");
  await app.idle();
  expect(app.logins.claude!.requests).toEqual([]);
  expect(app.logins["claude-2"]!.requests).toHaveLength(1);

  app.logins["claude-2"]!.accountValue = signedOut;
  await app.chitti.runner.refreshLimits();
  app.send("Check it again");
  await until(() => !!app.bot().managerNotice, "the notice");
  const notice = app.bot().items.at(-1);
  expect(notice?.kind === "bot" && notice.text).toContain("Sign in again in Settings");
  const view = await app.chitti.subscriptions.act({ type: "sign-in", id: "claude" });
  expect(view.subscriptions[0]).toMatchObject({ signedIn: false, signIn: { url: "https://example.test/sign-in" } });
  await app.chitti.subscriptions.act({ type: "code", id: "claude", code: "pasted" });
  await until(() => app.logins.claude!.requests.length === 1, "the waiting message to be answered");
  await app.idle();
  expect((await app.chitti.subscriptions.view()).subscriptions[0]).not.toHaveProperty("signIn");
  expect(JSON.stringify(app.chitti.log.since(0))).not.toContain("pasted");
});

test("an email both logins were too limited to handle survives a restart and is handled once", async () => {
  const app = twoLogins();
  const now = Date.now();
  app.chitti.log.append({
    type: "routine.added",
    routine: {
      id: "appeals",
      botId: "infra",
      title: "Appeal replies",
      prompt: "Tell him.",
      schedule: { kind: "gmail", account: "school", words: [] },
      enabled: true,
      createdAt: 0,
      lastRunAt: null,
    },
  });
  setSystemTime(now);
  for (const login of Object.values(app.logins)) login.outUntil = now + 60_000;
  const received = app.chitti.signals.receive({
    id: "mail-1",
    source: "gmail",
    account: "school",
    from: "dean@school.test",
    title: "Your appeal",
    snippet: "Decision attached",
    at: now,
  });
  expect(received).toBe("matched");
  await until(() => app.logins["claude-2"]!.requests.length === 1, "both logins to turn it down");
  await app.close();
  const again = start(app.home);
  await Bun.sleep(30);
  expect(again.logins.claude!.requests).toEqual([]);
  setSystemTime(now + 61_000);
  await again.chitti.runner.refreshLimits();
  await until(() => again.logins.claude!.requests.length > 0, "the email to be handled");
  await again.idle();
  expect(again.logins.claude!.requests.filter(({ text }) => text.includes("Your appeal"))).toHaveLength(1);
});

test("memory notes use the next login too, and say when they will work again", async () => {
  const app = twoLogins();
  const now = Date.now();
  app.logins.claude!.limitsValue = { harness: "claude", windows: [], blocked: true, at: now, resetsAt: now + 60_000 };
  await app.chitti.runner.refreshLimits();
  const asked: string[] = [];
  for (const [id, login] of Object.entries(app.logins))
    login.ask = async () => {
      asked.push(id);
      return "noted";
    };
  expect(await app.chitti.runner.ask("Read this chat")).toBe("noted");
  expect(asked).toEqual(["claude-2"]);
  app.logins["claude-2"]!.limitsValue = { ...app.logins.claude!.limitsValue };
  await app.chitti.runner.refreshLimits();
  await expect(app.chitti.runner.ask("Read this chat")).rejects.toThrow("back around");
});

test("a login that still refuses just after its reset rests before the next try", async () => {
  const app = twoLogins();
  const now = Date.now();
  setSystemTime(now);
  for (const login of Object.values(app.logins))
    login.limitsValue = {
      harness: "claude",
      windows: [{ id: "five_hour", label: "5-hour", usedPercent: 100, resetsAt: now + 1_000 }],
      blocked: true,
      at: now,
      resetsAt: now + 1_000,
    };
  await app.chitti.runner.refreshLimits();
  setSystemTime(now + 2_000);
  const asked: string[] = [];
  for (const [id, login] of Object.entries(app.logins)) {
    login.refusals = 5;
    login.ask = async () => {
      asked.push(id);
      if (asked.length > 8) return "gave in";
      throw new HarnessError("limit", "Claude usage limit reached.");
    };
  }
  await expect(app.chitti.runner.ask("Read this chat")).rejects.toThrow("back around");
  expect(asked).toEqual(["claude", "claude-2"]);

  const later = now + 20 * 60_000;
  for (const login of Object.values(app.logins))
    login.limitsValue = { ...login.limitsValue!, windows: [], resetsAt: later };
  await app.chitti.runner.refreshLimits();
  setSystemTime(later + 1_000);
  app.send("Check the server");
  await until(() => !!app.bot().managerNotice, "the notice");
  await Bun.sleep(30);
  expect(app.logins.claude!.requests).toHaveLength(1);
  expect(app.logins["claude-2"]!.requests).toHaveLength(1);
});

function manage() {
  const root = mkdtempSync(join(tmpdir(), "chitti-manage-logins-"));
  closing.push(() => rmSync(root, { recursive: true, force: true }));
  const app = start(join(root, "chitti"));
  const userHome = join(root, "me");
  mkdirSync(join(userHome, ".claude-2"), { recursive: true });
  writeFileSync(join(userHome, ".claude-2", ".claude.json"), "{}");
  mkdirSync(join(userHome, ".claude-empty"));
  writeFileSync(join(userHome, ".claude.json"), "{}");
  for (const name of [".codex", ".codex-2"]) {
    mkdirSync(join(userHome, name));
    writeFileSync(join(userHome, name, "auth.json"), "{}");
  }
  let busy = false;
  const subscriptions = createSubscriptions({
    log: app.chitti.log,
    home: join(root, "chitti"),
    userHome,
    harnesses: app.logins,
    open: (subscription) => {
      if (subscription.harness === "codex" && subscription.folder)
        prepareCodexHome(join(root, "chitti", "logins", subscription.id), userHome, subscription.folder);
      return new Login(subscription);
    },
    runner: { ...app.chitti.runner, using: () => busy },
    changed: () => {},
  });
  return { ...app, subscriptions, userHome, root, setBusy: (value: boolean) => (busy = value) };
}

test("a login already on the Mac is offered, joins the end of the order and can be moved first", async () => {
  const { subscriptions, chitti, userHome } = manage();
  const folder = join(userHome, ".claude-2");
  const before = await subscriptions.view();
  expect(before.subscriptions.map(({ id }) => id)).toEqual(["claude", "codex"]);
  const codex = { harness: "codex" as const, folder: join(userHome, ".codex-2") };
  expect(before.found).toEqual([{ harness: "claude", folder }, codex]);
  const added = await subscriptions.act({ type: "add", harness: "claude", folder });
  expect(added.subscriptions.map(({ id, name }) => [id, name])).toEqual([
    ["claude", "Claude"],
    ["codex", "Codex"],
    ["claude-2", "Claude 2"],
  ]);
  expect(added.found).toEqual([codex]);
  await subscriptions.act({ type: "rename", id: "claude-2", name: "Second Claude" });
  await subscriptions.act({ type: "order", ids: ["claude-2", "claude", "codex"] });
  expect(chitti.log.state().subscriptions).toEqual([
    { id: "claude-2", harness: "claude", name: "Second Claude", folder },
    { id: "claude", harness: "claude", name: "Claude", folder: null },
    { id: "codex", harness: "codex", name: "Codex", folder: null },
  ]);
  await expect(subscriptions.act({ type: "order", ids: ["claude"] })).rejects.toThrow("changed");
});

test("a new login gets its own private folder and starts its sign-in", async () => {
  const { subscriptions, chitti, root } = manage();
  const view = await subscriptions.act({ type: "add", harness: "codex" });
  const folder = join(root, "chitti", "logins", "codex-2");
  expect(existsSync(folder)).toBe(true);
  expect(chitti.log.state().subscriptions?.at(-1)).toEqual({
    id: "codex-2",
    harness: "codex",
    name: "Codex 2",
    folder,
  });
  expect(view.subscriptions.at(-1)?.signIn).toEqual({ url: "https://example.test/sign-in", code: "FAKE-CODE" });
});

test("a folder without a login, a login in use and the last login are all refused", async () => {
  const { subscriptions, userHome, setBusy, logins } = manage();
  await expect(
    subscriptions.act({ type: "add", harness: "claude", folder: join(userHome, ".claude-empty") }),
  ).rejects.toThrow("no login");
  setBusy(true);
  await expect(subscriptions.act({ type: "remove", id: "codex" })).rejects.toThrow("working on this login");
  setBusy(false);
  await subscriptions.act({ type: "remove", id: "codex" });
  expect(Object.keys(logins)).toEqual(["claude"]);
  await expect(subscriptions.act({ type: "remove", id: "claude" })).rejects.toThrow("at least one");
});

test("a new sign-in never lands on his own login, and his own login can be put back", async () => {
  const { subscriptions, chitti, userHome, root } = manage();
  const saved = () => chitti.log.state().subscriptions!;
  for (const harness of ["claude", "codex"] as const) {
    const own = join(userHome, `.${harness}`);
    const removed = await subscriptions.act({ type: "remove", id: harness });
    expect(removed.found).toContainEqual({ harness, folder: own });
    await subscriptions.act({ type: "add", harness });
    const fresh = saved().at(-1)!;
    expect(fresh.id).not.toBe(harness);
    expect(fresh.folder).toBe(join(root, "chitti", "logins", fresh.id));
    const back = await subscriptions.act({ type: "add", harness, folder: own });
    expect(saved().at(-1)).toMatchObject({ id: harness, folder: null });
    expect(back.found).not.toContainEqual({ harness, folder: own });
  }
});

test("a new sign-in never reuses the id or folder of a login he removed", async () => {
  const { subscriptions, chitti, userHome, root } = manage();
  const saved = () => chitti.log.state().subscriptions!;
  const linked = join(userHome, ".codex-2");
  await subscriptions.act({ type: "add", harness: "codex", folder: linked });
  const first = saved().at(-1)!.id;
  await subscriptions.act({ type: "remove", id: first });
  await subscriptions.act({ type: "add", harness: "codex" });
  const fresh = saved().at(-1)!;
  expect(fresh.id).not.toBe(first);
  expect(existsSync(join(fresh.folder!, "auth.json"))).toBe(false);

  await subscriptions.act({ type: "add", harness: "claude" });
  await subscriptions.act({ type: "add", harness: "claude" });
  const [second, third] = saved().slice(-2);
  writeFileSync(join(third!.folder!, ".claude.json"), "{}");
  await subscriptions.act({ type: "remove", id: second!.id });
  await subscriptions.act({ type: "remove", id: third!.id });
  await subscriptions.act({ type: "add", harness: "claude", folder: third!.folder! });
  expect(saved().at(-1)).toEqual(third!);
  await subscriptions.act({ type: "add", harness: "claude" });
  const ids = saved().map(({ id }) => id);
  const folders = saved().flatMap(({ folder }) => folder ?? []);
  expect(new Set(ids).size).toBe(ids.length);
  expect(new Set(folders).size).toBe(folders.length);
  expect(ids).not.toContain(second!.id);
  expect(existsSync(join(root, "chitti", "logins", third!.id))).toBe(true);
});

test("a Codex login he added is not offered a second time", async () => {
  const { subscriptions, chitti, userHome, root } = manage();
  const folder = join(userHome, ".codex-2");
  const view = await subscriptions.act({ type: "add", harness: "codex", folder });
  const home = join(root, "chitti", "logins", chitti.log.state().subscriptions!.at(-1)!.id);
  expect(lstatSync(join(home, "auth.json")).isSymbolicLink()).toBe(true);
  expect(view.found.filter(({ harness }) => harness === "codex")).toEqual([]);
});

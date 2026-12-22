import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type FakeLogin, fakeOp, fakeToken } from "./fakeOp.ts";
import { onePassword, opProblem, runCommand, VaultProblem } from "./vault.ts";

const login = (id: string, over: Partial<FakeLogin> = {}): FakeLogin => ({
  id,
  title: id,
  url: `https://${id}.example.com`,
  username: "student",
  password: "saved-test-value",
  ...over,
});

test("vault creates a complete login through stdin and serializes fresh duplicate checks", async () => {
  let created: Record<string, unknown> | null = null;
  let creates = 0;
  let lists = 0;
  const argsSeen: string[][] = [];
  const vault = onePassword(fakeToken(), async (args, _token, input) => {
    argsSeen.push(args);
    if (args[0] === "vault") return JSON.stringify([{ id: "vault-1", name: "agent" }]);
    if (args[1] === "list") {
      lists++;
      return JSON.stringify(created ? [{ id: "new-item-id", ...created }] : []);
    }
    if (args[1] === "create") {
      creates++;
      created = JSON.parse(input!);
      return JSON.stringify({ id: "new-item-id", ...created });
    }
    throw new Error("unexpected command");
  });
  const input = { username: "student", password: "private-test-value", authenticator: "TESTKEY" };
  await vault.list();
  const results = await Promise.all([
    vault.save("account.cengage.com", input),
    vault.save("account.cengage.com", input),
  ]);
  const agent = { id: "vault-1", name: "agent" };
  expect(results).toEqual([
    { id: "new-item-id", created: true, vault: agent },
    { id: "new-item-id", created: false, vault: agent },
  ]);
  expect(creates).toBe(1);
  expect(lists).toBe(3);
  expect(created).toMatchObject({
    category: "LOGIN",
    title: "account.cengage.com",
    tags: ["chitti"],
    urls: [{ href: "https://account.cengage.com", primary: true }],
    fields: [
      { id: "username", value: "student" },
      { id: "password", value: "private-test-value" },
      { id: "totp", type: "OTP", value: "otpauth://totp/account.cengage.com%3Astudent?secret=TESTKEY" },
    ],
  });
  expect(argsSeen.find((args) => args[1] === "create")).toEqual([
    "item",
    "create",
    "--template",
    "/dev/stdin",
    "--vault",
    "vault-1",
    "--format",
    "json",
  ]);
  expect(argsSeen.every((args) => !args.join(" ").includes("private-test-value"))).toBe(true);
});

test("an existing exact-host item in any vault is never edited or replaced", async () => {
  const op = fakeOp([login("site", { vault: "school" })], ["agent", "school"]);
  const vault = onePassword(fakeToken(), op.command);
  expect(
    await vault.save("site.example.com", { username: "different", password: "another", authenticator: "" }),
  ).toEqual({ id: "site", created: false, vault: { id: "school", name: "school" } });
  expect(op.calls.map((args) => args[1])).toEqual(["list", "list", "list"]);
});

test("without a saved token no 1Password command runs, so nothing can fall back to another account", async () => {
  const op = fakeOp([login("site")]);
  const vault = onePassword(fakeToken(null), op.command);
  await expect(vault.list()).rejects.toThrow("1Password isn't connected.");
  expect(await vault.status()).toEqual({ state: "off", problem: "1Password isn't connected.", vaults: [] });
  expect(op.calls).toEqual([]);
});

test("connecting once saves the token and shows each vault with its logins; an empty vault shows 0", async () => {
  const op = fakeOp([login("a"), login("b"), login("c", { vault: "school" })], ["school", "agent", "empty"]);
  const tokens = fakeToken(null);
  const vault = onePassword(tokens, op.command);
  await vault.connect("ops_new");
  expect(await tokens.read()).toBe("ops_new");
  expect(await vault.status()).toEqual({
    state: "connected",
    problem: null,
    vaults: [
      { name: "agent", logins: 2, cards: 0 },
      { name: "empty", logins: 0, cards: 0 },
      { name: "school", logins: 1, cards: 0 },
    ],
  });
  expect((await vault.list()).map((item) => [item.id, item.vault.name])).toEqual([
    ["a", "agent"],
    ["b", "agent"],
    ["c", "school"],
  ]);
  await vault.disconnect();
  expect(await tokens.read()).toBeNull();
  expect((await vault.status()).state).toBe("off");
});

test("a token 1Password refuses, or one with no vault, leaves the working connection alone", async () => {
  const op = fakeOp([login("a")]);
  const tokens = fakeToken("ops_working");
  const vault = onePassword(tokens, async (args, token, input) => {
    if (token === "ops_deleted") throw opProblem("[ERROR] (403) Forbidden");
    if (token === "ops_empty") return "[]";
    return op.command(args, token, input);
  });
  await expect(vault.connect("ops_deleted")).rejects.toThrow("1Password refused the service account token.");
  await expect(vault.connect("ops_empty")).rejects.toThrow("That token can't open any vault.");
  expect(await tokens.read()).toBe("ops_working");
  expect(await vault.status()).toMatchObject({ state: "connected", vaults: [{ name: "agent", logins: 1, cards: 0 }] });
});

test("a connection that stops working is not shown as connected", async () => {
  const vault = onePassword(fakeToken(), async () => {
    throw opProblem("(429) Too Many Requests: retry in 59 minutes");
  });
  expect(await vault.status()).toEqual({
    state: "failing",
    problem: "1Password's request limit for this token is used up for now.",
    vaults: [],
  });
});

test("op's own error text decides the reason and never reaches the message", () => {
  const reasons = [
    "[ERROR] 2026/12/21 failed to DecodeSACredentials: illegal base64 data at input byte 4",
    "[ERROR] (429) Too Many Requests: You've reached the maximum number of this type of requests this service account is allowed to make",
    "[ERROR] dial tcp: lookup my.1password.com: no such host",
  ].map((text) => opProblem(text));
  expect(reasons.map((problem) => problem.reason)).toEqual(["refused", "limit", "unreachable"]);
});

test("the list carries each login's account name, and 1Password's dash placeholder means none", async () => {
  const op = fakeOp([
    login("a", { username: "me@live.com" }),
    login("b", { username: "—" }),
    login("c", { username: "" }),
  ]);
  expect((await onePassword(fakeToken(), op.command).list()).map((i) => [i.id, i.account])).toEqual([
    ["a", "me@live.com"],
    ["b", null],
    ["c", null],
  ]);
});

test("simultaneous vault listings share a single lookup", async () => {
  const op = fakeOp();
  const vault = onePassword(fakeToken(), op.command);
  expect(await Promise.all([vault.list(), vault.list()])).toEqual([[], []]);
  expect(op.calls.map((args) => args[0])).toEqual(["vault", "item"]);
});

test("a vault command that ignores termination cannot survive its timeout", async () => {
  const dir = mkdtempSync(join(tmpdir(), "chitti-op-timeout-"));
  const marker = join(dir, "pid");
  const fake = `
    process.on("SIGTERM", () => {});
    require("node:fs").writeFileSync(${JSON.stringify(marker)}, String(process.pid));
    setInterval(() => {}, 1000);
  `;
  try {
    await expect(runCommand(process.execPath, ["-e", fake], "ops_test", undefined, 500)).rejects.toThrow(VaultProblem);
    const pid = Number(readFileSync(marker, "utf8"));
    await Bun.sleep(100);
    expect(() => process.kill(pid, 0)).toThrow();
  } finally {
    try {
      const pid = Number(readFileSync(marker, "utf8"));
      if (Number.isInteger(pid) && pid > 1) process.kill(pid, "SIGKILL");
    } catch {}
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a slow vault listing cannot overwrite a newer forced refresh", async () => {
  const started = Promise.withResolvers<void>();
  const slow = Promise.withResolvers<string>();
  let lists = 0;
  const vault = onePassword(fakeToken(), async (args) => {
    if (args[0] === "vault") return JSON.stringify([{ id: "vault-1", name: "agent" }]);
    if (++lists === 1) {
      started.resolve();
      return slow.promise;
    }
    return JSON.stringify([{ id: "new", category: "LOGIN", title: "New" }]);
  });
  const old = vault.list();
  await started.promise;
  const fresh = await vault.list(true);
  slow.resolve("[]");
  await old;
  expect(fresh.map((item) => item.id)).toEqual(["new"]);
  expect(await vault.list()).toEqual(fresh);
  expect(lists).toBe(2);
});

const VISA = {
  id: "visa",
  title: "Travel Visa",
  number: "4242424242424242",
  expiry: "203001",
  code: "731",
  name: "Rowan Test",
};

test("saved cards are counted apart from logins and listed by their last four digits only", async () => {
  const vault = onePassword(fakeToken(), fakeOp([login("a")], ["agent"], [VISA]).command);
  expect(await vault.status()).toMatchObject({ vaults: [{ name: "agent", logins: 1, cards: 1 }] });
  const card = (await vault.list()).find((item) => item.category === "CREDIT_CARD")!;
  expect(card).toMatchObject({ title: "Travel Visa", account: "4242", host: null });
  const whole = onePassword(fakeToken(), async (args, token, input) => {
    const out = await fakeOp([], ["agent"], [VISA]).command(args, token, input);
    return out.replace("4242 •••• 4242", "4242424242424242");
  });
  expect((await whole.list())[0]!.account).toBe("4242");
});

test("a card hands its details to the page and nothing else, whatever way 1Password writes the month", async () => {
  for (const expiry of ["203001", "2030/01", "2030-01"]) {
    const vault = onePassword(fakeToken(), fakeOp([], ["agent"], [{ ...VISA, expiry }]).command);
    const typed: unknown[] = [];
    const result = await vault.fillCard((await vault.list())[0]!, async (card) => {
      typed.push(card);
      return "filled";
    });
    expect(result).toBe("filled");
    expect(typed).toEqual([{ number: VISA.number, month: "01", year: "2030", code: "731", name: "Rowan Test" }]);
  }
});

test("a card with a missing detail, or changed since he picked it, types nothing", async () => {
  const cards = [{ ...VISA, code: "" }];
  const vault = onePassword(fakeToken(), fakeOp([], ["agent"], cards).command);
  const type = async () => {
    throw new Error("typed");
  };
  const picked = (await vault.list())[0]!;
  await expect(vault.fillCard(picked, type)).rejects.toThrow("The saved card is missing");
  cards[0] = { ...VISA, title: "Another card" };
  await expect(vault.fillCard(picked, type)).rejects.toThrow("The details changed after approval.");
});

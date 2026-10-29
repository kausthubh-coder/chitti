import { expect, test } from "bun:test";
import { onePassword } from "./vault.ts";

test("vault creates a complete login through stdin and serializes fresh duplicate checks", async () => {
  let created: Record<string, unknown> | null = null;
  let creates = 0;
  let lists = 0;
  const argsSeen: string[][] = [];
  const vault = onePassword("agent", async (binary, args, _token, input) => {
    if (binary === "security") return "test-token";
    argsSeen.push(args);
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
  const input = {
    type: "login" as const,
    botId: "school",
    itemId: "card",
    username: "student",
    password: "private-test-value",
    authenticator: "TESTKEY",
    save: true,
  };
  await vault.list();
  const results = await Promise.all([
    vault.save("account.cengage.com", input),
    vault.save("account.cengage.com", input),
  ]);
  expect(results).toEqual([
    { id: "new-item-id", created: true },
    { id: "new-item-id", created: false },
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
    "agent",
    "--format",
    "json",
  ]);
  expect(argsSeen.every((args) => !args.join(" ").includes("private-test-value"))).toBe(true);
});

test("an existing exact-host item is never edited or replaced", async () => {
  const commands: string[][] = [];
  const vault = onePassword("agent", async (binary, args) => {
    if (binary === "security") return "test-token";
    commands.push(args);
    return JSON.stringify([
      { id: "existing-id", title: "My own login", category: "LOGIN", urls: [{ href: "https://account.cengage.com" }] },
    ]);
  });
  expect(
    await vault.save("account.cengage.com", { username: "different", password: "another", authenticator: "" }),
  ).toEqual({ id: "existing-id", created: false });
  expect(commands).toEqual([["item", "list", "--vault", "agent", "--format", "json", "--cache=false"]]);
});

test("an empty keychain token cannot fall back to another 1Password account", async () => {
  let opCalls = 0;
  const vault = onePassword("agent", async (binary) => {
    if (binary === "security") return "";
    opCalls++;
    return "[]";
  });
  await expect(vault.list()).rejects.toThrow("The vault is unavailable.");
  expect(opCalls).toBe(0);
});

test("the list carries each login's account name, and 1Password's dash placeholder means none", async () => {
  const vault = onePassword("agent", async (binary) => {
    if (binary === "security") return "test-token";
    return JSON.stringify([
      { id: "a", title: "Live", category: "LOGIN", additional_information: "me@live.com", urls: [] },
      { id: "b", title: "Live", category: "LOGIN", additional_information: "—", urls: [] },
      { id: "c", title: "Live", category: "LOGIN", urls: [] },
    ]);
  });
  expect((await vault.list()).map((i) => [i.id, i.account])).toEqual([
    ["a", "me@live.com"],
    ["b", null],
    ["c", null],
  ]);
});

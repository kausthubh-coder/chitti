import { createHmac } from "node:crypto";
import type { SecretStore } from "./keychain.ts";
import { type OpCommand, onePassword } from "./vault.ts";

export type FakeLogin = {
  id: string;
  title: string;
  url: string;
  username: string;
  password: string;
  totp?: string;
  vault?: string;
};

export type FakeCard = {
  id: string;
  title: string;
  number: string;
  expiry: string;
  code: string;
  name: string;
  vault?: string;
};

export function fakeToken(token: string | null = "ops_test-token"): SecretStore {
  return {
    read: async () => token,
    write: async (secret) => {
      token = secret;
    },
    clear: async () => {
      token = null;
    },
  };
}

export function totpNow(base32: string, at = Date.now()) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const ch of base32.replace(/[\s=]/g, "").toUpperCase())
    bits += alphabet.indexOf(ch).toString(2).padStart(5, "0");
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => Number.parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const hash = createHmac("sha1", key).update(counter).digest();
  const offset = hash[19]! & 15;
  return String((hash.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

export function fakeOp(logins: FakeLogin[] = [], vaults = ["agent"], cards: FakeCard[] = []) {
  const calls: string[][] = [];
  const command: OpCommand = async (args, _token, input) => {
    calls.push(args);
    const [kind, verb, id] = args;
    if (kind === "vault" && verb === "list") return JSON.stringify(vaults.map((name) => ({ id: name, name })));
    const vault = args[args.indexOf("--vault") + 1]!;
    const here = logins.filter((l) => (l.vault ?? "agent") === vault);
    const cardsHere = cards.filter((card) => (card.vault ?? "agent") === vault);
    if (verb === "list")
      return JSON.stringify([
        ...here.map((l) => ({
          id: l.id,
          title: l.title,
          category: "LOGIN",
          additional_information: l.username,
          urls: [{ href: l.url }],
        })),
        ...cardsHere.map(({ id, title, number }) => ({
          id,
          title,
          category: "CREDIT_CARD",
          additional_information: `${number.slice(0, 4)} •••• ${number.slice(-4)}`,
        })),
      ]);
    if (verb === "create") {
      const template = JSON.parse(input!) as {
        title: string;
        urls: { href: string }[];
        fields: { purpose?: string; type: string; value: string }[];
      };
      const field = (test: (f: { purpose?: string; type: string }) => boolean) =>
        template.fields.find(test)?.value ?? "";
      const otp = field((f) => f.type === "OTP");
      const created: FakeLogin = {
        id: `fake-${logins.length + 1}`,
        title: template.title,
        url: template.urls[0]!.href,
        username: field((f) => f.purpose === "USERNAME"),
        password: field((f) => f.purpose === "PASSWORD"),
        ...(otp ? { totp: new URL(otp).searchParams.get("secret") ?? "" } : {}),
        vault,
      };
      logins.push(created);
      return JSON.stringify({ id: created.id });
    }
    const card = cardsHere.find((entry) => entry.id === id);
    if (verb === "get" && card)
      return JSON.stringify({
        id,
        title: card.title,
        category: "CREDIT_CARD",
        fields: [
          { id: "cardholder", type: "STRING", value: card.name },
          { id: "ccnum", type: "CREDIT_CARD_NUMBER", value: card.number },
          { id: "cvv", type: "CONCEALED", value: card.code },
          { id: "expiry", type: "MONTH_YEAR", value: card.expiry },
        ],
      });
    const login = here.find((l) => l.id === id);
    if (verb === "get" && login && args.includes("--otp")) {
      if (!login.totp) throw new Error("no one-time password field");
      return `${totpNow(login.totp)}\n`;
    }
    if (verb === "get" && login)
      return JSON.stringify({
        id: login.id,
        title: login.title,
        category: "LOGIN",
        urls: [{ href: login.url }],
        fields: [
          { type: "STRING", purpose: "USERNAME", value: login.username },
          { type: "CONCEALED", purpose: "PASSWORD", value: login.password },
          ...(login.totp ? [{ type: "OTP", value: "otpauth://totp/test" }] : []),
        ],
      });
    throw new Error(`fake op cannot ${args.join(" ")}`);
  };
  return { command, calls, logins };
}

const LAB_LOGINS: [title: string, url: string, username: string, vault: string][] = [
  ["Discord", "https://discord.com/login", "kau", "agent"],
  ["Microsoft", "https://account.live.com", "kau@example.com", "agent"],
  ["Outlook", "https://login.live.com", "kau@example.com", "agent"],
  ["GitHub", "https://github.com/login", "kau", "agent"],
  ["Cengage", "https://account.cengage.com", "kau@school.example", "school"],
  ["Moodle", "https://moodle.school.example", "kau", "school"],
];

export function labVault() {
  const logins = LAB_LOGINS.map(([title, url, username, vault], index) => ({
    id: `lab-login-${index + 1}`,
    title,
    url,
    username,
    password: "lab-password",
    vault,
  }));
  const cards = [
    { id: "lab-card", title: "Lab card", number: "4242424242424242", expiry: "203012", code: "123", name: "Kau" },
  ];
  return onePassword(fakeToken(), fakeOp(logins, ["agent", "school"], cards).command);
}

import { createHmac } from "node:crypto";
import type { OpCommand } from "./vault.ts";

export type FakeLogin = { id: string; title: string; url: string; username: string; password: string; totp?: string };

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

export function fakeOp(logins: FakeLogin[] = []) {
  const calls: string[][] = [];
  const command: OpCommand = async (binary, args, _token, input) => {
    if (binary === "security") return "test-token";
    calls.push(args);
    const [, verb, id] = args;
    if (verb === "list")
      return JSON.stringify(
        logins.map((l) => ({
          id: l.id,
          title: l.title,
          category: "LOGIN",
          additional_information: l.username,
          urls: [{ href: l.url }],
        })),
      );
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
      };
      logins.push(created);
      return JSON.stringify({ id: created.id });
    }
    const login = logins.find((l) => l.id === id);
    if (verb === "get" && login && args.includes("--otp")) {
      if (!login.totp) throw new Error("no one-time password field");
      return `${totpNow(login.totp)}\n`;
    }
    if (verb === "get" && login)
      return JSON.stringify({
        fields: [
          { purpose: "USERNAME", value: login.username },
          { purpose: "PASSWORD", value: login.password },
        ],
      });
    throw new Error(`fake op cannot ${args.join(" ")}`);
  };
  return { command, calls, logins };
}

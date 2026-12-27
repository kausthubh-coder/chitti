import { KEY_START } from "../logins/serviceKeys.logic.ts";

const secretLabel =
  /\b(?:passwords?|passwd|pwd|passphrases?|passcodes?|credentials?|pins?|otp|totp|(?:verification|security|recovery|backup|access|login|one[- ]time|auth(?:enticator|entication)?|door|gate|alarm)\s+codes?|(?:api|access|secret|private|signing)\s+keys?|(?:access|refresh|auth(?:entication)?|session|bearer)\s+tokens?|card\s+(?:numbers?|cv[cv])|cv[cv]|client\s+secret)\b/i;
const cardOrLongNumber = /\b\d{13,19}\b|\b(?:\d{4}[-\s]){3}\d{1,7}\b|\b\d{4}[-\s]\d{6}[-\s]\d{5}\b/;
const keyValue =
  /\botpauth:\/\/|\b[a-z][a-z\d+.-]*:\/\/[^\s/@:]+:[^\s/@]+@|\bBearer\s+[\w./+=-]{8,}|-----BEGIN [\w ]*PRIVATE KEY-----|\b(?:eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}|sk-[\w-]{12,}|gh[pousr]_[\w]{12,}|github_pat_[\w]{12,}|xox[baprs]-[\w-]{12,}|AKIA[A-Z0-9]{16})\b/i;
const credentialValue = new RegExp(`${cardOrLongNumber.source}|${keyValue.source}`, "i");

export const PRIVATE_FIELD =
  /password|passcode|secret|token|api[_-]?key|authorization|cookie|cvv|card[_-]?number|^otp$|^pin$/i;

export const holdsKey = (text: string) => keyValue.test(canonical(text)) || KEY_START.test(text);

function canonical(text: string) {
  return text
    .normalize("NFKC")
    .replace(/\\u([\da-f]{4})|&#x([\da-f]{1,6});|&#(\d{1,7});/gi, (all, hex, entity, decimal) => {
      const point = decimal ? Number(decimal) : Number.parseInt(hex ?? entity, 16);
      return point <= 0x10ffff ? String.fromCodePoint(point) : all;
    })
    .replace(/\p{Cf}/gu, "");
}

const words = (text: string) => text.replace(/(?<=[a-z])(?=[A-Z])/g, " ").replace(/[_-]/g, " ");

const sensitiveValue = (text: string) => /\b\d{6}\b|\b\d{13,19}\b|password|passcode/i.test(text);

export function holdsSecret(text: string): boolean {
  const decoded = canonical(text);
  const plain = words(decoded);
  return (
    sensitiveValue(plain) ||
    credentialValue.test(decoded) ||
    secretLabel.test(plain) ||
    /\b(?:code|token|secret)\s*[:=]/i.test(plain) ||
    /^\s*(?:(?:[-*+]|>)\s*)?['"]?\d{4,8}['"]?[,\s]*$/.test(plain)
  );
}

const codeValue = /\d{4,}|[:=]\s*\S/;

export function secretLine(text: string): string | null {
  const lines = canonical(text)
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  for (const [i, line] of lines.entries()) {
    if (credentialValue.test(line)) return "a key, token, card number or address with a password in it";
    const plain = words(line);
    const label = secretLabel.exec(plain) ?? /\b(?:code|token|secret)(?=\s*[:=])/i.exec(plain);
    if (label && codeValue.test(`${plain.slice(label.index)} ${lines[i + 1] ?? ""}`)) return `next to "${label[0]}"`;
  }
  return null;
}

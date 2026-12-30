import type { AssistContext } from "./protocol.ts";

export const PRIVATE_APPS = [
  "com.onepassword",
  "com.agilebits.onepassword",
  "com.x8bit.bitwarden",
  "com.bitwarden.authenticator",
  "com.lastpass",
  "com.dashlane",
  "keepass2android",
  "com.kunzisoft.keepass",
  "com.protonpass",
  "com.nordpass",
  "com.enpass",
  "com.authy.authy",
  "com.duosecurity.duomobile",
  "com.azure.authenticator",
  "com.google.android.apps.authenticator2",
  "com.beemdevelopment.aegis",
  "org.fedorahosted.freeotp",
  "com.ente.auth",
  "com.okta.android.auth",
  "com.yubico.yubioath",
  "com.authenticator.authservice2",
  "com.chase.sig.android",
  "com.infonow.bofa",
  "com.wf.wellsfargomobile",
  "com.citi.citimobile",
  "com.usaa.mobile.android.usaa",
  "com.konylabs.capitalone",
  "com.americanexpress.android.acctsvcs.us",
  "com.discoverfinancial.mobile",
  "com.ally.MobileBanking",
  "com.chime",
  "com.sofi.mobile",
  "com.myaccounts.mobile",
  "com.bankofamerica",
  "com.paypal.android.p2pmobile",
  "com.venmo",
  "dev.kausthubh.chitti",
].map((name) => name.toLowerCase());
export const PRIVATE_APP_NAME = /(?:^|\.)(?:banking|bank|authenticator|passwordmanager)(?:\.|$)/;
const codeLabel = "(?:one[- ]time(?: (?:code|password))?|security code|verification(?: code)?|otp|passcode|pin|code)";
const codesAfterLabel = new RegExp(`(\\b${codeLabel}\\b[:#=\\s-]*(?:is\\s+)?)\\d{4,8}\\b`, "gi");
const codesBeforeLabel = new RegExp(
  `\\b\\d{4,8}\\b(?=[ \\t-]+(?:is (?:your |the )?|(?:your |the ))?${codeLabel}\\b)`,
  "gi",
);
const removed = "[removed]";
const maxText = 8000;

function isCard(value: string) {
  const digits = value.replace(/\D/g, "");
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    const digit = Number(digits[digits.length - 1 - i]);
    sum += i % 2 ? (digit * 2 > 9 ? digit * 2 - 9 : digit * 2) : digit;
  }
  return sum % 10 === 0;
}

export function stripSecrets(value: string) {
  return value
    .replace(
      /(\b(?:pass(?:word|phrase)|api[-_ ]?key|access[-_ ]?token|secret)\b[ \t]*[:=][ \t]*)(?:"[^"\n]*"|'[^'\n]*'|[^\s,;]+)/gi,
      "$1[removed]",
    )
    .replace(/(\bBearer[ \t]+)[A-Za-z0-9._~+/=-]+/gi, "$1[removed]")
    .replace(codesAfterLabel, "$1[removed]")
    .replace(codesBeforeLabel, removed)
    .replace(/(?<!\d)\d(?:[ -]?\d){12,18}(?!\d)/g, (card) => (isCard(card) ? removed : card))
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+\b/g, removed)
    .replace(/(?<![\w-])[\da-f]{24,}(?![\w-])/gi, removed)
    .replace(/(?<![\w-])[A-Za-z0-9+_-]{24,}(?:\/{1,2}[A-Za-z0-9+_-]+)*={0,2}(?![\w-])/g, removed);
}

export function assistUrl(value: string | undefined) {
  if (!value || value.length > 2048) return undefined;
  const match = /^(https?:\/\/)([^/?#\s\\]+)(\/[^?#\s\\]*)?(?:[?#].*)?$/i.exec(value);
  if (!match) return undefined;
  const [, scheme = "", authority, path = "/"] = match;
  const hostPort = authority?.slice(authority.lastIndexOf("@") + 1).toLowerCase();
  if (!hostPort || !/^[a-z0-9.-]+(?::\d{1,5})?$/.test(hostPort) || stripSecrets(hostPort) !== hostPort)
    return undefined;
  const port = hostPort.split(":")[1];
  if (port && Number(port) > 65535) return undefined;
  const origin = `${scheme.toLowerCase()}${hostPort}`;
  try {
    const decoded = decodeURIComponent(path).normalize("NFKC");
    const privatePath = /\/(?:auth|login|sign[-_]?in|reset[-_]?password|token|oauth2?|verify)(?:\/|$)/i.test(decoded);
    const unsafeEncoding = /[%\\?#]/.test(decoded) || [...decoded].some((char) => char < " ");
    return privatePath || unsafeEncoding || stripSecrets(decoded) !== decoded ? `${origin}/` : origin + path;
  } catch {
    return undefined;
  }
}

function cleanText(value: string | undefined, cap: number) {
  return stripSecrets(
    (value ?? "").normalize("NFKC").replace(/https?:\/\/[^\s<>"')\]]+/gi, (url) => assistUrl(url) ?? removed),
  )
    .trim()
    .slice(0, cap);
}

export function stripAssistContext(context: AssistContext | null): AssistContext | null {
  if (!context) return null;
  const app = context.package.toLowerCase();
  if (!/^[a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+$/.test(app) || stripSecrets(app) !== app) return null;
  if (PRIVATE_APPS.some((name) => app === name || app.startsWith(`${name}.`)) || PRIVATE_APP_NAME.test(app))
    return null;
  const text = cleanText(context.text, maxText);
  const url = assistUrl(context.url);
  const title = cleanText(context.title, 256);
  const due = cleanText(context.details?.due, 120);
  const file = assistUrl(context.details?.file);
  const rule = cleanText(context.details?.rule, 500);
  return {
    package: app,
    ...(url ? { url } : {}),
    ...(title ? { title } : {}),
    text,
    ...(due || file || rule ? { details: { ...(due && { due }), ...(file && { file }), ...(rule && { rule }) } } : {}),
  };
}

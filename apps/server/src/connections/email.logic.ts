import type { EmailDraft } from "@chitti/core/protocol";

export type GmailSend = { raw: string } | { draftId: string };

const MAX_BODY = 12_000;

export function gmailSendOf(method: string, args: Record<string, unknown>): GmailSend | null {
  const body = args.body ?? args.input;
  if (!body || typeof body !== "object") return null;
  const { raw, id, message } = body as { raw?: unknown; id?: unknown; message?: { raw?: unknown } };
  if (method.endsWith("users.messages.send")) return typeof raw === "string" ? { raw } : null;
  if (!method.endsWith("users.drafts.send")) return null;
  if (typeof message?.raw === "string") return { raw: message.raw };
  return typeof id === "string" ? { draftId: id } : null;
}

export function rawOfDraft(value: unknown): string | null {
  try {
    type Draft = { message?: { raw?: unknown } };
    const result = (typeof value === "string" ? JSON.parse(value) : value) as
      | (Draft & { ok?: boolean; data?: Draft })
      | null;
    const raw = (result?.ok === true ? result.data : result)?.message?.raw;
    return typeof raw === "string" ? raw : null;
  } catch {
    return null;
  }
}

export function emailFromRaw(raw: string): EmailDraft | null {
  const message = Buffer.from(raw, "base64").toString("latin1");
  const part = parsePart(message);
  if (!part) return null;
  const header = (name: string) => decodeWords(part.headers.get(name) ?? "");
  const to = addresses(header("to"));
  const cc = addresses(header("cc"));
  const bcc = addresses(header("bcc"));
  if (!to.length && !cc.length && !bcc.length) return null;
  const body = textOf(part) ?? "";
  return {
    from: header("from") || null,
    to,
    cc,
    ...(bcc.length ? { bcc } : {}),
    subject: header("subject"),
    body: body.length > MAX_BODY ? `${body.slice(0, MAX_BODY - 1)}…` : body,
  };
}

type Part = { headers: Map<string, string>; body: string };

function parsePart(text: string): Part | null {
  const split = text.search(/\r?\n\r?\n/);
  if (split < 0) return null;
  const headers = new Map<string, string>();
  const lines = text.slice(0, split).split(/\r?\n/);
  let last: string | null = null;
  for (const line of lines) {
    if (/^[ \t]/.test(line) && last) {
      headers.set(last, `${headers.get(last)} ${line.trim()}`);
      continue;
    }
    const colon = line.indexOf(":");
    if (colon < 1) continue;
    last = line.slice(0, colon).trim().toLowerCase();
    headers.set(last, line.slice(colon + 1).trim());
  }
  const rest = text.slice(split).replace(/^\r?\n\r?\n/, "");
  return { headers, body: rest };
}

function param(value: string, name: string): string | null {
  const match = value.match(new RegExp(`${name}\\s*=\\s*("([^"]*)"|[^;\\s]+)`, "i"));
  return match ? (match[2] ?? match[1] ?? null) : null;
}

function textOf(part: Part): string | null {
  const type = part.headers.get("content-type") ?? "text/plain";
  const mime = type.split(";")[0]!.trim().toLowerCase();
  if (mime.startsWith("multipart/")) {
    const boundary = param(type, "boundary");
    if (!boundary) return null;
    const children = part.body
      .split(`--${boundary}`)
      .slice(1)
      .filter((c) => !c.startsWith("--"))
      .map((c) => parsePart(c.replace(/^\r?\n/, "")))
      .filter((c): c is Part => c !== null);
    const plain = children.find((c) =>
      (c.headers.get("content-type") ?? "text/plain").toLowerCase().startsWith("text/plain"),
    );
    for (const child of plain ? [plain, ...children] : children) {
      const text = textOf(child);
      if (text !== null) return text;
    }
    return null;
  }
  if (!mime.startsWith("text/")) return null;
  const text = decodeBody(part.body, part.headers.get("content-transfer-encoding") ?? "", param(type, "charset"));
  return (mime === "text/html" ? htmlToText(text) : text).replace(/\r\n/g, "\n").trim();
}

function decodeBody(body: string, encoding: string, charset: string | null): string {
  const how = encoding.trim().toLowerCase();
  const bytes =
    how === "base64"
      ? Buffer.from(body.replace(/\s+/g, ""), "base64")
      : how === "quoted-printable"
        ? quotedPrintable(body)
        : Buffer.from(body, "latin1");
  return decodeCharset(bytes, charset);
}

function decodeCharset(bytes: Uint8Array, charset: string | null): string {
  try {
    return new TextDecoder(charset ?? "utf-8").decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

function quotedPrintable(text: string): Buffer {
  const soft = text.replace(/=\r?\n/g, "");
  const out: number[] = [];
  for (let i = 0; i < soft.length; i++) {
    const hex = soft.slice(i + 1, i + 3);
    if (soft[i] === "=" && /^[0-9A-Fa-f]{2}$/.test(hex)) {
      out.push(Number.parseInt(hex, 16));
      i += 2;
    } else out.push(soft.charCodeAt(i) & 0xff);
  }
  return Buffer.from(out);
}

function decodeWords(value: string): string {
  return Buffer.from(value, "latin1")
    .toString("utf8")
    .replace(/\?=\s+=\?/g, "?==?")
    .replace(/=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g, (_, charset: string, how: string, text: string) =>
      decodeCharset(
        how.toUpperCase() === "B" ? Buffer.from(text, "base64") : quotedPrintable(text.replace(/_/g, " ")),
        charset,
      ),
    );
}

function addresses(value: string): string[] {
  const out: string[] = [];
  let current = "";
  let quoted = false;
  let angle = 0;
  for (const ch of value) {
    if (ch === '"') quoted = !quoted;
    if (!quoted && ch === "<") angle++;
    if (!quoted && ch === ">") angle = Math.max(0, angle - 1);
    if (ch === "," && !quoted && !angle) {
      out.push(current);
      current = "";
    } else current += ch;
  }
  out.push(current);
  return out.map((a) => a.trim()).filter(Boolean);
}

function htmlToText(html: string): string {
  return html
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n");
}

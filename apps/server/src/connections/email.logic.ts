import { EmailDraft } from "@chitti/core/protocol";

type GmailSend =
  | { draftId: string }
  | { email: EmailDraft | null; attachments: string[]; reference?: [string, string] };

const MAX_BODY = 12_000;

export function gmailSendOf(method: string, args: Record<string, unknown>): GmailSend | null {
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  const list = (value: unknown) =>
    Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  if (method === "GMAIL_SEND_DRAFT") return { draftId: text(args.draft_id) };
  const reply = method === "GMAIL_REPLY_TO_THREAD";
  const forward = method === "GMAIL_FORWARD_MESSAGE";
  if (!reply && !forward && method !== "GMAIL_SEND_EMAIL") return null;
  const recipient = text(args.recipient_email ?? args.to);
  const cc = list(args.cc);
  const bcc = list(args.bcc);
  const to = forward ? list(args.recipients) : [recipient, ...list(args.extra_recipients)].filter(Boolean);
  const body = text(forward ? args.additional_text : reply ? args.message_body : args.body);
  const attachment = args.attachment;
  const attachments = (Array.isArray(attachment) ? attachment : attachment ? [attachment] : []).map((file) =>
    file && typeof file === "object" && "name" in file ? text(file.name) || "Attachment" : "Attachment",
  );
  const parsed = EmailDraft.safeParse({
    from: text(args.from_email) || null,
    to,
    cc,
    bcc,
    subject: reply ? "Reply to Gmail thread" : forward ? "Forward Gmail message" : text(args.subject),
    body: args.is_html ? htmlToText(body) : body,
  });
  const reference: [string, string] | undefined = reply
    ? ["Gmail thread", text(args.thread_id)]
    : forward
      ? ["Forwarded Gmail message", text(args.message_id)]
      : undefined;
  return {
    email: parsed.success && (to.length || cc.length || bcc.length) ? parsed.data : null,
    attachments,
    reference,
  };
}

export function rawOfDraft(value: unknown): string | null {
  try {
    type Draft = { raw?: unknown; message?: { raw?: unknown }; draft?: Draft };
    const result = (typeof value === "string" ? JSON.parse(value) : value) as
      | (Draft & { ok?: boolean; data?: Draft })
      | null;
    const draft = result?.draft ?? result;
    const raw = draft?.message?.raw ?? draft?.raw;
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
  const subject = header("subject");
  if (body.length > MAX_BODY || subject.length > 400) return null;
  return {
    from: header("from") || null,
    to,
    cc,
    ...(bcc.length ? { bcc } : {}),
    subject,
    body,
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

function partsOf(part: Part): Part[] {
  const type = part.headers.get("content-type") ?? "";
  if (!type.toLowerCase().startsWith("multipart/")) return [];
  const boundary = param(type, "boundary");
  if (!boundary) return [];
  const delimiter = boundary.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return part.body
    .split(new RegExp(`^--${delimiter}(?=--[\\t ]*(?:\\r?$)|[\\t ]*\\r?$)`, "m"))
    .slice(1)
    .filter((child) => !child.startsWith("--"))
    .map((child) => parsePart(child.replace(/^\r?\n/, "")))
    .filter((child): child is Part => child !== null);
}

function attachmentOf(part: Part): string | null {
  const disposition = part.headers.get("content-disposition") ?? "";
  const type = part.headers.get("content-type") ?? "text/plain";
  const filename = param(disposition, "filename") ?? param(type, "name");
  if (filename) return decodeWords(filename);
  if (/^attachment\b/i.test(disposition) || !/^(text|multipart)\//i.test(type)) return type.split(";")[0]!;
  return null;
}

export function emailAttachments(raw: string): string[] {
  const root = parsePart(Buffer.from(raw, "base64").toString("latin1"));
  function collect(part: Part): string[] {
    const attachment = attachmentOf(part);
    return attachment ? [attachment] : partsOf(part).flatMap(collect);
  }
  return root ? collect(root) : [];
}

function textOf(part: Part): string | null {
  if (attachmentOf(part)) return null;
  const type = part.headers.get("content-type") ?? "text/plain";
  const mime = type.split(";")[0]!.trim().toLowerCase();
  if (mime.startsWith("multipart/")) {
    const children = partsOf(part);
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

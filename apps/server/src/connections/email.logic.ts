import { addressOf } from "@chitti/core/emailEdit.logic";
import { EmailDraft, type EmailEdit } from "@chitti/core/protocol";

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

export function editableIn(method: string): (keyof EmailEdit)[] {
  return method === "GMAIL_SEND_EMAIL" || method === "GMAIL_SEND_DRAFT"
    ? ["to", "cc", "subject", "body"]
    : ["to", "cc", "body"];
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function changedArgs(method: string, was: EmailEdit, now: EmailEdit): Record<string, unknown> {
  const forward = method === "GMAIL_FORWARD_MESSAGE";
  const body = forward ? "additional_text" : method === "GMAIL_REPLY_TO_THREAD" ? "message_body" : "body";
  const [first, ...others] = now.to;
  return {
    ...(same(was.to, now.to)
      ? {}
      : forward
        ? { recipients: now.to }
        : { recipient_email: first, extra_recipients: others, to: undefined }),
    ...(same(was.cc, now.cc) ? {} : { cc: now.cc }),
    ...(was.subject === now.subject ? {} : { subject: now.subject }),
    ...(was.body === now.body ? {} : { [body]: now.body, ...(forward ? {} : { is_html: false }) }),
  };
}

export function editedSend(method: string, args: Record<string, unknown>, email: EmailDraft, edit: EmailEdit) {
  const changed = { ...args, ...changedArgs(method, email, edit) };
  const built = Object.fromEntries(Object.entries(changed).filter(([, value]) => value !== undefined));
  const goesOut = gmailSendOf(method, built);
  const wanted = gmailSendOf(method, args);
  return goesOut &&
    wanted &&
    "email" in goesOut &&
    "email" in wanted &&
    wanted.email &&
    same(goesOut.email, { ...wanted.email, ...edit }) &&
    same(goesOut.attachments, wanted.attachments)
    ? built
    : null;
}

export function draftUpdate(
  { draftId, mailbox, raw, thread }: { draftId: string; mailbox: string; raw: string; thread: string | null },
  email: EmailDraft,
  edit: EmailEdit,
): Record<string, unknown> {
  const changed = changedArgs("GMAIL_SEND_DRAFT", email, edit);
  return {
    user_id: mailbox,
    draft_id: draftId,
    ...Object.fromEntries(Object.entries(changed).filter(([, value]) => value !== undefined)),
    ...(thread && contentsOf(raw)?.repliesTo ? { thread_id: thread } : {}),
    include_signature: false,
  };
}

const words = (text: string) => text.replace(/\s+/g, " ").trim();
const people = (list: readonly string[] = []) => list.map(addressOf);

export function draftHolds(before: string, after: string, shown: EmailDraft, edit: EmailEdit): boolean {
  const [was, now] = [contentsOf(before), contentsOf(after)];
  const email = emailFromRaw(after);
  if (!was || !now || !email) return false;
  const sender = email.from === null || !shown.from?.includes("@") || addressOf(email.from) === addressOf(shown.from);
  const texts = edit.body === shown.body ? was.texts : now.texts.map(() => words(edit.body));
  return (
    sender &&
    same(people(email.to), people(edit.to)) &&
    same(people(email.cc), people(edit.cc)) &&
    same(people(email.bcc), people(shown.bcc)) &&
    words(email.subject) === words(edit.subject) &&
    now.texts.length > 0 &&
    now.texts.every((text) => texts.includes(text)) &&
    same(now.files, was.files) &&
    now.repliesTo === was.repliesTo
  );
}

type Draft = { raw?: unknown; threadId?: unknown; message?: Draft; draft?: Draft };

export function savedDraftOf(value: unknown): { raw: string; thread: string | null } | null {
  try {
    const result = (typeof value === "string" ? JSON.parse(value) : value) as Draft | null;
    const draft = result?.draft ?? result;
    const raw = draft?.message?.raw ?? draft?.raw;
    const thread = draft?.message?.threadId ?? draft?.threadId;
    return typeof raw === "string" ? { raw, thread: typeof thread === "string" ? thread : null } : null;
  } catch {
    return null;
  }
}

export const rawOfDraft = (value: unknown) => savedDraftOf(value)?.raw ?? null;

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

function contentsOf(raw: string) {
  const root = parsePart(Buffer.from(raw, "base64").toString("latin1"));
  if (!root) return null;
  const texts: string[] = [];
  const files: string[] = [];
  function collect(part: Part) {
    const name = attachmentOf(part);
    const children = name ? [] : partsOf(part);
    if (name) {
      const bytes = decodedBytes(part.body.replace(/\r?\n$/, ""), part.headers.get("content-transfer-encoding") ?? "");
      files.push(`${name} ${new Bun.CryptoHasher("sha256").update(bytes).digest("hex")}`);
    } else if (children.length) children.forEach(collect);
    else texts.push(words(textOf(part) ?? ""));
  }
  collect(root);
  return { texts, files: files.sort(), repliesTo: root.headers.get("in-reply-to") ?? null };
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
  return decodeCharset(decodedBytes(body, encoding), charset);
}

function decodedBytes(body: string, encoding: string): Buffer {
  const how = encoding.trim().toLowerCase();
  if (how === "base64") return Buffer.from(body.replace(/\s+/g, ""), "base64");
  return how === "quoted-printable" ? quotedPrintable(body) : Buffer.from(body, "latin1");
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
    .replace(/&#(\d{1,6});|&#x([\da-f]{1,5});/gi, (_, decimal?: string, hex?: string) =>
      String.fromCodePoint(decimal ? Number(decimal) : Number.parseInt(hex!, 16)),
    )
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n");
}

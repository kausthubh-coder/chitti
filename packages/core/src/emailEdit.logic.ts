import { cardAsked } from "./chat.logic.ts";
import type {
  ApprovalAbout,
  ApprovalCard,
  Card,
  CardAnswer,
  CardState,
  Command,
  EmailDraft,
  EmailEdit,
} from "./protocol.ts";

type EmailAbout = Extract<ApprovalAbout, { kind: "email" }>;
type ApproveAnswer = Extract<CardAnswer, { type: "approve" }>;
export type EmailText = Record<keyof EmailEdit, string>;

export const EMAIL_FIELDS = ["to", "cc", "subject", "body"] as const satisfies readonly (keyof EmailEdit)[];
export const EMAIL_LIMITS = { to: 4000, cc: 4000, subject: 400, body: 12_000 } as const;
const MOST_PEOPLE = 50;
const ADDRESS = /^[^\s@<>(),;:"[\]\\]+@[^\s@<>(),;:"[\]\\]+\.[^\s@<>(),;:"[\]\\.]{2,}$/;
const CONTROL = /\p{Cc}/u;

export const emailAbout = (card: Card): EmailAbout | null =>
  card.type === "approval" && card.about?.kind === "email" ? card.about : null;

export const editableEmail = (card: Card): EmailAbout | null => {
  const about = emailAbout(card);
  return about?.editable?.length ? about : null;
};

export function addressesIn(text: string): string[] {
  const entries: string[] = [];
  let current = "";
  let quoted = false;
  let angle = false;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && (char === "<" || char === ">")) angle = char === "<";
    if (!quoted && !angle && /[,;\n]/.test(char)) {
      entries.push(current);
      current = "";
    } else current += char;
  }
  return [...entries, current].map((entry) => entry.trim()).filter(Boolean);
}

export const addressOf = (entry: string) => (/<([^<>]*)>\s*$/.exec(entry)?.[1] ?? entry).trim().toLowerCase();

const pick = ({ to, cc, subject, body }: EmailEdit): EmailEdit => ({ to, cc, subject, body });
export const sameEmail = (a: EmailEdit, b: EmailEdit) => JSON.stringify(pick(a)) === JSON.stringify(pick(b));

export const textOf = ({ to, cc, subject, body }: EmailDraft): EmailText => ({
  to: to.join(", "),
  cc: cc.join(", "),
  subject,
  body,
});

export function editOf({ email }: EmailAbout, text: EmailText): EmailEdit | undefined {
  const was = textOf(email);
  const edit: EmailEdit = {
    to: text.to === was.to ? email.to : addressesIn(text.to),
    cc: text.cc === was.cc ? email.cc : addressesIn(text.cc),
    subject: text.subject === was.subject ? email.subject : text.subject.trim(),
    body: text.body === was.body ? email.body : text.body.trimEnd(),
  };
  return sameEmail(edit, email) ? undefined : edit;
}

export function editProblem({ email, editable = [] }: EmailAbout, edit: EmailEdit): string | null {
  const locked = EMAIL_FIELDS.find(
    (field) => !editable.includes(field) && JSON.stringify(edit[field]) !== JSON.stringify(email[field]),
  );
  if (locked) return "That part of this email can't be changed here.";
  if (email.to.length && !edit.to.length) return "Add someone in To.";
  if (edit.to.length > MOST_PEOPLE || edit.cc.length > MOST_PEOPLE) return `Send it to at most ${MOST_PEOPLE} people.`;
  const known = new Set([...email.to, ...email.cc]);
  const wrong = [...edit.to, ...edit.cc].find(
    (entry) => !known.has(entry) && (CONTROL.test(entry) || entry.length > 320 || !ADDRESS.test(addressOf(entry))),
  );
  if (wrong) return `"${wrong}" isn't an email address.`;
  if (edit.subject !== email.subject && CONTROL.test(edit.subject)) return "Keep the subject on one line.";
  if (!edit.body.trim() && (email.body.trim() || !edit.subject.trim())) return "Write something in the email first.";
  return null;
}

export function sendEmail(card: Card, text: EmailText | null): { answer: ApproveAnswer; problem: string | null } {
  const about = text && editableEmail(card);
  const email = about ? editOf(about, text) : undefined;
  return {
    answer: { type: "approve", ...(email ? { email } : {}) },
    problem: about && email ? editProblem(about, email) : null,
  };
}

export function answerAll(
  { botId, key }: { botId: string; key: string },
  list: readonly CardState[],
  answer: "approve" | "decline",
  textFor: (id: string) => EmailText | null,
): { command: Command; problem: string | null } {
  const itemIds = list.map(({ id }) => id);
  const mails = answer === "approve" ? list.map(({ id, card }) => ({ id, card, ...sendEmail(card, textFor(id)) })) : [];
  const wrong = mails.find(({ problem }) => problem);
  const emails = Object.fromEntries(mails.flatMap(({ id, answer: { email } }) => (email ? [[id, email]] : [])));
  return {
    problem: wrong ? `${cardAsked(wrong.card)} ${wrong.problem}` : null,
    command:
      itemIds.length > 1
        ? {
            type: "card.answerGroup",
            botId,
            key,
            itemIds,
            answer,
            ...(Object.keys(emails).length ? { emails } : {}),
          }
        : { type: "card.answer", botId, itemId: itemIds[0]!, answer: mails[0]?.answer ?? { type: "decline" } },
  };
}

export function cardAsSent<T extends Card>(card: T, answer: CardAnswer | null | undefined): T {
  const about = emailAbout(card);
  if (!about || about.before || answer?.type !== "approve" || !answer.email) return card;
  return {
    ...card,
    about: { ...about, email: { ...about.email, ...answer.email }, before: pick(about.email) },
  };
}

export const emailWords = ({ to, cc, subject, body }: EmailEdit) =>
  [`To: ${to.join(", ")}`, ...(cc.length ? [`Cc: ${cc.join(", ")}`] : []), `Subject: ${subject}`, "", body].join("\n");

const OTHER_MESSAGE = ["Gmail thread", "Forwarded Gmail message"];

export function emailHead(card: ApprovalCard): { heading: string; about: string | null; subject: string | null } {
  const reference = card.rows.find(([label]) => OTHER_MESSAGE.includes(label))?.[0];
  const subject = card.about?.kind === "email" ? card.about.email.subject : "";
  if (reference)
    return { heading: reference === "Gmail thread" ? "Reply" : "Forward", about: card.title, subject: null };
  const heading = /^re:/i.test(subject) ? "Reply" : /^fwd?:/i.test(subject) ? "Forward" : "New email";
  return { heading, about: null, subject: subject || "No subject" };
}

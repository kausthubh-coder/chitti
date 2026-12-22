import type { ApprovalCard } from "@chitti/core/protocol";
import { nameWords, peopleIn, sameAddress } from "./people.logic.ts";

export type Target = { action: ApprovalCard["action"]; people: string[]; place: string | null };

const RECIPIENT = /^(to|cc|bcc|recipients?|send to)$/i;
const isAddress = (text: string) => text.includes("@") || text.replace(/\D/g, "").length >= 7;

function personKey(entry: string): string {
  const [person] = peopleIn(entry);
  if (person) return sameAddress(person.address);
  return isAddress(entry) ? sameAddress(entry) : entry.trim().toLowerCase();
}

export function targetOf({ action, about, rows, site, scope }: ApprovalCard): Target {
  const email = about?.kind === "email" ? about.email : null;
  const listed = rows.filter(([label]) => RECIPIENT.test(label.trim())).flatMap(([, value]) => value.split(/[,;]/));
  const before = about?.kind === "email" ? about.before : undefined;
  const people = [
    ...(email ? [...email.to, ...email.cc, ...(email.bcc ?? [])] : []),
    ...(before ? [...before.to, ...before.cc] : []),
    ...listed,
  ]
    .filter((entry) => entry.trim())
    .map(personKey);
  const host = site ? (URL.parse(site)?.hostname.replace(/^www\./, "") ?? site) : null;
  const place = host || (scope?.where.type === "app" ? scope.where.app : null);
  return { action, people: [...new Set(people)], place };
}

function maybeSamePerson(a: string, b: string): boolean {
  if (a === b || isAddress(a) !== isAddress(b)) return true;
  const words = nameWords(b);
  return !isAddress(a) && [...nameWords(a)].some((word) => words.has(word));
}

export function sameTarget(a: Target, b: Target): boolean {
  if (a.people.length && b.people.length)
    return a.people.some((one) => b.people.some((other) => maybeSamePerson(one, other)));
  if (a.action === "send" && b.action === "send") return true;
  return !a.place || !b.place || a.place === b.place;
}

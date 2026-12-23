import type { FieldName, PageFields } from "./loginFields.ts";

export type Visited = { host: string; entries: { id: number; host: string }[] };
export type SignInStep = {
  tab: string;
  host: string;
  entries: number[];
  from: FieldName;
  codeRefs: string[] | null;
};

const ORDER: FieldName[] = ["username", "password", "code"];
const ONLY_FOR_SIGNING_IN = /^(accounts|log-?in|log-?on|sign-?in|sign-?on|auth|sso|idp)\./;

export const onlyForSigningIn = (host: string) => ONLY_FOR_SIGNING_IN.test(host);

export const hasFields = (page: PageFields) => page.controls.some((control) => control.kind === "field");

const at = (tab: string, { host, entries }: Visited) => ({ tab, host, entries: entries.map(({ id }) => id) });

export const firstStep = (tab: string, visited: Visited): SignInStep => ({
  ...at(tab, visited),
  from: "username",
  codeRefs: null,
});

export function stillThere(step: SignInStep, tab: string, visited: Visited) {
  const since = visited.entries.filter(({ id }) => !step.entries.includes(id));
  return step.tab === tab && visited.host === step.host && since.every(({ host }) => host === step.host);
}

export function mayFill(step: SignInStep, fields: Partial<Record<FieldName, string>>) {
  const names = ORDER.filter((name) => fields[name]);
  if (names.some((name) => ORDER.indexOf(name) < ORDER.indexOf(step.from))) return false;
  return !step.codeRefs || (fields.code !== undefined && step.codeRefs.includes(fields.code));
}

export function stepAfter(
  step: SignInStep,
  filled: FieldName[],
  after: PageFields,
  visited: Visited,
): SignInStep | null {
  const signInOnly = onlyForSigningIn(visited.host);
  const next = { ...step, ...at(step.tab, visited) };
  const fields = after.controls.filter(({ kind }) => kind === "field");
  const passwordIn = filled.includes("password") || filled.includes("code") || step.from === "code";
  if (fields.some(({ type }) => type === "password")) return passwordIn ? next : { ...next, from: "password" };
  if (!passwordIn) {
    if (fields.length) return next;
    return signInOnly || visited.host === step.host ? { ...next, from: "password" } : null;
  }
  if (!fields.length && (filled.includes("code") || !signInOnly)) return null;
  return { ...next, from: "code", codeRefs: signInOnly ? null : fields.map(({ ref }) => ref) };
}

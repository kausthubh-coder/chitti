import type { Target } from "./chittiChrome.ts";
import type { Starts } from "./emailedCode.logic.ts";
import type { FillResult, FoundControls, PageFields, SignInPage, StepField } from "./loginFields.ts";
import type { LoginItem } from "./vault.ts";

export const DECLINED = "Login permission declined.";

export class LoginRevoked extends Error {}

export const BOT_CHECK =
  "This page has a bot check, and only he may pass one: never try it, reload around it or look for another way in. Call need_you for this tab with waiting: the names of the applications that wait for it. Leave the tab open and go on with the others.";

export type StepInput = { site: string; tab?: string; fields?: Partial<Record<StepField, string>> };

export type Form = {
  tab: SignInPage;
  page: PageFields;
  target: Target;
  host: string;
  found: FoundControls;
  codeKeys: { site: string; tab: string; form: string };
  starts: Starts;
  signal: AbortSignal;
  permitted: () => void;
  check: () => void;
  use: (login: LoginItem) => void;
  at: (stage: "vault" | "fill") => void;
  locate: () => Promise<FoundControls | null>;
  changed: () => Promise<string>;
  shown: (what: string, result: FillResult, before: PageFields, next?: string) => Promise<string>;
};

export type FormTool = {
  retry: string;
  nothingHere: (host: string, signingIn: boolean) => string;
  fill: (form: Form) => Promise<string>;
};

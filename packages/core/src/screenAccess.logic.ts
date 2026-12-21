import { type ApprovalCard, type Bot, DEFAULT_SCREEN_ACCESS, type RunOrigin, type ScreenAccess } from "./protocol.ts";
import { ruleForOrigin } from "./rules.logic.ts";

export const NEW_BOT_SCREEN_ACCESS: ScreenAccess = { ...DEFAULT_SCREEN_ACCESS, downloads: "ask" };

export const screenAccessOf = (bot: Pick<Bot, "screenAccess">): ScreenAccess =>
  bot.screenAccess ?? DEFAULT_SCREEN_ACCESS;

type Option = { value: string; label: string };

export type ScreenControl = {
  key: keyof ScreenAccess;
  label: string;
  detail: string;
  options: Option[];
  value: string;
  pick: (value: string) => ScreenAccess;
};

const DOWNLOADS: Option[] = [
  { value: "ask", label: "Ask" },
  { value: "allow", label: "Allow" },
  { value: "deny", label: "Never" },
];

export function screenControls(access: ScreenAccess): ScreenControl[] {
  return [
    {
      key: "browser",
      label: "Chrome",
      detail: access.browser ? "Its own profile and sign-ins" : "Can't open Chrome",
      options: [
        { value: "on", label: "On" },
        { value: "off", label: "Off" },
      ],
      value: access.browser ? "on" : "off",
      pick: (value) => ({ ...access, browser: value === "on" }),
    },
    {
      key: "mac",
      label: "Mac apps",
      detail: access.mac ? "You approve each app first" : "Can't use Mac apps",
      options: [
        { value: "ask", label: "Ask" },
        { value: "off", label: "Off" },
      ],
      value: access.mac ? "ask" : "off",
      pick: (value) => ({ ...access, mac: value === "ask" }),
    },
    {
      key: "downloads",
      label: "Downloads",
      detail:
        access.downloads === "ask"
          ? "Asks before saving a file"
          : access.downloads === "allow"
            ? "Saves files without asking"
            : "Never saves files",
      options: DOWNLOADS,
      value: access.downloads,
      pick: (value) => ({ ...access, downloads: value === "allow" ? "allow" : value === "deny" ? "deny" : "ask" }),
    },
    {
      key: "forms",
      label: "Forms and uploads",
      detail:
        access.forms === "allow"
          ? "Submits forms and shares its files itself. Payments, sends, posts and deletes still ask"
          : "Asks before it submits a form or shares a file",
      options: [
        { value: "ask", label: "Ask" },
        { value: "allow", label: "Allow" },
      ],
      value: access.forms === "allow" ? "allow" : "ask",
      pick: (value) => ({ ...access, forms: value === "allow" ? "allow" : "ask" }),
    },
  ];
}

const STILL_ASKS =
  /\b(pay|payment|buy|purchase|order|checkout|subscribe|donate|book|booking|reserve|upgrade|confirm|delete|remove|send|post|publish)\b/i;

export function formsUnasked(
  access: ScreenAccess,
  origin: RunOrigin,
  card: Pick<ApprovalCard, "action" | "screenAction">,
): boolean {
  const action = card.screenAction;
  return (
    access.forms === "allow" &&
    ruleForOrigin(origin, "allow", "submit") === "allow" &&
    action?.kind === "tab" &&
    (card.action === "submit" || (card.action === "other" && !!action.file)) &&
    !STILL_ASKS.test(action.control)
  );
}

export const formsAlwaysOffered = (
  access: ScreenAccess,
  card: Pick<ApprovalCard, "action" | "screenAction" | "origin">,
): boolean =>
  access.forms !== "allow" && !!card.origin && formsUnasked({ ...access, forms: "allow" }, card.origin, card);

export const FORMS_ALWAYS_DETAIL =
  "It submits forms and shares its own files without asking. Payments, sends, posts and deletes still ask.";

export function screenSummary(access: ScreenAccess) {
  const parts = [
    access.browser ? "Chrome" : null,
    access.mac ? "Mac apps" : null,
    access.downloads === "deny" ? null : `downloads ${access.downloads === "ask" ? "ask first" : "allowed"}`,
    access.forms === "allow" ? "forms without asking" : null,
  ].filter(Boolean);
  return parts.length ? parts.join(", ").replace(/^./, (first) => first.toUpperCase()) : "No screen access";
}

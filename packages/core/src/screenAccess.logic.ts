import { type ApprovalCard, type Bot, DEFAULT_SCREEN_ACCESS, type RunOrigin, type ScreenAccess } from "./protocol.ts";
import { ruleForOrigin } from "./rules.logic.ts";

export const NEW_BOT_SCREEN_ACCESS: ScreenAccess = { ...DEFAULT_SCREEN_ACCESS, downloads: "ask" };

export const screenAccessOf = (bot: Pick<Bot, "screenAccess">): ScreenAccess =>
  bot.screenAccess ?? DEFAULT_SCREEN_ACCESS;

type Option = { value: string; label: string };

export type ScreenControl = {
  key: Exclude<keyof ScreenAccess, "scripts"> | "internet" | "folders";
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
  const scripts = scriptGrantOf(access);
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
    {
      key: "internet",
      label: "Script internet",
      detail: scripts.internet ? "Its scripts can reach any site" : "Its scripts stay offline",
      options: [
        { value: "off", label: "Off" },
        { value: "on", label: "On" },
      ],
      value: scripts.internet ? "on" : "off",
      pick: (value) => withScripts(access, { ...scripts, internet: value === "on" }),
    },
    ...(scripts.folders.length
      ? [
          {
            key: "folders" as const,
            label: "Script folders",
            detail: `Its scripts can also write in ${scripts.folders.map(shortPath).join(", ")}`,
            options: [
              { value: "allowed", label: "Allowed" },
              { value: "remove", label: "Remove" },
            ],
            value: "allowed",
            pick: (value: string) => (value === "remove" ? withScripts(access, { ...scripts, folders: [] }) : access),
          },
        ]
      : []),
  ];
}

export const MAX_SCRIPT_FOLDERS = 4;

export type ScriptGrant = { internet: boolean; folders: string[] };
export type ScriptAsk = NonNullable<ApprovalCard["scriptAccess"]>;

export const scriptGrantOf = (access: ScreenAccess): ScriptGrant => ({
  internet: access.scripts?.internet === true,
  folders: access.scripts?.folders ?? [],
});

export function withScripts(access: ScreenAccess, grant: ScriptGrant): ScreenAccess {
  const { scripts: _, ...rest } = access;
  const folders = [...new Set(grant.folders)].slice(-MAX_SCRIPT_FOLDERS);
  if (!grant.internet && !folders.length) return rest;
  return {
    ...rest,
    scripts: { ...(grant.internet ? { internet: true as const } : {}), ...(folders.length ? { folders } : {}) },
  };
}

export function grantScripts(access: ScreenAccess, ask: ScriptAsk): ScreenAccess {
  const scripts = scriptGrantOf(access);
  return withScripts(access, {
    internet: scripts.internet || ask.internet === true,
    folders: ask.folder ? [...scripts.folders, ask.folder] : scripts.folders,
  });
}

export function scriptsMissing(access: ScreenAccess, ask: ScriptAsk): ScriptAsk | null {
  const scripts = scriptGrantOf(access);
  const missing: ScriptAsk = {
    ...(ask.internet && !scripts.internet ? { internet: true as const } : {}),
    ...(ask.folder && !scripts.folders.includes(ask.folder) ? { folder: ask.folder } : {}),
  };
  return missing.internet || missing.folder ? missing : null;
}

export const shortPath = (path: string) => path.replace(/^\/Users\/[^/]+(?=\/|$)/, "~");

export function scriptsCan(grant: ScriptGrant): string | null {
  const parts = [
    grant.internet ? "reach the internet" : null,
    grant.folders.length ? `write in ${grant.folders.map(shortPath).join(", ")}` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(" and ") : null;
}

export const askedGrant = (ask: ScriptAsk): ScriptGrant => ({
  internet: ask.internet === true,
  folders: ask.folder ? [ask.folder] : [],
});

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
    access.scripts?.internet ? "script internet" : null,
    access.scripts?.folders?.length ? `scripts write in ${access.scripts.folders.map(shortPath).join(", ")}` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(", ").replace(/^./, (first) => first.toUpperCase()) : "No screen access";
}

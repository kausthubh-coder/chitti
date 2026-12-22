import { type ApprovalCard, type Bot, DEFAULT_SCREEN_ACCESS, type ScreenAccess } from "./protocol.ts";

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
  { value: "ask", label: "Asks you" },
  { value: "allow", label: "Does it" },
  { value: "deny", label: "Never" },
];

export function screenControls(access: ScreenAccess): ScreenControl[] {
  const scripts = scriptGrantOf(access);
  return [
    {
      key: "browser",
      label: "Chrome",
      detail: access.browser ? "Its own sign-ins, not yours" : "It can't open Chrome",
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
      detail: access.mac ? "You allow each app first" : "It can't use Mac apps",
      options: [
        { value: "ask", label: "Asks you" },
        { value: "off", label: "Off" },
      ],
      value: access.mac ? "ask" : "off",
      pick: (value) => ({ ...access, mac: value === "ask" }),
    },
    {
      key: "downloads",
      label: "Save files",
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
      key: "internet",
      label: "Internet for scripts",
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
            label: "Folders for scripts",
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

export function screenSummary(access: ScreenAccess) {
  const parts = [
    access.browser ? "Chrome" : null,
    access.mac ? "Mac apps" : null,
    access.downloads === "deny" ? null : `downloads ${access.downloads === "ask" ? "ask first" : "allowed"}`,
    access.scripts?.internet ? "script internet" : null,
    access.scripts?.folders?.length ? `scripts write in ${access.scripts.folders.map(shortPath).join(", ")}` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(", ").replace(/^./, (first) => first.toUpperCase()) : "No screen access";
}

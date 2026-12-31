import { canUse } from "@chitti/core/access.logic";
import type { AccountHealth, AppState } from "@chitti/core/protocol";

export type Connected = AccountHealth | "gone";
type View = Pick<AppState, "accountHealth">;

const mayUse = (apps: readonly string[], path: string) => {
  const [app = "", account = ""] = path.split("/");
  return canUse(apps, app, account);
};

export const askForAccess = (path: string) =>
  `The manager can call request_account_access with account="${path}" and a short reason in why.`;

export function namesOf(state: View, path: string, identity: string | undefined): string[] {
  const address = identity?.toLowerCase();
  const app = `${path.split("/")[0]}/`;
  if (!address) return [];
  return Object.keys(state.accountHealth).filter(
    (other) =>
      other !== path && other.startsWith(app) && state.accountHealth[other]?.identity?.toLowerCase() === address,
  );
}

export function sameAddress(state: View, apps: readonly string[], path: string): string | null {
  if (!mayUse(apps, path)) return null;
  const twin = namesOf(state, path, state.accountHealth[path]?.identity).find(
    (other) => state.accountHealth[other]?.health === "working",
  );
  if (!twin) return null;
  return `${twin} is the same address and is working. ${mayUse(apps, twin) ? "Use that one." : askForAccess(twin)} Don't ask him to sign in.`;
}

export function reconnectStep(state: View, apps: readonly string[], path: string, connected: "signin" | "gone") {
  const twin = sameAddress(state, apps, path);
  if (twin) return twin;
  if (connected === "signin") return `The manager calls connect_app with reconnect="${path}".`;
  const again = state.accountHealth[path] ? `reconnect="${path}"` : `app="${path.split("/")[0]}"`;
  return `If he says it's connected, look for it under another name in account_tools. If it isn't there, the manager calls connect_app with ${again}.`;
}

export function accountNote(state: View, apps: readonly string[], path: string, connected: Connected): string | null {
  const access = mayUse(apps, path);
  switch (connected) {
    case "working":
      return access ? null : `access required. ${askForAccess(path)}`;
    case "failing":
      return access
        ? "failing. You have access, but its last call failed. Try again later."
        : "failing, and you don't have access either. Check again later, then ask for access.";
    case "signin":
      return access
        ? `needs sign-in. You have access. ${reconnectStep(state, apps, path, "signin")}`
        : `needs sign-in, and you don't have access either. The manager calls connect_app with reconnect="${path}" first, and request_account_access once it works.`;
    case "gone":
      return `not connected to Chitti any more. ${reconnectStep(state, apps, path, "gone")}`;
  }
}

export const knownAccount = (state: Pick<AppState, "accountHealth" | "bots">, path: string) =>
  path in state.accountHealth || Object.values(state.bots).some(({ bot }) => bot.apps.includes(path));

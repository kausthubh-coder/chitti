import { ENROLLMENT_CODE_LENGTH } from "@chitti/core/enrollment.logic";
import type { DeviceRoute } from "@chitti/core/protocol";
import type { EnrolResult } from "../../../modules/chitti-notifications";
import type { RouteSwitch } from "../../lib/routePicker.logic";

export type ConnectOutcome = EnrolResult | "offline";

export type ConnectProblem = { on: "code" | "form"; text: string; retryAt?: number };

export const RETRY_AFTER_LIMIT_MS = 60_000;

export function codeProblem(code: string): ConnectProblem | null {
  if (code.length === ENROLLMENT_CODE_LENGTH) return null;
  return { on: "code", text: "Enter all 16 characters of the code." };
}

export function connectProblem(outcome: ConnectOutcome, now: number, hasTailscale = true): ConnectProblem | null {
  const fallback = hasTailscale ? " Use Tailscale instead." : "";
  switch (outcome) {
    case "connected":
    case "pending":
      return null;
    case "invalid":
      return {
        on: "code",
        text: "That code didn't work. It may have expired or been used. Get a new one in Settings, Mac and devices.",
      };
    case "limited":
      return {
        on: "form",
        text: "Too many tries. Wait a minute, then try again.",
        retryAt: now + RETRY_AFTER_LIMIT_MS,
      };
    case "offline":
      return { on: "form", text: "Couldn't reach Chitti. Check your connection and try again." };
    case "no-key":
      return {
        on: "form",
        text: `This phone couldn't make a secure key for Chitti, so it can't use the public link.${fallback}`,
      };
    case "unavailable":
      return { on: "form", text: `This build can't connect with a code.${fallback}` };
  }
}

export type MacRoute = "public" | "tailscale" | "custom";

export function macRoute(server: string, publicServer: string, tailscaleServer: string | null): MacRoute {
  if (server === publicServer) return "public";
  if (server === tailscaleServer) return "tailscale";
  return "custom";
}

export function hostOf(server: string) {
  try {
    return new URL(server).host;
  } catch {
    return server;
  }
}

export const routeName = (route: DeviceRoute) => (route === "tailscale" ? "Tailscale" : "Cloudflare");

export const matchLabel = (match: string) => `${match.slice(0, 3)} ${match.slice(3)}`;

export function switchLine(change: RouteSwitch, time: string) {
  if (change.reason === "manual") return `You switched to ${routeName(change.to)} at ${time}.`;
  if (change.reason === "tailscale-available") return `Moved back to Tailscale at ${time}, when it answered again.`;
  return `Switched from ${routeName(change.from)} at ${time}. It moves back when Tailscale answers again.`;
}

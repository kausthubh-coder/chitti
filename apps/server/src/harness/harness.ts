import type { HarnessName, ModelSettings, Step } from "@chitti/core/protocol";
import type { ScriptGrant } from "@chitti/core/screenAccess.logic";
import type { WorkerKind } from "../bots/workers.logic.ts";
import type { CallGate } from "../restart/safePoint.ts";

export type ToolServer = {
  url: string;
  token: string;
  agent: string;
  names?: () => string[];
  endWaits?: (reason: string | null) => void;
};

export type TurnRequest = {
  model?: WorkerKind;
  effort?: ModelSettings["effort"];
  answerId?: string;
  session: string | null;
  cwd: string;
  instructions: string;
  text: string;
  images: string[];
  tools: ToolServer;
  openWork?: () => string[];
  computer?: boolean;
  browser: { socket: string } | null;
  scripts?: ScriptGrant;
  calls?: CallGate;
  keepWarm?: boolean;
  signal: AbortSignal;
};

export const TOOL_WAIT_MS = 24 * 60 * 60_000;

export type LimitWindow = { id: string; label: string; usedPercent: number; resetsAt: number | null };

export type Limits = { harness: HarnessName; windows: LimitWindow[]; blocked: boolean; at: number; resetsAt?: number };

export type Account = { signedIn: boolean | null; name: string | null; plan: string | null };

export type SignIn = { url: string; code?: string; finish: (code: string) => Promise<void>; done: Promise<void> };

export function answerInput(request: Pick<TurnRequest, "answerId" | "text">) {
  if (!request.answerId) return request.text;
  return `[Card answer delivery ${request.answerId}. If you have already handled this delivery, do not repeat the action.]
${request.text}`;
}

export type HarnessEvent =
  | { type: "accepted" }
  | { type: "read"; id: string }
  | { type: "session"; session: string }
  | { type: "text"; itemId: string; text: string; done: boolean }
  | { type: "step"; itemId: string; step: Step; browserPending?: true }
  | { type: "browser.step.finished"; itemId: string }
  | { type: "context"; usedTokens: number; windowTokens: number | null }
  | { type: "limits"; limits: Limits };

export type TurnFailure = "limit" | "login" | "model" | "outage" | "session" | "unconfirmed" | "failed";

export type TurnResult = {
  session: string;
  status: "completed" | "interrupted" | "failed";
  error: string | null;
  failure?: TurnFailure;
};

export class HarnessError extends Error {
  constructor(
    readonly failure: TurnFailure,
    message: string,
  ) {
    super(message);
  }
}

export interface Harness {
  readonly name: HarnessName;
  readonly computerUse?: boolean;
  run(request: TurnRequest, emit: (event: HarnessEvent) => void): Promise<TurnResult>;
  steer(session: string, text: string, images: string[], id?: string): Promise<boolean>;
  quick?(request: { instructions: string; text: string; signal: AbortSignal }): Promise<string>;
  limits(): Promise<Limits | null>;
  account(): Promise<Account | null>;
  signIn(): Promise<SignIn>;
  close(): Promise<void>;
}

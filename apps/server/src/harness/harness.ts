import type { HarnessName, Step } from "@chitti/core/protocol";

export type ToolServer = { url: string; token: string };

export type TurnRequest = {
  model?: string;
  session: string | null;
  cwd: string;
  instructions: string;
  text: string;
  images: string[];
  tools: ToolServer;
  browser: { socket: string } | null;
  signal: AbortSignal;
};

export type LimitWindow = { id: string; label: string; usedPercent: number; resetsAt: number | null };

export type Limits = { harness: HarnessName; windows: LimitWindow[]; blocked: boolean; at: number };

export type HarnessEvent =
  | { type: "session"; session: string }
  | { type: "text"; itemId: string; text: string; done: boolean }
  | { type: "step"; itemId: string; step: Step }
  | { type: "context"; usedTokens: number; windowTokens: number | null }
  | { type: "limits"; limits: Limits };

export type TurnResult = { session: string; status: "completed" | "interrupted" | "failed"; error: string | null };

export interface Harness {
  readonly name: HarnessName;
  run(request: TurnRequest, emit: (event: HarnessEvent) => void): Promise<TurnResult>;
  steer(session: string, text: string, images: string[]): Promise<boolean>;
  limits(): Promise<Limits | null>;
  close(): Promise<void>;
}

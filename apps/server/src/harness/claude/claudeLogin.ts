import { tmpdir } from "node:os";
import { type Query, query, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import type { Account, LimitWindow, SignIn } from "../harness.ts";

export const SIGN_IN_MS = 10 * 60_000;
const READ_MS = 30_000;

export const WINDOW_LABELS: Record<string, string> = {
  five_hour: "5-hour",
  seven_day: "weekly",
  seven_day_opus: "weekly Opus",
  seven_day_sonnet: "weekly Sonnet",
};

export function claudeEnvironment(folder: string | null) {
  const { HOME, PATH, USER, LOGNAME, SHELL, LANG, TMPDIR, LC_ALL, TERM } = process.env;
  return {
    HOME,
    PATH,
    USER,
    LOGNAME,
    SHELL,
    LANG,
    TMPDIR,
    LC_ALL,
    TERM,
    CLAUDE_CONFIG_DIR: folder ?? undefined,
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
    ENABLE_CLAUDEAI_MCP_SERVERS: "false",
  };
}

type SignInQuery = Query & {
  claudeAuthenticate(withClaudeAi: boolean): Promise<{ manualUrl: string }>;
  claudeOAuthCallback(code: string, state: string): Promise<unknown>;
  claudeOAuthWaitForCompletion(): Promise<unknown>;
};

function openClaude(folder: string | null, forMs: number) {
  const abortController = new AbortController();
  const closed = new Promise<void>((resolve) =>
    abortController.signal.addEventListener("abort", () => resolve(), { once: true }),
  );
  const timer = setTimeout(() => abortController.abort(), forMs);
  const nothing: AsyncIterable<SDKUserMessage> = {
    [Symbol.asyncIterator]: () => ({ next: () => closed.then(() => ({ done: true as const, value: undefined })) }),
  };
  const claude = query({
    prompt: nothing,
    options: {
      abortController,
      cwd: tmpdir(),
      tools: [],
      skills: [],
      settingSources: [],
      strictMcpConfig: true,
      persistSession: false,
      env: claudeEnvironment(folder),
      stderr: () => {},
    },
  }) as SignInQuery;
  return {
    claude,
    close: () => {
      clearTimeout(timer);
      abortController.abort();
    },
  };
}

export async function readClaudeLogin(
  folder: string | null,
): Promise<{ account: Account; windows: LimitWindow[] | null }> {
  const { claude, close } = openClaude(folder, READ_MS);
  try {
    const info = await claude.accountInfo();
    const name = info.email ?? null;
    const plan = info.subscriptionType ?? null;
    if (!name && (info.tokenSource ?? "none") === "none")
      return { account: { signedIn: false, name: null, plan: null }, windows: null };
    const usage = await claude.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true });
    if (!usage.rate_limits_available || !usage.rate_limits)
      return { account: { signedIn: null, name, plan }, windows: null };
    const windows = Object.entries(usage.rate_limits).flatMap(([id, window]) => {
      const label = WINDOW_LABELS[id];
      if (!label || !window || !("resets_at" in window) || window.utilization === null) return [];
      return [
        {
          id,
          label,
          usedPercent: Math.round(window.utilization),
          resetsAt: window.resets_at ? Date.parse(window.resets_at) : null,
        },
      ];
    });
    return { account: { signedIn: true, name, plan }, windows };
  } finally {
    close();
  }
}

export async function signInToClaude(folder: string | null): Promise<SignIn> {
  const { claude, close } = openClaude(folder, SIGN_IN_MS);
  try {
    const { manualUrl } = await claude.claudeAuthenticate(true);
    const done = claude.claudeOAuthWaitForCompletion().then(close, () => {
      close();
      throw new Error("Claude did not finish the sign-in. Start it again.");
    });
    done.catch(() => {});
    return {
      url: manualUrl,
      done,
      async finish(pasted) {
        const [code, state] = pasted.trim().split("#");
        if (!code || !state) throw new Error("Paste the whole code from the Claude page.");
        await claude.claudeOAuthCallback(code, state).catch(() => {
          throw new Error("Claude did not accept that code. Start the sign-in again.");
        });
        await done;
      },
    };
  } catch (error) {
    close();
    throw error;
  }
}

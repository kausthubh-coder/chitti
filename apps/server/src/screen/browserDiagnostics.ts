import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BotId } from "@chitti/core/protocol";
import { z } from "zod";

const LIMIT = 50;
const sample = z.object({
  at: z.number().int().nonnegative(),
  phase: z.enum([
    "list",
    "monitor",
    "attach",
    "probe",
    "loading",
    "reattach",
    "reload",
    "reopen",
    "recovery",
    "recheck",
  ]),
  durationMs: z.number().int().nonnegative(),
  outcome: z.enum([
    "crashed",
    "timeout",
    "failed",
    "responsive",
    "recovered",
    "blocked",
    "blocked-after-write",
    "unsafe-to-reload",
    "tab-gone",
  ]),
});
const records = z.array(sample).max(LIMIT);
export type BrowserDiagnostic = z.infer<typeof sample>;
export type BrowserDiagnostics = ReturnType<typeof createBrowserDiagnostics>;

function guidance({ phase, outcome }: BrowserDiagnostic) {
  if (phase === "monitor") return "Check the background tab before using it. Leave the current tab open.";
  if (outcome === "blocked-after-write" || outcome === "unsafe-to-reload")
    return "Take over and check whether the submission went through. Do not submit again.";
  if (outcome === "blocked" || (phase === "recheck" && (outcome === "timeout" || outcome === "failed")))
    return "Take over and check the page before giving control back. Do not repeat the last action.";
  if (outcome === "tab-gone") return "The tab closed. Check the result before repeating any action.";
  if (outcome === "responsive" || outcome === "recovered")
    return "Inspect the page and confirm the last action before continuing.";
  return "Wait for recovery and check the latest status before acting.";
}

export function createBrowserDiagnostics(home: string, report?: (line: string) => void) {
  const directory = join(home, "browser-diagnostics");
  function read(file: string) {
    try {
      return records.parse(JSON.parse(readFileSync(file, "utf8")));
    } catch {
      return [];
    }
  }

  return {
    record(botId: string, entry: BrowserDiagnostic) {
      try {
        const file = join(directory, `${BotId.parse(botId)}.json`);
        const next = [sample.parse(entry), ...read(file).slice(0, LIMIT - 1)];
        mkdirSync(directory, { recursive: true, mode: 0o700 });
        const temp = `${file}.tmp`;
        rmSync(temp, { force: true });
        writeFileSync(temp, JSON.stringify(next), { mode: 0o600, flag: "wx" });
        renameSync(temp, file);
      } catch {
        report?.("Chrome diagnostic history could not be saved.");
      }
    },
    history(botId: string) {
      return read(join(directory, `${BotId.parse(botId)}.json`)).map((entry) => ({
        ...entry,
        guidance: guidance(entry),
      }));
    },
  };
}

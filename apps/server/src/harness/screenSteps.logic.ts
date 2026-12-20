import { z } from "zod";
import type { ScreenReceipt } from "../screen/screenJournal.ts";

const Step = z.strictObject({
  code: z.string().min(1).max(12000),
  title: z.string().min(1).max(80).optional(),
});
function schema(surface: string) {
  const browser = surface === "browser";
  return z.strictObject({
    target: z
      .string()
      .min(1)
      .max(512)
      .describe(
        browser
          ? "Exact origin of the single visible tab, for example https://example.org."
          : "Bundle ID of the frontmost Mac app already approved in this turn.",
      ),
    timeout_ms: z
      .number()
      .int()
      .min(250)
      .max(45000)
      .optional()
      .describe("Budget for the whole sequence after obtaining the lease. Defaults to 30 seconds."),
    steps: z
      .array(
        browser
          ? Step.extend({
              wait_for_change_ms: z
                .number()
                .int()
                .min(100)
                .max(2000)
                .optional()
                .describe("Stop if the visible browser image does not change within this time."),
            })
          : Step,
      )
      .min(1)
      .max(8),
  });
}

export function screenStepTool(surface: string | undefined, tools: unknown[]) {
  if (surface !== "browser" && surface !== "computer") return null;
  const js = tools.find((t) => (t as { name?: string })?.name === "js") as
    | { inputSchema?: { properties?: Record<string, { type?: string }>; required?: string[] } }
    | undefined;
  const props = js?.inputSchema?.properties;
  if (
    props?.code?.type !== "string" ||
    props.title?.type !== "string" ||
    js?.inputSchema?.required?.some((k) => k !== "code") ||
    tools.some((t) => (t as { name?: string })?.name === "screen_steps")
  )
    return null;
  const input = schema(surface);
  return {
    tool: {
      name: "screen_steps",
      description:
        "Run a short sequence of js calls on one foreground target. For related reads or reversible edits only. Never include payments, sends, sign-in, submissions, app switches or navigation. Each step is one normal js call under the same permissions. Stops at the first error, target change or missing requested change. Use screen_run_status after interruption. A visual change does not prove an effect.",
      inputSchema: z.toJSONSchema(input, { target: "draft-7" }),
    },
    parse(args: unknown) {
      const parsed = input.safeParse(args);
      if (!parsed.success)
        throw new Error("Invalid screen_steps request. Check the target and all 1–8 steps before sending.");
      const { target, steps } = parsed.data;
      if (surface === "browser") {
        if (!/^https?:\/\//.test(target) || !URL.canParse(target) || new URL(target).origin !== target)
          throw new Error("Use the exact http or https origin, without a path.");
      } else if (!/^[a-zA-Z0-9._-]{1,255}$/.test(target)) throw new Error("Use one approved Mac bundle ID.");
      if (steps.some((step) => !step.code.trim())) throw new Error("A screen step has no code.");
      return {
        timeout: parsed.data.timeout_ms ?? 30_000,
        sequence: {
          target,
          changes: steps.map((step) => ("wait_for_change_ms" in step ? (step.wait_for_change_ms ?? 0) : 0)),
        },
        steps: steps.map(({ code, title }) => ({ code, title })),
      };
    },
  };
}

export function describeRun(run: ScreenReceipt) {
  const note =
    run.status === "complete"
      ? "The tool replied. Verify the actual effect in the app."
      : run.attempted > run.completed
        ? `Step ${run.attempted} may have acted. Check the current state. Do not repeat an uncertain action.`
        : "The next step was not sent. Inspect the target before continuing.";
  return `Screen run ${run.id}: ${run.status}. ${run.completed}/${run.total} steps completed. ${run.changes} requested changes observed. ${note}`;
}

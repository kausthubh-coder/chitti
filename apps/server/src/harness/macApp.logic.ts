import { looksSecret } from "@chitti/core/phone.logic";
import { z } from "zod";

const index = z.number().int().nonnegative().max(1_000_000);
const operation = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("look") }),
  z.strictObject({ type: z.literal("screenshot") }),
  z.strictObject({ type: z.literal("click"), index }),
  z.strictObject({ type: z.literal("scroll"), index, direction: z.enum(["up", "down", "left", "right"]) }),
  z.strictObject({ type: z.literal("set"), index, text: z.string().max(2000) }),
]);
const input = z.strictObject({
  app: z
    .string()
    .trim()
    .min(1)
    .max(160)
    .regex(/^[\p{L}\p{N}][\p{L}\p{N} _.'’&()+-]*$/u),
  frame: z.string().uuid().optional(),
  action: operation,
});

export const macAppTool = {
  name: "mac_app",
  description:
    'Use a named Mac app with per-app approval. Start with {app:"Calculator",action:{type:"look"}}. For a reversible action, pass the same app, the latest frame and an element index from that view. Use click, scroll or set (plain text only). A successful action returns a fresh view. Never enter secrets. Use request_approval with a desktop action for final controls. Use browser_computer for websites.',
  inputSchema: z.toJSONSchema(input, { target: "draft-7" }),
};

const scriptPrompt = z.object({
  connector_id: z.literal("node_repl"),
  codex_approval_kind: z.literal("mcp_tool_call"),
  codex_request_type: z.literal("approval_request"),
  codex_strict_auto_review: z.literal(true),
  tool_name: z.literal("js"),
  tool_params: z.strictObject({ code: z.string(), title: z.string() }),
  sensitive_data: z.never().optional(),
});

export type MacView = { app: string; frame: string; handle: string };

export function macRequest(args: unknown, view: MacView | null) {
  const result = input.safeParse(args);
  if (!result.success) throw new Error("Specify a Mac app and one supported operation. Use look for fresh controls.");
  const { app, action, frame } = result.data;
  if (action.type !== "look" && (!view || app !== view.app || view.frame !== frame))
    throw new Error("The Mac app view changed. Look again before using a control.");
  const handle = action.type === "look" ? `chittiApp${crypto.randomUUID().replaceAll("-", "")}` : view!.handle;
  let code: string;
  switch (action.type) {
    case "look":
      code = `let ${handle} = await cua.getApp(${JSON.stringify(app)});`;
      break;
    case "screenshot":
      code = `await ${handle}.getAXStateAndScreenshot({disableDiffing:true});`;
      break;
    case "click":
    case "scroll":
    case "set": {
      if (action.type === "set" && (looksSecret(action.text) || /[\r\n\0]/.test(action.text)))
        throw new Error("Use a private sign-in card for credentials. Only single-line, non-sensitive text is allowed.");
      const step =
        action.type === "click"
          ? `click(${action.index})`
          : action.type === "scroll"
            ? `scroll(${action.index},${JSON.stringify(action.direction)},1)`
            : `setValue(${action.index},${JSON.stringify(action.text)})`;
      code = `await ${handle}.${step}; await ${handle}.getAXState({disableDiffing:true});`;
      break;
    }
  }
  const title = action.type === "look" ? "Inspecting Mac app" : "Using Mac app";
  const next = { app, handle, frame: crypto.randomUUID() };
  return {
    args: { code, title },
    next,
    matches(raw: unknown) {
      const prompt = scriptPrompt.safeParse(raw);
      return prompt.success && prompt.data.tool_params.code === code && prompt.data.tool_params.title === title;
    },
  };
}

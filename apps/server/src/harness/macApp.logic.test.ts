import { expect, test } from "bun:test";
import { macRequest } from "./macApp.logic.ts";

const look = { app: "Garden", action: { type: "look" } };

test("only the short Mac action assembled by Chitti matches a strict runtime review", () => {
  const request = macRequest(look, null);
  const meta = {
    connector_id: "node_repl",
    codex_approval_kind: "mcp_tool_call",
    codex_request_type: "approval_request",
    codex_strict_auto_review: true,
    tool_name: "js",
    tool_params: request.args,
  };
  expect(request.matches(meta)).toBe(true);
  expect(request.matches({ ...meta, tool_params: { ...request.args, code: request.args.code + " extra()" } })).toBe(
    false,
  );
  expect(request.matches({ ...meta, tool_params: { ...request.args, extra: "arg" } })).toBe(false);
  expect(request.matches({ ...meta, sensitive_data: {} })).toBe(false);
  expect(request.matches({ ...meta, connector_id: "unknown" })).toBe(false);
  expect(request.matches({ ...meta, codex_strict_auto_review: false })).toBe(false);
  expect(() => macRequest({ ...look, app: 'Garden");other("' }, null)).toThrow();
  expect(() => macRequest({ ...look, code: "unrelated()" }, null)).toThrow();
});

test("native input is bound to one current visible control and rejects dangerous or private controls", async () => {
  const request = macRequest(look, null);
  const state =
    "Window: Garden\n0 standard window Garden\n\t1 button Show plant\n\t2 button Submit application\n\t3 secure text field\n\t4 text field Filter\n\t5 button A\n\t5 button B";
  const view = request.next("run1", [{ type: "text", text: state }]);
  const args = { ...look, frame: view.frame, action: { type: "click", index: 1 } };
  for (const index of [2, 3, 5, 6])
    expect(() => macRequest({ ...args, action: { type: "click", index } }, view)).toThrow();
  expect(() => macRequest({ ...args, app: "Other" }, view)).toThrow();
  expect(() => macRequest({ ...args, frame: crypto.randomUUID() }, view)).toThrow();
  expect(() => macRequest({ ...args, action: { type: "set", index: 4, text: "password" } }, view)).toThrow();
  const click = macRequest(args, view);
  const text = '"); doSomethingElse("';
  const set = macRequest({ ...args, action: { type: "set", index: 4, text } }, view);
  const used: unknown[] = [];
  const target = {
    getAXState: async () => state,
    click: async (index: number) => used.push(index),
    setValue: async (index: number, value: string) => used.push([index, value]),
  };
  const run = (code: string) => new Function(view.handle, `return (async()=>{${code}})()`)(target);
  await run(click.args.code);
  await run(set.args.code);
  expect(used).toEqual([1, [4, text]]);
  target.getAXState = async () => state.replace("Show plant", "Pay now");
  await expect(run(click.args.code)).rejects.toThrow("control changed");
  expect(used).toHaveLength(2);
});

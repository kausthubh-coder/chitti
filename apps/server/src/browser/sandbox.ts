import { newAsyncContext } from "quickjs-emscripten";
import { browserError, isBrowserError } from "./document.ts";

const prelude = `
const invoke=(method,args={})=>{
  const response=JSON.parse(bridge(JSON.stringify({method,args})));
  if(response.error)throw Error(response.error);
  return response.value;
};
const logged=[];
const console={log:(...items)=>{logged.push(items.map(i=>typeof i==='string'?i:JSON.stringify(i)).join(' '))}};
const target=t=>/^e\\d+$/.test(t)?{ref:t}:{name:t};
const open=url=>invoke('open',{url}), tabs=()=>invoke('tabs'), use=tab=>invoke('use',{tab}),
  snapshot=(options={})=>invoke('snapshot',options), read=(from=0)=>invoke('read',{from}),
  find=text=>invoke('find',{text}), nodes=(text='',role)=>invoke('nodes',{text,role}),
  act=actions=>invoke('act',{actions:Array.isArray(actions)?actions:[actions]}),
  click=t=>act([{type:'click',...target(t)}]),
  fill=(t,text)=>act((typeof t==='string'?[[t,text]]:Object.entries(t)).map(([key,value])=>({type:'fill',...target(key),text:String(value)})));
`;

const memoryLimit = 16 * 1024 * 1024;
const totalMs = 30_000;
const computeMs = 250;
const callLimit = 100;
const resultLimit = 6000;

export interface ScriptCall {
  value: unknown;
  final?: boolean;
  waitedMs?: number;
  error?: string;
}

export async function runScript(script: string, call: (method: string, args: unknown) => Promise<ScriptCall>) {
  const vm = await newAsyncContext();
  let expires = performance.now() + totalMs;
  let deadline = performance.now() + computeMs;
  let count = 0;
  let stopped = "";
  vm.runtime.setMemoryLimit(memoryLimit);
  vm.runtime.setMaxStackSize(512 * 1024);
  vm.runtime.setInterruptHandler(() => performance.now() > deadline || performance.now() > expires);
  const evaluate = (body: string) =>
    vm.evalCodeAsync(`${prelude}\nJSON.stringify([(()=>{\n${body}\n})() ?? null, logged])`, "script.js");
  const failure = (error: Parameters<typeof vm.dump>[0]) => {
    const detail: unknown = error.consume(vm.dump);
    const { name = "Error", message = "" } = (detail ?? {}) as { name?: string; message?: string };
    return { name, message: String(message).slice(0, 1200) };
  };
  try {
    const bridge = vm.newAsyncifiedFunction("bridge", async (data) => {
      const reply = (value: object) => vm.newString(JSON.stringify(value));
      if (++count > callLimit) stopped ||= `Script stopped after ${callLimit} browser calls.`;
      if (performance.now() > expires) stopped ||= `Script stopped after ${totalMs / 1000} s.`;
      if (stopped) return reply({ error: stopped });
      try {
        const json = vm.getString(data);
        if (json.length > 65536) throw browserError("Too much input for one call.");
        const { method, args } = JSON.parse(json) as { method: string; args: unknown };
        const { value, error, final, waitedMs = 0 } = await call(method, args);
        expires += waitedMs;
        if (final) stopped = error ?? "Script stopped.";
        return reply(error ? { error } : { value });
      } catch (error) {
        return reply({ error: isBrowserError(error) ? error.message : "Browser call failed." });
      } finally {
        deadline = performance.now() + computeMs;
      }
    });
    bridge.consume((fn) => vm.setProp(vm.global, "bridge", fn));
    let result = await evaluate(script);
    if (result.error && count === 0 && /\bawait\b/.test(script)) {
      result.error.dispose();
      deadline = performance.now() + computeMs;
      result = await evaluate(script.replace(/\bawait\s+/g, "").replace(/\basync\s+(?=\(|function|\w+\s*=>)/g, ""));
    }
    if (result.error) {
      const { name, message } = failure(result.error);
      throw browserError(
        stopped ||
          (message === "interrupted"
            ? `Script stopped: it computed for more than ${computeMs} ms without a browser call.`
            : `Script failed after ${count} browser calls. ${name}: ${message}`),
      );
    }
    if (stopped) throw browserError(stopped);
    const [value, logged] = JSON.parse(result.value.consume(vm.getString)) as [unknown, string[]];
    const output = [
      ...logged,
      ...(value === null ? [] : [typeof value === "string" ? value : JSON.stringify(value)]),
    ].join("\n");
    return output.length > resultLimit
      ? `${output.slice(0, resultLimit)}… cut at ${resultLimit} of ${output.length} characters`
      : output;
  } finally {
    vm.dispose();
  }
}

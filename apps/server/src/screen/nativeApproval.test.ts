import { expect, test } from "bun:test";
import { nativeScript, windowIdentityScript } from "./nativeApproval.ts";

const action = { kind: "desktop", bundleId: "com.example.Test", control: "Save" } as const;
const original = { pid: 42, title: "Draft", field: "Original", secure: false, copies: 1 };
function run(state: typeof original, approval?: { review: string; expiresAt: number }) {
  const source = nativeScript(action, approval)
    .replace(
      "const front = () => $.NSWorkspace.sharedWorkspace.frontmostApplication",
      "const front = () => ({processIdentifier:fake.pid,bundleIdentifier:$(bundle)})",
    )
    .replace('Application("System Events").applicationProcesses.whose({ frontmost: true })()', "[processFixture]");
  const script = `
 const fake=${JSON.stringify(state)}
 let clicks=0
 const save={name:()=>"Save",role:()=>"AXButton",enabled:()=>true,position:()=>[1,2],size:()=>[20,20],actions:{byName:name=>({perform:()=>{if(name==="AXPress")clicks++}})}}
 const field={name:()=>"Title",role:()=>"AXTextField",subrole:()=>fake.secure?"AXSecureTextField":null,value:()=>{if(fake.secure)throw Error();return fake.field}}
 const win={name:()=>fake.title,position:()=>[0,0],size:()=>[300,500],entireContents:()=>[field,...Array(fake.copies).fill(save)]}
 const processFixture={unixId:()=>fake.pid,bundleIdentifier:()=>"com.example.Test",windows:()=>[win]}
 const result=${source}
 JSON.stringify({result,clicks})
 `;
  const proc = Bun.spawnSync(["osascript", "-l", "JavaScript", "-e", script]);
  expect(proc.exitCode).toBe(0);
  return JSON.parse(proc.stdout.toString()) as { result: string; clicks: number };
}

test.skipIf(process.platform !== "darwin")(
  "the Mac script binds a single press to the reviewed process, window and fields",
  () => {
    const first = run(original);
    expect(first.clicks).toBe(0);
    const review = Buffer.from(first.result, "base64").toString("hex");
    expect(review).toHaveLength(64);
    const approval = { review, expiresAt: Date.now() + 60_000 };
    expect(run(original, approval)).toEqual({ result: "clicked", clicks: 1 });
    for (const patch of [{ pid: 51 }, { title: "Other" }, { field: "Replacement" }]) {
      expect(run({ ...original, ...patch }, approval)).toEqual({ result: "changed", clicks: 0 });
    }
    expect(run({ ...original, copies: 2 }, approval)).toEqual({ result: "control", clicks: 0 });
    expect(run({ ...original, secure: true }, approval)).toEqual({ result: "secure", clicks: 0 });
    expect(run(original, { review, expiresAt: 0 })).toEqual({ result: "expired", clicks: 0 });
  },
  15000,
);

test.skipIf(process.platform !== "darwin")(
  "Mac sequences distinguish windows in one process without reading window titles",
  () => {
    const run = (pid: number, windowId: number, width: number, other = false) => {
      const front = { bundleIdentifier: other ? "com.example.Other" : action.bundleId, processIdentifier: pid };
      const row = {
        kCGWindowNumber: windowId,
        kCGWindowOwnerPID: pid,
        kCGWindowLayer: 0,
        kCGWindowBounds: { X: -10, Y: 20, Width: width, Height: 500 },
      };
      const source = windowIdentityScript(action.bundleId)
        .replace(
          "const app=()=>$.NSWorkspace.sharedWorkspace.frontmostApplication",
          `const app=()=>({processIdentifier:${pid},bundleIdentifier:$(${JSON.stringify(front.bundleIdentifier)})})`,
        )
        .replace(
          "const windows=()=>ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(17,0)))",
          `const windows=()=>${JSON.stringify([{ ...row, kCGWindowLayer: 1, kCGWindowNumber: 88 }, row])}`,
        );
      expect(source).not.toContain("CopyWindowInfo(");
      expect(source).not.toContain("frontmostApplication");
      const proc = Bun.spawnSync(["osascript", "-l", "JavaScript", "-e", source]);
      expect(proc.exitCode).toBe(0);
      return proc.stdout.toString().trim();
    };
    const first = run(28, 5, 400);
    expect(first).toBe("28,5,-10,20,400,500");
    expect(run(28, 6, 400)).not.toBe(first);
    expect(run(28, 5, 480)).not.toBe(first);
    expect(run(30, 5, 400)).not.toBe(first);
    expect(run(28, 5, 400, true)).toBe("");
    expect(run(28, 0, 400)).toBe("");
  },
  15000,
);

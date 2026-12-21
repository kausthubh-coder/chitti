import { expect, test } from "bun:test";
import { windowIdentityScript } from "./screenObservation.ts";

const action = { bundleId: "com.example.Notes" };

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

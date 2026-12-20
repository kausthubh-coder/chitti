import { APPS, type ScreenApproval } from "@chitti/core/protocol";
import { CHANGED } from "../cards/execution.ts";
import type { Leases } from "../leases/leases.ts";

type DesktopAction = Extract<ScreenApproval, { kind: "desktop" }>;

export function nativeScript(action: DesktopAction, approval?: { review: string; expiresAt: number }) {
  const expected = approval ? Buffer.from(approval.review, "hex").toString("base64") : null;
  return `(() => {
    ObjC.import("Foundation")
    ObjC.import("AppKit")
    ObjC.bindFunction('CC_SHA256', ['void *', ['void *', 'unsigned int', 'void *']])
    const digest = data => {
      const input = $(JSON.stringify(data)).dataUsingEncoding($.NSUTF8StringEncoding)
      const result = $.NSMutableData.dataWithLength(32)
      $.CC_SHA256(input.bytes, input.length, result.mutableBytes)
      return ObjC.unwrap(result.base64EncodedStringWithOptions(0))
    }
    const bundle = ${JSON.stringify(action.bundleId)}
    const control = ${JSON.stringify(action.control)}
    const expected = ${JSON.stringify(expected)}
    const front = () => $.NSWorkspace.sharedWorkspace.frontmostApplication
    const current = () => ObjC.unwrap(front().bundleIdentifier) === bundle && front().processIdentifier === pid
    const pid = front().processIdentifier
    if (!current()) return "changed"
    const processes = Application("System Events").applicationProcesses.whose({ frontmost: true })()
    if (processes.length !== 1 || processes[0].bundleIdentifier() !== bundle || processes[0].unixId() !== pid) return "changed"
    const windows = processes[0].windows()
    if (!windows.length) return "control"
    const window = windows[0]
    const fields = []
    const matches = []
    for (const el of window.entireContents()) {
      const role = el.role()
      if (["AXButton","AXLink","AXMenuItem"].includes(role) && el.enabled() && el.name() === control) {
        matches.push(el)
        fields.push([role,control,el.position(),el.size()])
      }
      if (["AXTextField","AXTextArea","AXComboBox","AXCheckBox","AXRadioButton","AXPopUpButton","AXStaticText"].includes(role)) {
        if (role === "AXTextField" && el.subrole() === "AXSecureTextField") return "secure"
        fields.push([role,el.name(),el.value()])
      }
    }
    if (matches.length !== 1) return "control"
    const fingerprint = digest([bundle,pid,window.name(),window.position(),window.size(),fields])
    if (!current()) return "changed"
    if (expected === null) return fingerprint
    if (expected !== fingerprint || !matches[0].enabled() || matches[0].name() !== control || !current()) return "changed"
    if (Date.now() >= ${approval?.expiresAt ?? 0}) return "expired"
    matches[0].actions.byName("AXPress").perform()
    return "clicked"
  })()`;
}

async function runNative(script: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const proc = Bun.spawn(["/usr/bin/osascript", "-l", "JavaScript", "-e", script], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
  });
  const abort = () => proc.kill();
  const timer = setTimeout(abort, 10000);
  signal.addEventListener("abort", abort, { once: true });
  try {
    const [output, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
    signal.throwIfAborted();
    return code === 0 ? output.trim() : undefined;
  } finally {
    signal.removeEventListener("abort", abort);
    clearTimeout(timer);
  }
}

export function windowIdentityScript(bundleId: string) {
  return `(()=>{
   ObjC.import("AppKit")
   ObjC.import("CoreGraphics")
   const app=()=>$.NSWorkspace.sharedWorkspace.frontmostApplication
   const bundle=${JSON.stringify(bundleId)}
   const front=app()
   const pid=front.processIdentifier
   if(!pid || ObjC.unwrap(front.bundleIdentifier)!==bundle)return ""
   const windows=()=>ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(17,0)))
   const row=windows().find(w=>w.kCGWindowOwnerPID===pid && w.kCGWindowLayer===0 && w.kCGWindowNumber)
   if(!row || !row.kCGWindowBounds)return ""
   const {X,Y,Width,Height}=row.kCGWindowBounds
   const current=app()
   if(ObjC.unwrap(current.bundleIdentifier)!==bundle || current.processIdentifier!==pid)return ""
   if(![X,Y,Width,Height].every(Number.isFinite) || Width<=0 || Height<=0)return ""
   return [pid,row.kCGWindowNumber,X,Y,Width,Height].join(",")
 })()`;
}

export async function frontmostWindow(bundleId: string, signal: AbortSignal) {
  if (!/^[a-zA-Z0-9._-]{1,255}$/.test(bundleId)) return null;
  const result = await runNative(windowIdentityScript(bundleId), signal);
  return result && /^[1-9]\d*,[1-9]\d*(,-?\d+(?:\.\d+)?){4}$/.test(result) ? result : null;
}

export async function reviewDesktop(leases: Leases, botId: string, action: DesktopAction, signal: AbortSignal) {
  const permit = await leases.holdAction(APPS, botId, signal);
  try {
    const value = await runNative(nativeScript(action), permit.signal);
    permit.check();
    if (value === "changed") throw new Error("Bring the requested Mac app to the front and read its window again.");
    if (value === "control") throw new Error("Find one enabled control in the front window and use its exact name.");
    if (!value || !/^[a-zA-Z0-9+/]{43}=$/.test(value))
      throw new Error("Chitti cannot verify this Mac window. Use need_you for the final action.");
    return { review: Buffer.from(value, "base64").toString("hex") };
  } finally {
    permit.close();
  }
}

export async function pressNativeControl(
  bundleId: string,
  control: string,
  expiresAt: number,
  signal: AbortSignal,
  review?: string,
) {
  if (!review) throw new Error(CHANGED);
  const result = await runNative(nativeScript({ kind: "desktop", bundleId, control }, { review, expiresAt }), signal);
  if (result === "secure") return "changed";
  return result;
}

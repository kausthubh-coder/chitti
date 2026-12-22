import { join } from "node:path";
import { Cdp } from "../logins/cdp.ts";
import type { ChittiChrome } from "../logins/chittiChrome.ts";

export async function hideSecrets(chrome: ChittiChrome) {
  const { id } = await chrome.send<{ id: string }>("Extensions.loadUnpacked", {
    path: join(import.meta.dir, "maskExtension"),
  });
  const cdp = new Cdp((await chrome.version()).webSocketDebuggerUrl);
  try {
    for (const deadline = Date.now() + 5000; Date.now() < deadline; await Bun.sleep(50)) {
      const { targetInfos } = await cdp.send<{ targetInfos: { targetId: string; url: string }[] }>("Target.getTargets");
      const worker = targetInfos.find(({ url }) => url === `chrome-extension://${id}/openTabs.js`);
      if (!worker) continue;
      const { sessionId } = await cdp.send<{ sessionId: string }>("Target.attachToTarget", {
        targetId: worker.targetId,
        flatten: true,
      });
      const { result, exceptionDetails } = await cdp.send<{ result: { value?: string }; exceptionDetails?: object }>(
        "Runtime.evaluate",
        { expression: "maskOpenTabs().then(() => 'hidden')", awaitPromise: true, returnByValue: true },
        sessionId,
      );
      if (!exceptionDetails && result.value === "hidden") return;
    }
  } finally {
    cdp.close();
  }
  throw new Error("Chitti couldn't hide card details and codes in this Chrome");
}

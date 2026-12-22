import type { Cdp } from "../logins/cdp.ts";

type FrameTree = { frame: { id: string }; childFrames?: FrameTree[] };

function reportTextFocus(report: string) {
  const tell = () => {
    let focused = document.activeElement;
    if (!navigator.userActivation.hasBeenActive || focused instanceof HTMLIFrameElement) return;
    while (focused?.shadowRoot?.activeElement) focused = focused.shadowRoot.activeElement;
    const closedComponent = !!focused?.localName.includes("-") && !focused.shadowRoot;
    const inText = focused?.matches(":read-write") || (closedComponent && document.queryCommandEnabled("insertText"));
    (globalThis as unknown as Record<string, (inText: string) => void>)[report]!(String(inText));
  };
  document.addEventListener("click", tell, true);
  document.addEventListener("focusin", tell, true);
  document.addEventListener("focusout", (event) => event.relatedTarget || tell(), true);
}

export async function followTextFocus(cdp: Pick<Cdp, "on" | "send">, onFocus: (inText: boolean) => void) {
  const watchFrame = async (frameId: string, sessionId?: string) => {
    const { executionContextId } = await cdp.send<{ executionContextId: number }>(
      "Page.createIsolatedWorld",
      { frameId, worldName: "chitti-text-focus" },
      sessionId,
    );
    const name = `chittiTextFocus${executionContextId}`;
    await cdp.send("Runtime.addBinding", { name, executionContextId }, sessionId);
    await cdp.send(
      "Runtime.evaluate",
      { expression: `(${reportTextFocus})("${name}")`, contextId: executionContextId },
      sessionId,
    );
  };
  const watchPage = async (sessionId?: string) => {
    await cdp.send("Page.enable", {}, sessionId);
    const { frameTree } = await cdp.send<{ frameTree: FrameTree }>("Page.getFrameTree", {}, sessionId);
    const framesIn = ({ frame, childFrames = [] }: FrameTree): string[] => [frame.id, ...childFrames.flatMap(framesIn)];
    await Promise.allSettled(framesIn(frameTree).map((frameId) => watchFrame(frameId, sessionId)));
    await cdp.send(
      "Target.setAutoAttach",
      { autoAttach: true, waitForDebuggerOnStart: false, flatten: true },
      sessionId,
    );
  };
  cdp.on(
    "Page.frameAttached",
    ({ frameId }, sessionId) => void watchFrame(frameId as string, sessionId).catch(() => {}),
  );
  cdp.on(
    "Page.frameNavigated",
    ({ frame }, sessionId) => void watchFrame((frame as { id: string }).id, sessionId).catch(() => {}),
  );
  cdp.on("Target.attachedToTarget", ({ targetInfo, sessionId }) => {
    if ((targetInfo as { type: string }).type === "iframe") watchPage(sessionId as string).catch(() => {});
  });
  cdp.on("Runtime.bindingCalled", ({ payload }) => onFocus(payload === "true"));
  await watchPage();
}

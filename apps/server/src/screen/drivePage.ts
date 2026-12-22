import type { BrowserInput } from "@chitti/core/protocol";
import { KEYS } from "./browsers.logic.ts";

export async function drivePage(
  event: Exclude<BrowserInput, { type: "hold" | "tab" | "dialog" }>,
  send: <T = Record<string, unknown>>(method: string, params?: Record<string, unknown>) => Promise<T>,
  beforePress?: () => Promise<boolean>,
) {
  switch (event.type) {
    case "hover":
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", button: "none", x: event.x, y: event.y });
      return true;
    case "selectAll":
      await send("Input.dispatchKeyEvent", {
        type: "rawKeyDown",
        key: "a",
        code: "KeyA",
        windowsVirtualKeyCode: 65,
        commands: ["selectAll"],
      });
      await send("Input.dispatchKeyEvent", { type: "keyUp", key: "a", code: "KeyA", windowsVirtualKeyCode: 65 });
      return true;
    case "click": {
      const point = { x: event.x, y: event.y, button: "left", clickCount: 1 };
      await send("Input.dispatchMouseEvent", { ...point, type: "mouseMoved", button: "none" });
      if (beforePress && !(await beforePress())) return false;
      await send("Input.dispatchMouseEvent", { ...point, type: "mousePressed" });
      await send("Input.dispatchMouseEvent", { ...point, type: "mouseReleased" });
      return true;
    }
    case "scroll":
      await send("Input.dispatchMouseEvent", {
        type: "mouseWheel",
        x: event.x,
        y: event.y,
        deltaX: event.deltaX,
        deltaY: event.deltaY,
      });
      return true;
    case "text":
      await send("Input.insertText", { text: event.text });
      return true;
    case "key": {
      const key = KEYS[event.key];
      const down = {
        key: event.key,
        code: event.key,
        windowsVirtualKeyCode: key.code,
        ...(key.text ? { text: key.text } : {}),
      };
      await send("Input.dispatchKeyEvent", { ...down, type: key.text ? "keyDown" : "rawKeyDown" });
      await send("Input.dispatchKeyEvent", {
        key: event.key,
        code: event.key,
        windowsVirtualKeyCode: key.code,
        type: "keyUp",
      });
      return true;
    }
    case "goto":
      await send("Page.navigate", { url: event.url });
      return true;
    case "back": {
      const history = await send<{ currentIndex: number; entries: { id: number }[] }>("Page.getNavigationHistory");
      const previous = history.entries[history.currentIndex - 1];
      if (!previous) return false;
      await send("Page.navigateToHistoryEntry", { entryId: previous.id });
      return true;
    }
  }
}

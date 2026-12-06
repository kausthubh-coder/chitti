import { useEffect, useRef } from "react";
import { ScreenBoundary } from "./ScreenBoundary";
import { closeWatch, takeOver, useScreenView, watch } from "./screenStore";
import { ScreenOverlay } from "./TakeOver";

type Bridge = { postMessage(message: string): void };

export function ScreenOnly({ botId }: { botId: string }) {
  const view = useScreenView();
  const seen = useRef(false);
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const screen = params.get("screen") === "desktop" ? "desktop" : "tab";
    if (params.get("mode") === "take") takeOver(botId, params.get("item"), screen, 0);
    else watch(botId, screen, 0);
    return () => closeWatch();
  }, [botId]);
  useEffect(() => {
    if (view) {
      seen.current = true;
      return;
    }
    if (!seen.current) return;
    const bridge = (window as unknown as { ReactNativeWebView?: Bridge }).ReactNativeWebView;
    if (bridge) bridge.postMessage("closed");
    else history.back();
  }, [view]);
  return (
    <div className="cx phone screenonly">
      <ScreenBoundary>
        <ScreenOverlay phone />
      </ScreenBoundary>
    </div>
  );
}

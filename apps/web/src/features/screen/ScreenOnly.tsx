import { useEffect, useRef } from "react";
import { closeWatch, takeOver, useScreenView, watch } from "./screenStore";
import { ScreenOverlay } from "./TakeOver";

type Bridge = { postMessage(message: string): void };

export function ScreenOnly({ botId }: { botId: string }) {
  const view = useScreenView();
  const opened = useRef(false);
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get("mode") === "take") takeOver(botId, params.get("item"));
    else watch(botId);
    opened.current = true;
    return () => closeWatch();
  }, [botId]);
  useEffect(() => {
    if (!opened.current || view) return;
    const bridge = (window as unknown as { ReactNativeWebView?: Bridge }).ReactNativeWebView;
    if (bridge) bridge.postMessage("closed");
    else history.back();
  }, [view]);
  return (
    <div className="cx phone screenonly">
      <ScreenOverlay phone />
    </div>
  );
}

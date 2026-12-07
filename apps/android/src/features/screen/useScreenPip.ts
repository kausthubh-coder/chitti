import { useEffect, useState } from "react";
import { ChittiNotifications, type ScreenPipState } from "../../../modules/chitti-notifications";

export function useScreenPip() {
  const [pip, setPip] = useState<ScreenPipState>();
  useEffect(() => {
    const sub = ChittiNotifications?.addListener("onScreenPipChanged", setPip);
    return () => sub?.remove();
  }, []);
  return pip;
}

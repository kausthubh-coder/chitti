import { router, useNavigationContainerRef } from "expo-router";
import { useEffect } from "react";
import { screens } from "../features/screen/screenStore";
import { chatInLink } from "./openChat.logic";

let root: ReturnType<typeof useNavigationContainerRef> | null = null;

export function useChatLinks() {
  const current = useNavigationContainerRef();
  useEffect(() => {
    root = current;
    return () => {
      root = null;
    };
  }, [current]);
}

export function openChat(id: string, item?: string) {
  screens.uncoverChat(id);
  const params = item ? { id, item } : { id };
  root?.dispatch({ type: "NAVIGATE", payload: { name: "b/[id]", params, pop: true } });
}

export function backToChat(id: string) {
  screens.uncoverChat(id);
  router.dismissTo(`/b/${id}`);
}

export function openChatLink(link: string, initial: boolean): boolean {
  const chat = chatInLink(link);
  if (!chat) return false;
  if (initial || !root?.isReady()) {
    screens.uncoverChat(chat.id);
    return false;
  }
  openChat(chat.id, chat.item);
  return true;
}

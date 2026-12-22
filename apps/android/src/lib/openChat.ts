import { useNavigationContainerRef } from "expo-router";
import { useCallback, useEffect } from "react";
import { chatInLink } from "./openChat.logic";

type Root = ReturnType<typeof useNavigationContainerRef>;

let shown: Root | null = null;

const goToChat = (root: Root, params: { id: string; item?: string }) =>
  root.dispatch({ type: "NAVIGATE", payload: { name: "b/[id]", params, pop: true } });

export function useOpenChat() {
  const root = useNavigationContainerRef();
  return useCallback((id: string) => goToChat(root, { id }), [root]);
}

export function useChatLinks() {
  const root = useNavigationContainerRef();
  useEffect(() => {
    shown = root;
    return () => {
      shown = null;
    };
  }, [root]);
}

export function openChatLink(link: string): boolean {
  const chat = chatInLink(link);
  if (!chat || !shown?.isReady()) return false;
  goToChat(shown, chat);
  return true;
}

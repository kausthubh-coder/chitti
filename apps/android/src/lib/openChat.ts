import { useNavigationContainerRef } from "expo-router";
import { useCallback } from "react";

export function useOpenChat() {
  const root = useNavigationContainerRef();
  return useCallback(
    (id: string) => root.dispatch({ type: "NAVIGATE", payload: { name: "b/[id]", params: { id }, pop: true } }),
    [root],
  );
}

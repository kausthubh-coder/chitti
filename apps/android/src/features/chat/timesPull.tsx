import { createContext, type ReactNode, useContext } from "react";
import type { SharedValue } from "react-native-reanimated";

const Pull = createContext<SharedValue<number> | null>(null);

export function TimesPull({ value, children }: { value: SharedValue<number>; children: ReactNode }) {
  return <Pull.Provider value={value}>{children}</Pull.Provider>;
}

export function useTimesPull() {
  const pull = useContext(Pull);
  if (!pull) throw new Error("Message needs TimesPull around it");
  return pull;
}

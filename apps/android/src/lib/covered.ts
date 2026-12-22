import { useIsFocused, useSegments } from "expo-router";
import { useEffect, useState } from "react";

export const SHEETS = ["card/[bot]/[item]", "new", "file/[bot]", "share"];
const PAGE_SLIDE_MS = 500;

export function useIsCovered() {
  const focused = useIsFocused();
  const open = useSegments().join("/");
  const [covered, setCovered] = useState(false);
  useEffect(() => {
    if (focused) setCovered(false);
    if (focused || SHEETS.includes(open)) return;
    const timer = setTimeout(() => setCovered(true), PAGE_SLIDE_MS);
    return () => clearTimeout(timer);
  }, [focused, open]);
  return covered && !focused;
}

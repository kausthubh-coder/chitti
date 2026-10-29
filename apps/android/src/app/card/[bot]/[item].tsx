import { router, useLocalSearchParams } from "expo-router";
import { useEffect } from "react";
import { Card } from "../../../features/chat/Cards";
import { Sheet } from "../../../features/sheet/Sheet";
import { useChitti } from "../../../lib/store";
import { T } from "../../../ui/kit";

export default function CardSheet() {
  const { bot, item } = useLocalSearchParams<{ bot: string; item: string }>();
  const { state, status } = useChitti();
  const entry = state.bots[bot]?.items.find((i) => i.id === item);
  const open = entry?.kind === "card" && !entry.answer ? entry : null;
  useEffect(() => {
    if (status === "online" && !open) router.back();
  }, [status, open]);
  return <Sheet>{open ? <Card item={open} working={false} wide /> : <T>This card is no longer open.</T>}</Sheet>;
}

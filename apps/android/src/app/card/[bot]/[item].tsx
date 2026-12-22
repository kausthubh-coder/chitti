import { router, useLocalSearchParams } from "expo-router";
import { useEffect } from "react";
import { OpenCard } from "../../../features/chat/Card";
import { Sheet } from "../../../features/sheet/Sheet";
import { useChitti } from "../../../lib/store";
import { T } from "../../../ui/kit";

export default function CardSheet() {
  const { bot, item } = useLocalSearchParams<{ bot: string; item: string }>();
  const { state, status } = useChitti();
  const card = state.cards[item];
  const open = card?.botId === bot && card.status === "open" ? card : null;
  useEffect(() => {
    if (status === "online" && !open) router.back();
  }, [status, open]);
  return <Sheet>{open ? <OpenCard card={open} wide /> : <T>This card is no longer open.</T>}</Sheet>;
}

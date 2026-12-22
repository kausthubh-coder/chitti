import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef } from "react";
import { OpenCard } from "../../../features/chat/Card";
import { Sheet } from "../../../features/sheet/Sheet";
import { useChitti } from "../../../lib/store";
import { T } from "../../../ui/kit";

export default function CardSheet() {
  const { bot, item } = useLocalSearchParams<{ bot: string; item: string }>();
  const { state, status } = useChitti();
  const card = state.cards[item];
  const open = card?.botId === bot && card.status === "open" ? card : null;
  const asked = useRef(open);
  if (open) asked.current = open;
  useEffect(() => {
    if (status !== "online" || open) return;
    if (router.canGoBack()) router.back();
    else router.replace(`/b/${bot}`);
  }, [status, open, bot]);
  return <Sheet>{asked.current ? <OpenCard card={asked.current} wide /> : <T>This card is no longer open.</T>}</Sheet>;
}

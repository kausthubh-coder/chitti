import { questionOf } from "@chitti/core/questions.logic";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef } from "react";
import { QuestionCard } from "../../../features/chat/AskCard";
import { OpenCard } from "../../../features/chat/Card";
import { useChitti } from "../../../lib/store";
import { T } from "../../../ui/kit";
import { Sheet } from "../../../ui/Sheet";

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
  const shown = asked.current;
  if (!shown)
    return (
      <Sheet>
        <T>This card is no longer open.</T>
      </Sheet>
    );
  return (
    <Sheet>{questionOf(shown.card) ? <QuestionCard cards={[shown]} wide /> : <OpenCard card={shown} wide />}</Sheet>
  );
}

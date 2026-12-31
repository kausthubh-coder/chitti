import { groupTitle } from "@chitti/core/approvalGroupView.logic";
import { askTitle } from "@chitti/core/ask.logic";
import type { OpenAsk } from "@chitti/core/chatRows.logic";
import { T } from "../../ui/kit";
import { QuestionCard } from "../chat/AskCard";
import { CardFrame } from "../chat/Card";
import { Buttons, Frame } from "../chat/cardParts";
import { answersInSheet } from "./assist.logic";

export function AssistantCard({ ask, name, openChat }: { ask: OpenAsk; name: string; openChat: () => void }) {
  const { cards, key, questions } = ask;
  const [asked] = cards;
  if (!asked) return null;
  if (questions) return <QuestionCard cards={cards} wide />;
  if (!key && answersInSheet(asked.card)) return <CardFrame card={asked} wide always />;
  const title = key ? groupTitle(cards, name) : askTitle(asked.card);
  return (
    <Frame label={title} wide>
      <T v="sub">{title}</T>
      <Buttons yes="Open in chat" onYes={openChat} />
    </Frame>
  );
}

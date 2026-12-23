import type { OpenAsk } from "@chitti/core/chatRows.logic";
import type { CardState } from "@chitti/core/protocol";
import {
  ANSWER_FIELD,
  inOwnWords,
  OTHERS_SHOWN,
  type Question,
  questionLine,
  questionOf,
  waitingOn,
} from "@chitti/core/questions.logic";
import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import { feel } from "../../lib/haptics";
import { getClient } from "../../lib/store";
import { FONTS, TYPE, useTheme } from "../../lib/theme";
import { T } from "../../ui/kit";
import { Markdown } from "../../ui/Markdown";
import { ListCard, OpenCard, refused, useShown, WhoAsked } from "./Card";
import { Clip } from "./CardFacts";
import { Buttons, Choice, Choices, Frame, Problem, Quiet, useAnswer } from "./cardParts";

export function AskCard({ ask, linked }: { ask: OpenAsk; linked?: string }) {
  const { id, key, cards, questions } = ask;
  if (questions) return <QuestionCard cards={cards} linked={linked} />;
  return key ? <ListCard ask={{ id, key, cards }} /> : <OpenCard card={cards[0]!} />;
}

export function QuestionCard({ cards, wide, linked }: { cards: CardState[]; wide?: boolean; linked?: string }) {
  const linkedId = cards.find(({ id }) => id === linked)?.id;
  const [openId, setOpenId] = useState(linkedId ?? cards[0]!.id);
  const [all, setAll] = useState(false);
  const asked = cards.find(({ id }) => id === openId) ?? cards[0]!;
  useEffect(() => setOpenId(asked.id), [asked.id]);
  useEffect(() => {
    if (linkedId) setOpenId(linkedId);
  }, [linkedId]);
  const pick = (id: string) => {
    setOpenId(id);
    if (linkedId) router.setParams({ item: undefined });
  };
  useShown(cards.map(({ id }) => id).join(" "));
  const others = cards.filter((card) => card !== asked);
  const shown = all ? others : others.slice(0, OTHERS_SHOWN);
  const question = questionOf(asked.card)!;
  return (
    <Frame label={question.prompt} wide={wide}>
      <Current
        key={asked.id}
        asked={asked}
        question={question}
        line={questionLine(asked, cards)}
        last={!others.length}
      />
      {others.length ? (
        <View style={{ marginHorizontal: -14, marginBottom: -14 }}>
          {shown.map(({ id, card, waiter }) => {
            const { prompt } = questionOf(card)!;
            const { length } = waitingOn(waiter);
            return (
              <Other key={id} title={prompt} note={length ? `${length} waiting` : undefined} onPress={() => pick(id)} />
            );
          })}
          {others.length > shown.length ? (
            <Other title={`${others.length - shown.length} more`} quiet onPress={() => setAll(true)} />
          ) : null}
        </View>
      ) : null}
    </Frame>
  );
}

function Other({
  title,
  note,
  quiet = false,
  onPress,
}: {
  title: string;
  note?: string;
  quiet?: boolean;
  onPress: () => void;
}) {
  const { c } = useTheme();
  return (
    <Pressable
      onPress={() => {
        feel.toggle();
        onPress();
      }}
      android_ripple={{ color: c.select }}
      accessibilityRole="button"
      accessibilityLabel={note ? `${title}. ${note}` : title}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        minHeight: 48,
        paddingHorizontal: 14,
        borderTopWidth: 1,
        borderTopColor: c.line,
      }}
    >
      <T
        lines={1}
        color={quiet ? c.ink3 : c.ink}
        style={{ flex: 1, fontFamily: FONTS.medium, fontSize: 14, lineHeight: 19 }}
      >
        {title}
      </T>
      {note ? <Quiet small>{note}</Quiet> : null}
    </Pressable>
  );
}

function Current({
  asked,
  question,
  line,
  last,
}: {
  asked: CardState;
  question: Question;
  line: string;
  last: boolean;
}) {
  const { c } = useTheme();
  const { prompt, body, hint, options } = question;
  const { busy, error, answer } = useAnswer(asked);
  const saved = { id: asked.id, botId: asked.botId, at: asked.postedAt ?? 0 };
  const [text, setText] = useState(() => String(getClient().prompts.read(saved).draft[ANSWER_FIELD] ?? ""));
  const [typing, setTyping] = useState(!options.length || Boolean(text));
  const [picked, setPicked] = useState<string | null>(null);
  const box = useRef<TextInput>(null);
  const close = () => answer({ type: "dismissed" });
  const notNow =
    typing || busy ? null : (
      <Pressable onPress={close} accessibilityRole="button" hitSlop={14}>
        <T v="cap" color={c.ink2}>
          Not now
        </T>
      </Pressable>
    );
  return (
    <>
      <WhoAsked asked={asked} />
      <View style={{ gap: 3 }}>
        {line ? (
          <View style={{ flexDirection: "row", gap: 14 }}>
            <View style={{ flex: 1 }}>
              <Quiet small>{line}</Quiet>
            </View>
            {notNow}
          </View>
        ) : null}
        <View style={{ flexDirection: "row", alignItems: "baseline", gap: 14 }}>
          <T v="sub" style={{ flex: 1 }}>
            {prompt}
          </T>
          {line ? null : notNow}
        </View>
      </View>
      {body ? (
        <Clip text={body}>
          <Markdown text={body} color={c.ink} botId={asked.botId} />
        </Clip>
      ) : null}
      <Problem error={refused(error)} />
      {options.length ? (
        <Choices last={last && !typing} label={prompt}>
          {options.map((option, i) => (
            <Choice
              key={option.key}
              role="button"
              mark={option.key}
              title={option.label}
              first={!i}
              on={picked === option.key && !error}
              off={busy}
              onPress={() => {
                setPicked(option.key);
                void answer({ type: "option", key: option.key });
              }}
            />
          ))}
          {typing ? null : (
            <Choice
              role="button"
              mark={String.fromCharCode(65 + options.length)}
              title="Something else"
              quiet
              off={busy}
              onPress={() => {
                setTyping(true);
                requestAnimationFrame(() => box.current?.focus());
              }}
            />
          )}
        </Choices>
      ) : null}
      {typing ? (
        <>
          <TextInput
            ref={box}
            multiline
            value={text}
            editable={!busy}
            onChangeText={(next) => {
              setText(next);
              getClient().prompts.save(saved, { step: 0, draft: { [ANSWER_FIELD]: next } });
            }}
            maxLength={4000}
            placeholder={hint ?? "Your answer"}
            placeholderTextColor={c.ink3}
            accessibilityLabel={prompt}
            cursorColor={c.ink}
            selectionHandleColor={c.ink}
            style={[
              TYPE.body,
              {
                minHeight: 44,
                maxHeight: 220,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: c.line2,
                paddingHorizontal: 14,
                paddingVertical: 10,
                color: c.ink,
              },
            ]}
          />
          <Buttons
            no="Not now"
            yes="Send"
            busy={busy}
            off={!text.trim()}
            onNo={close}
            onYes={() => answer(inOwnWords(text))}
          />
        </>
      ) : null}
    </>
  );
}

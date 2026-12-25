import { askOf } from "@chitti/core/ask.logic";
import { botName } from "@chitti/core/bots.logic";
import { timeLabel } from "@chitti/core/chat.logic";
import type { ChatItemOf } from "@chitti/core/protocol";
import type { BotRow } from "@chitti/core/state.logic";
import { useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { feel } from "../../lib/haptics";
import { useFromChitti } from "../../lib/store";
import { FONTS, useTheme } from "../../lib/theme";
import { Avatar } from "../../ui/Avatar";
import { Button, T } from "../../ui/kit";
import { confirmWithFingerprint, useAnswer } from "../chat/cardParts";

const TAP_GUARD_MS = 600;
const TITLE_LINES = 2;
const FACTS_LINES = 5;
const CHOICES_HEIGHT = 100;

function Clipped({ text, lines, size, line, color, bold, onSpill }: ClippedProps) {
  const style = { fontSize: size, lineHeight: line, fontFamily: bold ? FONTS.semibold : FONTS.regular };
  return (
    <View>
      <T lines={lines} color={color} style={style}>
        {text}
      </T>
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        onLayout={(e) => {
          if (e.nativeEvent.layout.height > line * lines + 2) onSpill();
        }}
        style={{ position: "absolute", left: 0, right: 0, opacity: 0 }}
      >
        <T style={style}>{text}</T>
      </View>
    </View>
  );
}
type ClippedProps = {
  text: string;
  lines: number;
  size: number;
  line: number;
  color: string;
  bold?: boolean;
  onSpill: () => void;
};

export function Spot({
  row,
  card,
  now,
  onOpen,
  onSkip,
  onAnswer,
}: {
  row: BotRow;
  card: ChatItemOf<"card">;
  now: number;
  onOpen: () => void;
  onSkip: () => void;
  onAnswer: () => void;
}) {
  const { c } = useTheme();
  const { ask, editing, hasState } = useFromChitti(({ state, hasState }) => ({
    ask: askOf(card.card, card.botId, state, now),
    editing: Boolean(state.cards[card.id]?.editing),
    hasState,
  }));
  const { busy, error, answer } = useAnswer(card);
  const since = useRef(Date.now());
  const [asking, setAsking] = useState(false);
  const [fits, setFits] = useState(true);
  useEffect(() => setAsking(true), []);
  const name = botName(row.state.bot);
  const choices = card.card.type === "question";
  const closed = row.card?.id !== card.id;
  const spill = () => setFits(false);
  const more = choices
    ? `See ${ask.answers.length} choices`
    : card.card.type === "approval"
      ? "Read it all"
      : "Open the chat";
  return (
    <View
      style={{ paddingTop: 30, paddingHorizontal: 16, paddingBottom: 16, gap: 12 }}
      accessibilityLiveRegion="polite"
    >
      <View style={{ flexDirection: "row", gap: 14 }}>
        <Pressable onPress={onOpen} accessibilityRole="button" accessibilityLabel={`Open ${name}`}>
          <Avatar bot={row.state.bot} face={asking ? "need" : "resting"} size={76} />
        </Pressable>
        <Pressable
          onPress={onOpen}
          accessibilityRole="button"
          accessibilityLabel={`${name} is waiting for you. ${[ask.title, ask.facts, ask.detail].filter(Boolean).join(". ")}`}
          style={{ flex: 1, paddingTop: 8 }}
        >
          <View style={{ flexDirection: "row", gap: 8, paddingRight: 60, paddingBottom: 1 }}>
            <T v="cap" color={c.ink2} lines={1} style={{ flexShrink: 1, fontSize: 14, lineHeight: 19 }}>
              {name}
            </T>
            <T v="meta" color={c.ink3} style={{ lineHeight: 19 }}>
              {timeLabel(card.at, now)}
            </T>
          </View>
          <Clipped text={ask.title} lines={TITLE_LINES} size={18} line={23} color={c.ink} bold onSpill={spill} />
          {ask.facts ? (
            <View style={{ paddingTop: 3 }}>
              <Clipped text={ask.facts} lines={FACTS_LINES} size={14} line={19} color={c.ink2} onSpill={spill} />
            </View>
          ) : null}
          {ask.detail ? (
            <T lines={1} color={c.ink2} style={{ fontSize: 14, lineHeight: 19 }}>
              {ask.detail}
            </T>
          ) : null}
        </Pressable>
        <Pressable
          onPress={() => {
            feel.toggle();
            onSkip();
          }}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={`Skip ${name} for now`}
          style={({ pressed }) => ({
            position: "absolute",
            top: 1,
            right: -10,
            height: 32,
            paddingHorizontal: 10,
            justifyContent: "center",
            borderRadius: 16,
            backgroundColor: pressed ? c.select : "transparent",
          })}
        >
          <T v="cap" color={c.ink2} style={{ fontSize: 14, lineHeight: 20 }}>
            Skip
          </T>
        </Pressable>
      </View>
      <View
        style={{ flexDirection: "row", gap: 8, flexWrap: choices ? "wrap" : "nowrap" }}
        onLayout={(e) => {
          if (choices && e.nativeEvent.layout.height > CHOICES_HEIGHT) spill();
        }}
      >
        {fits && ask.answers.length && !editing ? (
          ask.answers.map(({ key, label, yes, answer: value, fingerprint }) => (
            <Button
              key={key}
              title={label}
              primary={yes}
              disabled={busy || closed || !hasState}
              style={{ flexGrow: 1, flexShrink: 1 }}
              onPress={async () => {
                if (Date.now() - since.current < TAP_GUARD_MS) return;
                if (fingerprint && !(await confirmWithFingerprint(ask.title))) return;
                onAnswer();
                void answer(value);
              }}
            />
          ))
        ) : (
          <Button title={more} primary style={{ flexGrow: 1 }} onPress={onOpen} />
        )}
      </View>
      {error ? (
        <View accessibilityLiveRegion="assertive">
          <T v="meta" color={c.need}>
            {error}
          </T>
        </View>
      ) : null}
    </View>
  );
}

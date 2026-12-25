import { clock } from "@chitti/core/call.logic";
import type { Talk } from "@chitti/core/chat.logic";
import type { VoiceNote as Note } from "@chitti/core/protocol";
import { noteBars, noteSeconds, onThisDevice } from "@chitti/core/voiceNote.logic";
import { Pause, Play } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { feel } from "../../lib/haptics";
import { useChitti } from "../../lib/store";
import { FONTS, useTheme } from "../../lib/theme";
import { T } from "../../ui/kit";
import { onCall, useCall } from "../call/callStore";
import { useNoteSpeed, useVoiceNote, voiceNotes } from "./voiceNotePlayer";
import { placeIn } from "./voiceNotePlayer.logic";

const STEP = 5;
const LONG_WORDS = 160;

function Wave({ id, note, at, color, rest }: { id: string; note: Note; at: number; color: string; rest: string }) {
  const [width, setWidth] = useState(0);
  const length = note.ms / 1000;
  const scrub = (x: number) => voiceNotes.scrub(id, placeIn(x, width, note.ms));
  const drag = Gesture.Pan()
    .runOnJS(true)
    .activeOffsetX([-4, 4])
    .failOffsetY([-12, 12])
    .onUpdate((e) => scrub(e.x));
  const tap = Gesture.Tap()
    .runOnJS(true)
    .onEnd((e) => scrub(e.x));
  return (
    <GestureDetector gesture={Gesture.Race(drag, tap)}>
      <View
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel="Position in the voice note"
        accessibilityValue={{ text: `${clock(at * 1000)} of ${clock(noteSeconds(note.ms, 0) * 1000)}` }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={(e) => {
          const to = at + (e.nativeEvent.actionName === "increment" ? STEP : -STEP);
          voiceNotes.scrub(id, Math.min(length, Math.max(0, to)));
        }}
        style={{ flex: 1, height: 44, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}
      >
        {noteBars(note.wave, at / length).map(({ height, heard }, i) => (
          <View
            key={i}
            style={{
              width: 2,
              height: `${height * 0.64}%`,
              borderRadius: 1,
              backgroundColor: heard ? color : rest,
              opacity: heard ? 1 : 0.5,
            }}
          />
        ))}
      </View>
    </GestureDetector>
  );
}

export function VoiceNote({ item, note }: { item: Talk; note: Note }) {
  const { c } = useTheme();
  const { on, at, failed } = useVoiceNote(item.id);
  const [words, setWords] = useState(false);
  const inCall = onCall(useCall());
  const speed = useNoteSpeed();
  const mine = item.kind === "user";
  const botColor = c[useChitti().state.bots[item.botId]?.bot.color ?? "blue"];
  const ink = mine ? c.onMe : c.ink;
  const quiet = mine ? c.onMe : c.ink2;
  useEffect(() => {
    if (inCall) voiceNotes.stop();
  }, [inCall]);
  const Icon = on ? Pause : Play;
  return (
    <View style={{ width: 248, maxWidth: "100%" }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Pressable
          disabled={inCall}
          onPress={() => {
            feel.toggle();
            if (on) voiceNotes.pause();
            else void voiceNotes.play({ id: item.id, botId: item.botId, path: note.path }, at);
          }}
          accessibilityRole="button"
          accessibilityLabel={on ? "Pause voice note" : "Play voice note"}
          accessibilityState={{ disabled: inCall }}
          hitSlop={6}
          style={({ pressed }) => ({
            width: 36,
            height: 36,
            borderRadius: 18,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: ink,
            opacity: inCall ? 0.4 : pressed ? 0.7 : 1,
          })}
        >
          <Icon size={16} color={mine ? c.me : c.onInk} fill={mine ? c.me : c.onInk} strokeWidth={1.75} />
        </Pressable>
        <Wave id={item.id} note={note} at={at} color={mine ? c.onMe : botColor} rest={mine ? c.onMe : c.ink3} />
        <Pressable
          onPress={() => {
            feel.toggle();
            voiceNotes.faster();
          }}
          accessibilityRole="button"
          accessibilityLabel={`Speed ${speed} times`}
          hitSlop={{ top: 12, bottom: 12, left: 4, right: 4 }}
        >
          <T v="meta" color={ink} style={{ fontFamily: FONTS.semibold, minWidth: 30, textAlign: "center" }}>
            {speed}×
          </T>
        </Pressable>
        <T v="meta" color={quiet} style={{ fontVariant: ["tabular-nums"] }}>
          {clock(noteSeconds(note.ms, at) * 1000)}
        </T>
      </View>
      {failed ? (
        <T v="meta" color={quiet} style={{ marginTop: 6 }}>
          This {mine ? "voice message" : "voice note"} didn't play.{item.text ? " Its words are below." : ""}
        </T>
      ) : null}
      {mine && !item.text && !onThisDevice(note) ? (
        <T v="meta" color={quiet} style={{ opacity: 0.75 }}>
          The words couldn't be written out.
        </T>
      ) : null}
      {item.text && (mine || words || failed) ? (
        <T
          color={ink}
          lines={mine && !words ? 4 : undefined}
          style={{ marginTop: mine ? 0 : 6, opacity: mine ? 0.75 : 1 }}
        >
          {item.text}
        </T>
      ) : null}
      {(mine ? item.text.length > LONG_WORDS : !failed) ? (
        <Pressable
          onPress={() => setWords(!words)}
          accessibilityRole="button"
          accessibilityState={{ expanded: words }}
          hitSlop={{ top: 6, bottom: 10, left: 12, right: 12 }}
          style={{ alignSelf: "flex-start", paddingVertical: 4 }}
        >
          <T v="meta" color={mine ? c.onMe : c.ink3}>
            {mine ? (words ? "Show less" : "Show all") : words ? "Hide the words" : "Show the words"}
          </T>
        </Pressable>
      ) : null}
    </View>
  );
}

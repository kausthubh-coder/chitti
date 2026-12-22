import { clock } from "@chitti/core/call.logic";
import type { ChatItemOf, VoiceNote as Note } from "@chitti/core/protocol";
import { noteBars, noteSeconds } from "@chitti/core/voiceNote.logic";
import { Pause, Play } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { feel } from "../../lib/haptics";
import { useChitti } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { T } from "../../ui/kit";
import { onCall, useCall } from "../call/callStore";
import { useVoiceNote, voiceNotes } from "./voiceNotePlayer";
import { placeIn } from "./voiceNotePlayer.logic";

const STEP = 5;

function Wave({ id, note, at, color }: { id: string; note: Note; at: number; color: string }) {
  const { c } = useTheme();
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
              backgroundColor: heard ? color : c.ink3,
              opacity: heard ? 1 : 0.55,
            }}
          />
        ))}
      </View>
    </GestureDetector>
  );
}

export function VoiceNote({ item, note }: { item: ChatItemOf<"bot">; note: Note }) {
  const { c } = useTheme();
  const { on, at, failed } = useVoiceNote(item.id);
  const [words, setWords] = useState(false);
  const inCall = onCall(useCall());
  const color = c[useChitti().state.bots[item.botId]?.bot.color ?? "blue"];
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
            backgroundColor: c.ink,
            opacity: inCall ? 0.4 : pressed ? 0.7 : 1,
          })}
        >
          <Icon size={16} color={c.onInk} fill={c.onInk} strokeWidth={1.75} />
        </Pressable>
        <Wave id={item.id} note={note} at={at} color={color} />
        <T v="meta" color={c.ink2} style={{ fontVariant: ["tabular-nums"] }}>
          {clock(noteSeconds(note.ms, at) * 1000)}
        </T>
      </View>
      {failed ? (
        <T v="meta" color={c.ink2} style={{ marginTop: 6 }}>
          This voice note didn't play. Its words are below.
        </T>
      ) : null}
      {words || failed ? <T style={{ marginTop: 6 }}>{item.text}</T> : null}
      {failed ? null : (
        <Pressable
          onPress={() => setWords(!words)}
          accessibilityRole="button"
          accessibilityState={{ expanded: words }}
          hitSlop={{ top: 6, bottom: 10, left: 12, right: 12 }}
          style={{ alignSelf: "flex-start", paddingVertical: 4 }}
        >
          <T v="meta" color={c.ink3}>
            {words ? "Hide the words" : "Show the words"}
          </T>
        </Pressable>
      )}
    </View>
  );
}

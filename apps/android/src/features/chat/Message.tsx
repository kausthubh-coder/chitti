import { type Receipt, reactionGroups, replyLabel, routineLabel, type Talk, timeLabel } from "@chitti/core/chat.logic";
import { filesIn } from "@chitti/core/files.logic";
import { HUMAN, type Quote } from "@chitti/core/protocol";
import { otherFiles } from "@chitti/core/voiceNote.logic";
import { Repeat, Reply } from "lucide-react-native";
import { memo, useEffect, useRef } from "react";
import { Pressable, useWindowDimensions, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { feel } from "../../lib/haptics";
import { BUBBLE_PADDING, bubbleCorners, bubbleWidth, useTheme } from "../../lib/theme";
import { T } from "../../ui/kit";
import { Markdown } from "../../ui/Markdown";
import { FileCards } from "../files/FileCards";
import { ThreadText } from "../threads/ThreadText";
import { VoiceNote } from "../voiceNote/VoiceNote";
import { useTimesPull } from "./timesPull";

const REPLY_AT = 56;
const REPLY_MAX = 76;
const TIMES_MAX = 72;

export type BubbleRect = { x: number; y: number; width: number; height: number };

export function Bubble({ item, last }: { item: Talk; last: boolean }) {
  const { c } = useTheme();
  const mine = item.kind === "user";
  const attachments = item.kind === "user" ? otherFiles(item.attachments, item.voiceNote) : [];
  const hasText = item.text.trim().length > 0;
  const media = attachments.length ? (
    <View style={{ marginBottom: hasText ? 4 : 0 }}>
      <FileCards botId={item.botId} paths={attachments.map((a) => a.path)} mine={mine} />
    </View>
  ) : null;
  if (!hasText && !item.voiceNote) return media;
  return (
    <View style={{ alignItems: mine ? "flex-end" : "flex-start" }}>
      {media}
      <View
        style={{
          paddingHorizontal: BUBBLE_PADDING,
          paddingVertical: 8,
          ...bubbleCorners(mine, last),
          backgroundColor: mine ? c.me : c.bubble,
        }}
      >
        {mine ? (
          <>
            {item.kind === "user" && item.part ? (
              <T v="meta" color={c.onMe} lines={1} style={{ fontSize: 12, lineHeight: 16, opacity: 0.68 }}>
                {item.part.name}
              </T>
            ) : null}
            {item.voiceNote ? (
              <VoiceNote item={item} note={item.voiceNote} />
            ) : (
              <T v="msg" color={c.onMe}>
                <ThreadText text={item.text} />
              </T>
            )}
          </>
        ) : item.voiceNote ? (
          <VoiceNote item={item} note={item.voiceNote} />
        ) : (
          <Markdown text={item.text} color={c.ink} botId={item.botId} chat />
        )}
      </View>
    </View>
  );
}

export function QuoteLine({
  quote,
  by,
  present,
  onPress,
}: {
  quote: Quote;
  by: string;
  present: boolean;
  onPress?: () => void;
}) {
  const { c } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={!present}
      accessibilityRole="button"
      accessibilityLabel={`${replyLabel(by, quote.from)}: ${quote.text}`}
      accessibilityHint={present ? "Shows the original" : "No longer in this chat"}
      style={({ pressed }) => ({
        maxWidth: "78%",
        marginHorizontal: 6,
        marginBottom: 3,
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: c.line2,
        backgroundColor: pressed ? c.hover : "transparent",
        opacity: present ? 1 : 0.75,
        gap: 1,
      })}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        <Reply size={12} color={c.ink3} strokeWidth={2} />
        <T v="cap" color={c.ink3} style={{ fontSize: 12, lineHeight: 16 }}>
          {replyLabel(by, quote.from)}
        </T>
      </View>
      <T v="meta" color={c.ink3} lines={2}>
        {quote.text}
      </T>
    </Pressable>
  );
}

export const Message = memo(function Message({
  item,
  quotePresent,
  follows,
  flash,
  hidden,
  first,
  last,
  receipt,
  onReply,
  onHold,
  onQuote,
}: {
  item: Talk;
  quotePresent: boolean;
  follows: boolean;
  flash: boolean;
  hidden: boolean;
  first: boolean;
  last: boolean;
  receipt: Receipt["label"] | null;
  onReply: (id: string) => void;
  onHold: (id: string, rect: BubbleRect) => void;
  onQuote: (id: string) => void;
}) {
  const { c } = useTheme();
  const screen = useWindowDimensions();
  const mine = item.kind === "user";
  const groups = reactionGroups(item.reactions);
  const bubble = useRef<View>(null);
  const x = useSharedValue(0);
  const armed = useSharedValue(0);
  const ring = useSharedValue(0);
  const times = useTimesPull();

  useEffect(() => {
    if (flash)
      ring.value = withSequence(withTiming(1, { duration: 160 }), withDelay(700, withTiming(0, { duration: 500 })));
  }, [flash, ring]);

  const clock = timeLabel(item.at, item.at);
  const reply = () => onReply(item.id);
  const hold = () =>
    bubble.current?.measureInWindow((bx, by, width, height) => {
      feel.commit();
      onHold(item.id, { x: bx, y: by, width, height });
    });

  const swipe = Gesture.Pan()
    .activeOffsetX([-14, 14])
    .failOffsetY([-12, 12])
    .onUpdate((e) => {
      times.value = Math.min(TIMES_MAX, Math.max(0, -e.translationX * 0.6));
      x.value = Math.min(REPLY_MAX, Math.max(0, e.translationX * 0.6));
      if (x.value >= REPLY_AT && !armed.value) {
        armed.value = 1;
        scheduleOnRN(feel.toggle);
      }
      if (x.value < REPLY_AT) armed.value = 0;
    })
    .onEnd(() => {
      if (x.value >= REPLY_AT) scheduleOnRN(reply);
      armed.value = 0;
      x.value = withSpring(0, { damping: 24, stiffness: 300 });
      times.value = withTiming(0, { duration: 220 });
    });
  const press = Gesture.LongPress()
    .minDuration(380)
    .onStart(() => scheduleOnRN(hold));
  const gesture = Gesture.Race(swipe, press);

  const slide = useAnimatedStyle(() => ({ transform: [{ translateX: x.value - (mine ? times.value : 0) }] }));
  const time = useAnimatedStyle(() => ({
    opacity: interpolate(times.value, [12, TIMES_MAX], [0, 1], "clamp"),
    transform: [{ translateX: TIMES_MAX - times.value }],
  }));
  const icon = useAnimatedStyle(() => ({
    opacity: interpolate(x.value, [12, REPLY_AT], [0, 1], "clamp"),
    transform: [{ scale: interpolate(x.value, [12, REPLY_AT], [0.6, 1], "clamp") }],
  }));
  const outline = useAnimatedStyle(() => ({ opacity: ring.value }));

  return (
    <View style={{ alignItems: mine ? "flex-end" : "flex-start", marginTop: groups.length ? 14 : first ? 4 : -4 }}>
      <Animated.View
        style={[{ position: "absolute", left: 4, top: 0, bottom: 0, justifyContent: "center" }, icon]}
        pointerEvents="none"
      >
        <View
          style={{
            width: 32,
            height: 32,
            borderRadius: 16,
            backgroundColor: c.bubble,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Reply size={16} color={c.ink2} strokeWidth={2} />
        </View>
      </Animated.View>
      <Animated.View
        style={[{ position: "absolute", right: 0, top: 0, bottom: 0, justifyContent: "center" }, time]}
        pointerEvents="none"
        importantForAccessibility="no-hide-descendants"
      >
        <T v="msgMeta" color={c.ink3} style={{ fontSize: 12, lineHeight: 16 }}>
          {clock}
        </T>
      </Animated.View>
      <GestureDetector gesture={gesture}>
        <Animated.View style={[{ alignItems: mine ? "flex-end" : "flex-start", width: "100%" }, slide]}>
          {item.kind === "bot" && item.routine ? (
            <View
              accessible
              accessibilityLabel={`Routine: ${item.routines?.join(", ") ?? item.routine}`}
              style={{ flexDirection: "row", alignItems: "center", gap: 5, marginLeft: 14, marginBottom: 4 }}
            >
              <Repeat size={13} color={c.ink3} strokeWidth={2} />
              <T v="meta" color={c.ink3}>
                {routineLabel(item)}
              </T>
            </View>
          ) : null}
          {item.replyTo && !follows ? (
            <QuoteLine
              quote={item.replyTo}
              by={mine ? HUMAN : item.botId}
              present={quotePresent}
              onPress={() => item.replyTo && onQuote(item.replyTo.id)}
            />
          ) : null}
          <View style={{ flexDirection: mine ? "row-reverse" : "row", alignItems: "flex-end", gap: 5 }}>
            <View
              ref={bubble}
              collapsable={false}
              accessible={!item.voiceNote}
              accessibilityLabel={`${mine ? "You" : item.botId}: ${item.text}. ${clock}`}
              accessibilityHint="Hold to react, swipe right to reply"
              accessibilityActions={[
                { name: "longpress", label: "React" },
                { name: "activate", label: "Reply" },
              ]}
              onAccessibilityAction={(e) => (e.nativeEvent.actionName === "longpress" ? hold() : reply())}
              style={{ maxWidth: bubbleWidth(screen.width), opacity: hidden ? 0 : 1 }}
            >
              <Bubble item={item} last={last} />
              <Animated.View
                pointerEvents="none"
                style={[
                  { position: "absolute", inset: -3, borderRadius: 21, borderWidth: 2, borderColor: c.ink3 },
                  outline,
                ]}
              />
              {groups.length ? <Badge groups={groups} mine={mine} /> : null}
            </View>
          </View>
          {item.kind === "bot" ? <FileCards botId={item.botId} paths={filesIn(item.text)} /> : null}
          {receipt ? (
            <T v="msgMeta" color={c.ink3} style={{ marginTop: 3, marginHorizontal: 4 }}>
              {receipt}
            </T>
          ) : null}
        </Animated.View>
      </GestureDetector>
    </View>
  );
});

function Badge({ groups, mine }: { groups: ReturnType<typeof reactionGroups>; mine: boolean }) {
  const { c, dark } = useTheme();
  return (
    <View
      accessibilityLabel={`Reactions: ${groups.map((g) => g.emoji).join(" ")}`}
      style={{
        position: "absolute",
        top: -15,
        ...(mine ? { left: -10 } : { right: -10 }),
        flexDirection: "row",
        alignItems: "center",
        gap: 2,
        height: 28,
        paddingHorizontal: 7,
        borderRadius: 14,
        backgroundColor: c.field,
        borderWidth: 2,
        borderColor: c.bg,
        shadowColor: "#000",
        shadowOpacity: dark ? 0.4 : 0.12,
        shadowRadius: 6,
        shadowOffset: { width: 0, height: 2 },
        elevation: 3,
      }}
    >
      {groups.map((g) => (
        <View key={g.emoji} style={{ flexDirection: "row", alignItems: "baseline" }}>
          <T style={{ fontSize: 14, lineHeight: 18 }}>{g.emoji}</T>
          {g.count > 1 ? (
            <T v="cap" color={c.ink3} style={{ fontSize: 11 }}>
              {g.count}
            </T>
          ) : null}
        </View>
      ))}
    </View>
  );
}

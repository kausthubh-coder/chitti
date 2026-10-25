import { quoteOf, type Talk } from "@chitti/core/chat.logic";
import { ArrowUp, Plus, Square, X } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { feel } from "../../lib/haptics";
import { getClient } from "../../lib/store";
import { TYPE, useTheme } from "../../lib/theme";
import { Fab, T, useFloat } from "../../ui/kit";

const drafts = new Map<string, string>();

export function setDraft(botId: string, text: string) {
  drafts.set(botId, text);
}

export function Composer({
  botId,
  working,
  onHeight,
  replying,
  onCancelReply,
}: {
  botId: string;
  working: boolean;
  onHeight: (height: number) => void;
  replying: Talk | null;
  onCancelReply: () => void;
}) {
  const { c } = useTheme();
  const float = useFloat();
  const insets = useSafeAreaInsets();
  const [text, setText] = useState(() => drafts.get(botId) ?? "");
  const input = useRef<TextInput>(null);
  useEffect(() => {
    if (replying) input.current?.focus();
  }, [replying]);
  const update = (v: string) => {
    setText(v);
    drafts.set(botId, v);
  };
  const send = () => {
    const value = text.trim();
    if (!value) return;
    update("");
    feel.commit();
    getClient().send({ type: "chat.send", botId, text: value, ...(replying ? { replyTo: replying.id } : {}) });
    onCancelReply();
  };
  const showSend = text.trim().length > 0;
  return (
    <KeyboardStickyView
      offset={{ closed: 0, opened: insets.bottom }}
      style={{ position: "absolute", left: 0, right: 0, bottom: 0 }}
    >
      <View
        onLayout={(e) => onHeight(e.nativeEvent.layout.height)}
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "flex-end",
          gap: 10,
          paddingHorizontal: 14,
          paddingTop: 28,
          paddingBottom: insets.bottom + 12,
        }}
      >
        <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
          <Defs>
            <LinearGradient id="composer-fade" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={c.bg} stopOpacity={0} />
              <Stop offset="0.45" stopColor={c.bg} stopOpacity={1} />
              <Stop offset="1" stopColor={c.bg} stopOpacity={1} />
            </LinearGradient>
          </Defs>
          <Rect width="100%" height="100%" fill="url(#composer-fade)" />
        </Svg>
        {replying ? (
          <View style={{ width: "100%", paddingLeft: 58 }}>
            <View
              style={[
                {
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 10,
                  paddingLeft: 14,
                  paddingRight: 6,
                  paddingVertical: 6,
                  borderRadius: 18,
                  borderLeftWidth: 3,
                  borderLeftColor: c.ink3,
                  backgroundColor: c.field,
                },
                float,
              ]}
            >
              <View style={{ flex: 1 }}>
                <T v="cap" color={c.ink2}>
                  Replying to {replying.kind === "user" ? "yourself" : botId}
                </T>
                <T v="meta" color={c.ink3} lines={1}>
                  {quoteOf(replying).text}
                </T>
              </View>
              <Pressable
                onPress={onCancelReply}
                accessibilityRole="button"
                accessibilityLabel="Cancel reply"
                hitSlop={6}
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 16,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: c.bubble,
                }}
              >
                <X size={16} color={c.ink3} strokeWidth={2} />
              </Pressable>
            </View>
          </View>
        ) : null}
        <Fab label="Add" size={48}>
          <Plus size={21} color={c.ink} strokeWidth={1.75} />
        </Fab>
        <View
          style={[
            {
              flex: 1,
              minHeight: 48,
              borderRadius: 24,
              backgroundColor: c.field,
              flexDirection: "row",
              alignItems: "flex-end",
              paddingLeft: 18,
              paddingRight: 4,
              paddingVertical: 4,
            },
            float,
          ]}
        >
          <TextInput
            ref={input}
            value={text}
            onChangeText={update}
            placeholder={`Ask ${botId}`}
            placeholderTextColor={c.ink3}
            multiline
            accessibilityLabel={`Message ${botId}`}
            style={[TYPE.body, { flex: 1, color: c.ink, maxHeight: 140, paddingVertical: 9 }]}
          />
          {showSend || !working ? (
            <Pressable
              onPress={send}
              disabled={!showSend}
              accessibilityLabel="Send"
              style={{
                width: 40,
                height: 40,
                borderRadius: 20,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: showSend ? c.ink : c.bubble,
              }}
            >
              <ArrowUp size={18} color={showSend ? c.onInk : c.ink3} strokeWidth={2} />
            </Pressable>
          ) : (
            <Pressable
              onPress={() => {
                feel.stop();
                getClient().send({ type: "turn.stop", botId });
              }}
              accessibilityLabel={`Stop ${botId}`}
              style={{
                width: 40,
                height: 40,
                borderRadius: 20,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: c.bubble,
              }}
            >
              <Square size={14} color={c.ink2} fill={c.ink2} />
            </Pressable>
          )}
        </View>
      </View>
    </KeyboardStickyView>
  );
}

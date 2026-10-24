import { ArrowUp, Plus, Square } from "lucide-react-native";
import { useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { getClient } from "../../lib/store";
import { TYPE, useTheme } from "../../lib/theme";
import { Fab, useFloat } from "../../ui/kit";

const drafts = new Map<string, string>();

export function setDraft(botId: string, text: string) {
  drafts.set(botId, text);
}

export function Composer({ botId, working }: { botId: string; working: boolean }) {
  const { c } = useTheme();
  const float = useFloat();
  const insets = useSafeAreaInsets();
  const [text, setText] = useState(() => drafts.get(botId) ?? "");
  const update = (v: string) => {
    setText(v);
    drafts.set(botId, v);
  };
  const send = () => {
    const value = text.trim();
    if (!value) return;
    update("");
    getClient().send({ type: "chat.send", botId, text: value });
  };
  const showSend = text.trim().length > 0;
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "flex-end",
        gap: 10,
        paddingHorizontal: 14,
        paddingTop: 10,
        paddingBottom: insets.bottom + 12,
        backgroundColor: c.bg,
      }}
    >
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
            onPress={() => getClient().send({ type: "turn.stop", botId })}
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
  );
}

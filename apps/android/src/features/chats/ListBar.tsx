import { botName } from "@chitti/core/bots.logic";
import type { Bot } from "@chitti/core/protocol";
import { router } from "expo-router";
import { Search, Settings, SquarePen, X } from "lucide-react-native";
import type { RefObject } from "react";
import { Pressable, TextInput, View } from "react-native";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { TYPE, useBubbles, useTheme } from "../../lib/theme";
import { Avatar } from "../../ui/Avatar";
import { LiquidFill } from "../../ui/Glass";
import { IconButton, T, useFloat } from "../../ui/kit";

export const LIST_BAR_SPACE = 88;

export function ListBar({
  input,
  query,
  searching,
  scope,
  onQuery,
  onScope,
  onFocus,
  onClose,
  onSubmit,
}: {
  input: RefObject<TextInput | null>;
  query: string;
  searching: boolean;
  scope: Bot | undefined;
  onQuery: (query: string) => void;
  onScope: (botId: string | null) => void;
  onFocus: () => void;
  onClose: () => void;
  onSubmit: () => void;
}) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const bubbles = useBubbles();
  const float = useFloat();
  return (
    <KeyboardStickyView
      offset={{ closed: 0, opened: insets.bottom }}
      style={{ position: "absolute", left: 0, right: 0, bottom: 0 }}
    >
      <Svg pointerEvents="none" style={{ position: "absolute", top: -20, left: 0, right: 0, bottom: 0 }}>
        <Defs>
          <LinearGradient id="list-fade" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={c.bg} stopOpacity={0} />
            <Stop offset="0.35" stopColor={c.bg} stopOpacity={1} />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#list-fade)" />
      </Svg>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 4,
          paddingHorizontal: 8,
          paddingTop: 8,
          paddingBottom: insets.bottom + 12,
        }}
      >
        {searching ? null : (
          <IconButton label="Settings" onPress={() => router.push("/settings")}>
            <Settings size={23} color={c.ink} strokeWidth={1.75} />
          </IconButton>
        )}
        <View
          style={[
            {
              flex: 1,
              minHeight: 44,
              borderRadius: 22,
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              paddingLeft: 14,
              backgroundColor: bubbles ? undefined : c.bubble,
            },
            bubbles ? float : null,
          ]}
        >
          {bubbles ? <LiquidFill radius={22} dense /> : null}
          <Search size={18} color={c.ink3} strokeWidth={2} />
          {scope ? (
            <Pressable
              onPress={() => onScope(null)}
              accessibilityRole="button"
              accessibilityLabel={`Search all chats, not only ${botName(scope)}`}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 5,
                height: 32,
                maxWidth: "45%",
                paddingLeft: 4,
                paddingRight: 10,
                borderRadius: 16,
                backgroundColor: c.bubble2,
              }}
            >
              <Avatar bot={scope} face="resting" size={24} />
              <T v="cap" lines={1} style={{ flexShrink: 1, fontSize: 14, lineHeight: 20 }}>
                {botName(scope)}
              </T>
            </Pressable>
          ) : null}
          <TextInput
            ref={input}
            value={query}
            onChangeText={onQuery}
            onFocus={onFocus}
            onKeyPress={(e) => {
              if (e.nativeEvent.key === "Backspace" && !query && scope) onScope(null);
            }}
            onSubmitEditing={onSubmit}
            placeholder={scope ? "" : "Search"}
            placeholderTextColor={c.ink3}
            accessibilityLabel="Search bots and messages"
            autoCorrect={false}
            autoCapitalize="none"
            returnKeyType="search"
            submitBehavior="submit"
            style={[TYPE.body, { flex: 1, color: c.ink, paddingVertical: 8 }]}
          />
        </View>
        {searching ? (
          <IconButton label="Close search" onPress={onClose}>
            <X size={23} color={c.ink} strokeWidth={1.75} />
          </IconButton>
        ) : (
          <IconButton label="New bot" onPress={() => router.push("/new")}>
            <SquarePen size={23} color={c.ink} strokeWidth={1.75} />
          </IconButton>
        )}
      </View>
    </KeyboardStickyView>
  );
}

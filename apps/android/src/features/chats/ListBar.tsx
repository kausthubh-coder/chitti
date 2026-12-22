import { botName } from "@chitti/core/bots.logic";
import type { Bot } from "@chitti/core/protocol";
import { router } from "expo-router";
import { Search, Settings, SquarePen, X } from "lucide-react-native";
import type { RefObject } from "react";
import { Pressable, TextInput, View } from "react-native";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { TYPE, useTheme } from "../../lib/theme";
import { Avatar } from "../../ui/Avatar";
import { EdgeFade } from "../../ui/EdgeFade";
import { Round, T, usePill } from "../../ui/kit";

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
  const pill = usePill();
  const insets = useSafeAreaInsets();
  return (
    <KeyboardStickyView
      offset={{ closed: 0, opened: insets.bottom }}
      style={{ position: "absolute", left: 0, right: 0, bottom: 0 }}
    >
      <EdgeFade edge="bottom" />
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          paddingHorizontal: 12,
          paddingTop: 8,
          paddingBottom: insets.bottom + 12,
        }}
      >
        {searching ? null : (
          <Round label="Settings" onPress={() => router.push("/settings")}>
            <Settings size={21} color={c.ink} strokeWidth={1.75} />
          </Round>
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
            },
            pill,
          ]}
        >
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
            cursorColor={c.ink}
            selectionHandleColor={c.ink}
            accessibilityLabel="Search bots and messages"
            autoCorrect={false}
            autoCapitalize="none"
            returnKeyType="search"
            submitBehavior="submit"
            style={[TYPE.body, { flex: 1, color: c.ink, paddingVertical: 8 }]}
          />
        </View>
        {searching ? (
          <Round label="Close search" onPress={onClose}>
            <X size={21} color={c.ink} strokeWidth={1.75} />
          </Round>
        ) : (
          <Round label="New bot" onPress={() => router.push("/new")}>
            <SquarePen size={21} color={c.ink} strokeWidth={1.75} />
          </Round>
        )}
      </View>
    </KeyboardStickyView>
  );
}

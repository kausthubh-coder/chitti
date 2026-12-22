import { chatList } from "@chitti/core/bots.logic";
import { Redirect, router, useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { BackHandler, FlatList, Pressable, ScrollView, type TextInput, View } from "react-native";
import type { SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";
import { useKeyboardState } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ChatRow, PinnedRow, WaitingRow } from "../features/chats/ChatRow";
import { LIST_BAR_SPACE, ListBar } from "../features/chats/ListBar";
import { RowMenu, type RowRect } from "../features/chats/RowMenu";
import { useReadTimes } from "../features/chats/read";
import { chatResults, SearchResults } from "../features/chats/SearchResults";
import { useOrderedBots } from "../lib/bots";
import { serverChosen, useChitti, useNow } from "../lib/store";
import { useTheme } from "../lib/theme";
import { T } from "../ui/kit";
import { Offline } from "../ui/Offline";
import { UpdateBanner } from "../ui/UpdateBanner";

export default function Home() {
  if (!serverChosen()) return <Redirect href="/settings" />;
  return <Chats />;
}

function Chats() {
  const { c } = useTheme();
  const { state, status } = useChitti();
  const bots = useOrderedBots(state);
  const { pins, rest } = chatList(bots);
  const now = useNow();
  useReadTimes();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardState();
  const openRow = useRef<SwipeableMethods | null>(null);
  const input = useRef<TextInput>(null);
  const [query, setQuery] = useState("");
  const [held, setHeld] = useState<{ id: string; rect: RowRect } | null>(null);
  const searching = query.trim().length > 0;
  const heldRow = held ? bots.find((b) => b.id === held.id) : undefined;
  const hold = (id: string, rect: RowRect) => setHeld({ id, rect });
  useFocusEffect(
    useCallback(() => {
      if (!searching) return;
      const back = BackHandler.addEventListener("hardwareBackPress", () => {
        setQuery("");
        return true;
      });
      return () => back.remove();
    }, [searching]),
  );
  const title = (
    <>
      <T v="large" style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 10 }}>
        Chats
      </T>
      <Offline />
    </>
  );
  const space = { paddingTop: insets.top, paddingBottom: Math.max(insets.bottom, keyboard.height) + LIST_BAR_SPACE };
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      {searching ? (
        <ScrollView contentContainerStyle={space} keyboardShouldPersistTaps="handled">
          {title}
          <SearchResults query={query} bots={bots} onDone={() => setQuery("")} />
        </ScrollView>
      ) : (
        <FlatList
          data={rest}
          keyExtractor={(b) => b.id}
          contentContainerStyle={space}
          ListHeaderComponent={
            <>
              {title}
              <UpdateBanner />
              <WaitingRow bots={bots} />
              <PinnedRow pins={pins} onHold={hold} />
            </>
          }
          ListEmptyComponent={
            status === "online" && !pins.length ? (
              <Pressable
                onPress={() => router.push("/new")}
                accessibilityRole="button"
                android_ripple={{ color: c.select }}
                style={{ paddingHorizontal: 16, paddingVertical: 18, gap: 4 }}
              >
                <T v="sub">No bots yet</T>
                <T color={c.ink3}>Make your first one: it gets its own chat, folder and memory.</T>
              </Pressable>
            ) : null
          }
          renderItem={({ item, index }) => (
            <ChatRow b={item} first={index === 0} now={now} openRow={openRow} onHold={hold} />
          )}
        />
      )}
      <View
        pointerEvents="none"
        style={{ position: "absolute", top: 0, left: 0, right: 0, height: insets.top, backgroundColor: c.bg }}
      />
      <ListBar
        input={input}
        query={query}
        onQuery={setQuery}
        onSubmit={() => chatResults(bots, query.trim())[0]?.open()}
      />
      {held && heldRow ? <RowMenu row={heldRow} rect={held.rect} onClose={() => setHeld(null)} /> : null}
    </View>
  );
}

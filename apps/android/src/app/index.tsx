import { askTitle } from "@chitti/core/ask.logic";
import { botName, chatList } from "@chitti/core/bots.logic";
import { withoutHidden } from "@chitti/core/hidden.logic";
import type { BotRow } from "@chitti/core/state.logic";
import { Redirect, router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { BackHandler, type FlatList, Keyboard, Pressable, ScrollView, type TextInput, View } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import Animated, {
  FadeIn,
  FadeOut,
  LinearTransition,
  useAnimatedStyle,
  useReducedMotion,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { NewBot } from "../features/bots/NewBot";
import { ChatRow, PinnedRow } from "../features/chats/ChatRow";
import { LIST_BAR_SPACE, ListBar } from "../features/chats/ListBar";
import { RowMenu, type RowRect } from "../features/chats/RowMenu";
import { rowActions } from "../features/chats/rowActions";
import { chatResults, SearchResults } from "../features/chats/SearchResults";
import { Spot } from "../features/chats/Spot";
import type { OpenRow } from "../features/chats/SwipeRow";
import { setHidden, setSkipped, useHidden, useSkipped } from "../features/chats/saved";
import { useSettledOrder } from "../features/chats/useSettledOrder";
import { NeedsYouRow } from "../features/pages/NeedsYouRow";
import { useOrderedBots } from "../lib/bots";
import { feel } from "../lib/haptics";
import { serverChosen, useChitti, useNow } from "../lib/store";
import { FONTS, useTheme } from "../lib/theme";
import { Avatar } from "../ui/Avatar";
import { EdgeFade } from "../ui/EdgeFade";
import { T, usePill } from "../ui/kit";
import { Offline } from "../ui/Offline";
import { UpdateBanner } from "../ui/UpdateBanner";

const HEADER = 60;
const PEEK_SPEAKS_MS = 5000;
const UNDO_MS = 5000;
const MOVE = LinearTransition.duration(320);

export default function Home() {
  const { state, status } = useChitti();
  const [first, setFirst] = useState(false);
  const met = useCallback(() => setFirst(false), []);
  if (!first && status === "online" && !Object.keys(state.bots).length) setFirst(true);
  if (!serverChosen()) return <Redirect href="/settings/devices" />;
  return first ? <NewBot onFirst={met} /> : <Chats />;
}

function Peek({ row, away, onTop }: { row: BotRow | null; away: boolean; onTop: () => void }) {
  const pill = usePill();
  const still = useReducedMotion();
  const [says, setSays] = useState<string | null>(null);
  const id = away ? row?.card?.id : undefined;
  useEffect(() => {
    if (!id) return;
    setSays(id);
    const timer = setTimeout(() => setSays(null), PEEK_SPEAKS_MS);
    return () => clearTimeout(timer);
  }, [id]);
  const look = useAnimatedStyle(() => ({
    opacity: withTiming(away ? 1 : 0, { duration: 200 }),
    transform: [{ translateY: still ? 0 : withSpring(away ? 0 : 14, { damping: 14, stiffness: 220 }) }],
  }));
  if (!row?.card) return null;
  const asked = askTitle(row.card.card);
  return (
    <Animated.View style={[{ flex: 1, alignItems: "flex-end" }, look]} pointerEvents={away ? "auto" : "none"}>
      <Pressable
        onPress={onTop}
        accessibilityRole="button"
        accessibilityLabel={`${botName(row.state.bot)} is waiting: ${asked}. Go to the top`}
        accessibilityElementsHidden={!away}
        importantForAccessibility={away ? "yes" : "no-hide-descendants"}
        style={{ flexDirection: "row", alignItems: "center", gap: 8, height: 48 }}
      >
        {says === id && id ? (
          <Animated.View
            entering={still ? undefined : FadeIn.duration(200)}
            exiting={still ? undefined : FadeOut.duration(200)}
            style={[
              {
                flexShrink: 1,
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderRadius: 16,
              },
              pill,
            ]}
          >
            <T v="cap" lines={1} style={{ fontSize: 14, fontFamily: FONTS.semibold }}>
              {asked}
            </T>
          </Animated.View>
        ) : null}
        <Avatar bot={row.state.bot} face={away ? "need" : "resting"} size={40} />
      </Pressable>
    </Animated.View>
  );
}

function Undo({ row, bottom, onDone }: { row: BotRow; bottom: number; onDone: (undo: boolean) => void }) {
  const { c } = useTheme();
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const timer = setTimeout(() => done.current(false), UNDO_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <Animated.View
      entering={FadeIn.duration(180)}
      exiting={FadeOut.duration(140)}
      accessibilityLiveRegion="polite"
      style={{
        position: "absolute",
        left: 12,
        right: 12,
        bottom,
        flexDirection: "row",
        alignItems: "center",
        minHeight: 48,
        paddingLeft: 18,
        paddingRight: 6,
        borderRadius: 24,
        backgroundColor: c.ink,
      }}
    >
      <T v="cap" color={c.onInk} lines={1} style={{ flex: 1, fontSize: 14, lineHeight: 20 }}>
        {botName(row.state.bot)} is hidden until it needs you
      </T>
      <Pressable
        onPress={() => done.current(true)}
        accessibilityRole="button"
        style={{ minHeight: 44, paddingHorizontal: 14, justifyContent: "center" }}
      >
        <T v="cap" color={c.onInk} style={{ fontSize: 14, fontFamily: FONTS.semibold }}>
          Undo
        </T>
      </Pressable>
    </Animated.View>
  );
}

function Chats() {
  const { c } = useTheme();
  const { state } = useChitti();
  const { find } = useLocalSearchParams<{ find?: string }>();
  const bots = useOrderedBots(state);
  const now = useNow();
  const still = useReducedMotion();
  const hidden = useHidden();
  const skipped = useSkipped();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardState();
  const openRow = useRef<OpenRow>(null);
  const input = useRef<TextInput>(null);
  const list = useRef<FlatList<BotRow>>(null);
  const [query, setQuery] = useState("");
  const [finding, setFinding] = useState(false);
  const [scope, setScope] = useState<string | null>(null);
  const [showHidden, setShowHidden] = useState(false);
  const [undo, setUndo] = useState<BotRow | null>(null);
  const [held, setHeld] = useState<{ id: string; rect: RowRect } | null>(null);
  const [pastSpot, setPastSpot] = useState(false);
  const spotEnd = useRef(0);
  const byId = new Map(bots.map((b) => [b.id, b]));
  const searching = finding || query.trim().length > 0;
  const plan = chatList(bots, { skipped });
  const quiet = withoutHidden(plan.rest, hidden);
  const { shown, scrolled, moveNow, touches, onScroll } = useSettledOrder(
    {
      spot: plan.spot?.card ? { id: plan.spot.id, card: plan.spot.card } : null,
      pins: plan.pins.map((b) => b.id),
      rest: (showHidden ? plan.rest : quiet.shown).map((b) => b.id),
    },
    !searching,
  );
  const live = (ids: string[]) => ids.flatMap((id) => byId.get(id) ?? []);
  const ask = shown.spot;
  const spot = ask && byId.get(ask.id);
  const pins = live(shown.pins);
  const heldRow = held ? byId.get(held.id) : undefined;
  const events = {
    onHold: useCallback((id: string, rect: RowRect) => setHeld({ id, rect }), []),
    onMove: useCallback(
      (row: BotRow, hid: boolean) => {
        moveNow();
        setUndo(hid ? row : null);
      },
      [moveNow],
    ),
  };
  const closeSearch = useCallback(() => {
    setQuery("");
    setScope(null);
    setFinding(false);
    Keyboard.dismiss();
  }, []);
  useFocusEffect(
    useCallback(() => {
      if (!find) return;
      router.setParams({ find: undefined });
      setScope(find);
      setFinding(true);
      input.current?.focus();
    }, [find]),
  );
  useFocusEffect(
    useCallback(() => {
      if (!searching) return;
      const back = BackHandler.addEventListener("hardwareBackPress", () => {
        closeSearch();
        return true;
      });
      return () => back.remove();
    }, [searching, closeSearch]),
  );
  const bottom = Math.max(insets.bottom, keyboard.height) + LIST_BAR_SPACE;
  const title = (
    <>
      <View accessibilityRole="header" style={{ height: HEADER, justifyContent: "center", paddingLeft: 16 }}>
        <T v="large">Chats</T>
      </View>
      <Offline />
    </>
  );
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      {searching ? (
        <ScrollView
          contentContainerStyle={{ paddingTop: insets.top, paddingBottom: bottom }}
          keyboardShouldPersistTaps="handled"
        >
          {title}
          <SearchResults
            query={query}
            scope={scope}
            bots={bots}
            onQuery={setQuery}
            onScope={(id) => {
              setScope(id);
              input.current?.focus();
            }}
            onDone={closeSearch}
          />
        </ScrollView>
      ) : (
        <View style={{ flex: 1 }} {...touches}>
          <Animated.FlatList
            ref={list}
            data={live(shown.rest)}
            keyExtractor={(b) => b.id}
            onScroll={(e) => {
              onScroll(e);
              setPastSpot(e.nativeEvent.contentOffset.y > spotEnd.current);
            }}
            onScrollBeginDrag={() => openRow.current?.close()}
            scrollEventThrottle={32}
            itemLayoutAnimation={still ? undefined : MOVE}
            contentContainerStyle={{ paddingTop: insets.top, paddingBottom: bottom }}
            ListHeaderComponent={
              <>
                {title}
                <UpdateBanner />
                <NeedsYouRow />
                {ask && spot ? (
                  <Animated.View
                    key={ask.card.id}
                    entering={still ? undefined : FadeIn.duration(260)}
                    onLayout={({ nativeEvent: { layout } }) => {
                      spotEnd.current = layout.y + layout.height;
                    }}
                  >
                    <Spot
                      row={spot}
                      card={ask.card}
                      now={now}
                      onOpen={() => {
                        feel.toggle();
                        router.push({ pathname: "/b/[id]", params: { id: spot.id, item: ask.card.id } });
                      }}
                      onSkip={() => {
                        moveNow();
                        setSkipped(ask.card.id, true);
                      }}
                      onAnswer={moveNow}
                    />
                  </Animated.View>
                ) : null}
                <PinnedRow pins={pins} {...events} />
              </>
            }
            ListFooterComponent={
              quiet.hiddenCount ? (
                <Pressable
                  onPress={() => {
                    feel.toggle();
                    moveNow();
                    setShowHidden((all) => !all);
                  }}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: showHidden }}
                  style={{ height: 52, alignItems: "center", justifyContent: "center" }}
                >
                  <T v="cap" color={c.ink3} style={{ fontSize: 14 }}>
                    {showHidden ? "Show fewer" : `${quiet.hiddenCount} hidden`}
                  </T>
                </Pressable>
              ) : null
            }
            renderItem={({ item, index }) => (
              <ChatRow b={item} first={index === 0} now={now} openRow={openRow} {...events} />
            )}
          />
        </View>
      )}
      <View pointerEvents="none" style={{ position: "absolute", top: 0, left: 0, right: 0, height: insets.top }}>
        <EdgeFade edge="top" />
      </View>
      {searching ? null : (
        <View pointerEvents="box-none" style={{ position: "absolute", top: insets.top, left: 12, right: 12 }}>
          <Peek
            row={plan.spot}
            away={scrolled && pastSpot}
            onTop={() => {
              feel.toggle();
              list.current?.scrollToOffset({ offset: 0, animated: !still });
            }}
          />
        </View>
      )}
      <ListBar
        input={input}
        query={query}
        searching={searching}
        scope={scope ? byId.get(scope)?.state.bot : undefined}
        onQuery={setQuery}
        onScope={setScope}
        onFocus={() => setFinding(true)}
        onClose={closeSearch}
        onSubmit={() => {
          if (!scope) chatResults(bots, query.trim())[0]?.open();
        }}
      />
      {undo ? (
        <Undo
          key={undo.id}
          row={undo}
          bottom={insets.bottom + 76}
          onDone={(back) => {
            if (back) {
              moveNow();
              setHidden(undo.state.bot, false);
            }
            setUndo(null);
          }}
        />
      ) : null}
      {held && heldRow ? (
        <RowMenu
          row={heldRow}
          rect={held.rect}
          actions={rowActions(heldRow, hidden, events.onMove)}
          onClose={() => setHeld(null)}
        />
      ) : null}
    </View>
  );
}

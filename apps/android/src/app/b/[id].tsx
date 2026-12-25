import { botName, firstReplyState } from "@chitti/core/bots.logic";
import { isTalk, newSince, openRequests, type Receipt, receipt, type Talk } from "@chitti/core/chat.logic";
import { type ChatRow, chatRows, type OpenAsk, openAsks, type Quiet as QuietRow } from "@chitti/core/chatRows.logic";
import type { ChatItemOf, Live } from "@chitti/core/protocol";
import { draftOf } from "@chitti/core/ruleEdit.logic";
import { canUndo } from "@chitti/core/rules.logic";
import { botRows } from "@chitti/core/state.logic";
import { PAST_GAP } from "@chitti/core/sync.logic";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { ArrowDown, ChevronLeft, Monitor } from "lucide-react-native";
import { memo, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, useWindowDimensions, View } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import { useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { rememberAssistantBot } from "../../features/assist/lastBot";
import { CALL_ROOM, CallCapsule, CallRoom } from "../../features/call/CallCapsule";
import { CallItem } from "../../features/call/CallItem";
import { calls, onCall, useCall } from "../../features/call/callStore";
import { VoiceItem } from "../../features/call/VoiceItem";
import { AskCard } from "../../features/chat/AskCard";
import { AskedBubble, ReplyBubble, ThingCard, WebhookCard } from "../../features/chat/Card";
import { Composer } from "../../features/chat/Composer";
import { ResultCard } from "../../features/chat/DynamicCard";
import { type BubbleRect, Message } from "../../features/chat/Message";
import { useUnsent } from "../../features/chat/outbox";
import { Tapback } from "../../features/chat/Tapback";
import { TimesPull } from "../../features/chat/timesPull";
import { UnsentMessage } from "../../features/chat/UnsentMessage";
import { DidPanel, HandoffNote, ListResult, WorkLine } from "../../features/chat/Work";
import { useUnskipped } from "../../features/chats/saved";
import { MeetingStrip } from "../../features/meeting/MeetingStrip";
import { PageCard } from "../../features/pages/PageCard";
import { RuleRows } from "../../features/rules/RuleRows";
import { RuleSheet } from "../../features/rules/RuleSheet";
import { ScreenViewer, TILE_SPACE } from "../../features/screen/ScreenViewer";
import { screens, useIsLastSeenChat, useScreenView } from "../../features/screen/screenStore";
import { ThreadCard } from "../../features/threads/ThreadCard";
import { voiceNotes } from "../../features/voiceNote/voiceNotePlayer";
import { feel } from "../../lib/haptics";
import { checkTimingVisibility, useVisibleTiming } from "../../lib/paint";
import { getClient, useBotOnScreen, useFromChitti, useKept, useLive, useNow, useStreaming } from "../../lib/store";
import { FONTS, useTheme } from "../../lib/theme";
import { EdgeFade, FADE, Glow } from "../../ui/EdgeFade";
import { Fab, IconButton, T, usePill } from "../../ui/kit";
import { Markdown } from "../../ui/Markdown";
import { Offline } from "../../ui/Offline";
import { Group } from "../../ui/rows";
import { ScrollBy, useTypingInCard } from "../../ui/TypingBar";

function Centered({ children, strong, color }: { children: ReactNode; strong?: string; color?: string }) {
  const { c } = useTheme();
  return (
    <T
      v="meta"
      color={color ?? c.ink3}
      style={{ alignSelf: "center", textAlign: "center", paddingVertical: 6, paddingHorizontal: 12 }}
    >
      {strong ? <T v="meta" color={c.ink3} style={{ fontFamily: FONTS.semibold }}>{`${strong} `}</T> : null}
      {children}
    </T>
  );
}

function RuleNote({ line }: { line: ChatItemOf<"note"> }) {
  const { c } = useTheme();
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const { rule, undo } = useFromChitti(({ state }) => ({
    rule: line.rule && state.rules[line.rule.id],
    undo: canUndo(state, line),
  }));
  return (
    <View style={{ alignSelf: "center", alignItems: "center", flexDirection: "row", maxWidth: "100%" }}>
      <Pressable
        accessibilityRole={rule ? "button" : "text"}
        disabled={!rule}
        hitSlop={8}
        style={{ flexShrink: 1 }}
        onPress={() => setOpen(true)}
      >
        <Centered>{error || line.text}</Centered>
      </Pressable>
      {undo ? (
        <Pressable
          accessibilityRole="button"
          hitSlop={12}
          style={{ paddingRight: 12 }}
          onPress={async () => {
            const receipt = await getClient().send({ type: "rule.undo", botId: line.botId, itemId: line.id });
            if (!receipt.ok) setError(receipt.error);
          }}
        >
          <T v="meta" color={c.ink} style={{ fontFamily: FONTS.semibold }}>
            Undo
          </T>
        </Pressable>
      ) : null}
      {open && rule ? <RuleSheet start={draftOf(rule)} rule={rule} onClose={() => setOpen(false)} /> : null}
    </View>
  );
}

function RuleList({ ids }: { ids: string[] }) {
  const rules = useFromChitti(({ state }) => ids.flatMap((id) => state.rules[id] ?? []));
  return rules.length ? (
    <View style={{ marginTop: 10 }}>
      <Group label="Rules">
        <RuleRows rules={rules} />
      </Group>
    </View>
  ) : (
    <Centered>These rules are gone.</Centered>
  );
}

const QuietItem = memo(function QuietItem({ item }: { item: QuietRow }) {
  const { c } = useTheme();
  switch (item.kind) {
    case "note":
      if (item.handoff) return <HandoffNote handoff={item.handoff} />;
      if (item.t3Thread) return <ThreadCard threadId={item.t3Thread} fallback={item.text} />;
      if (item.rules) return <RuleList ids={item.rules} />;
      return item.rule ? <RuleNote line={item} /> : <Centered>{item.text}</Centered>;
    case "steps":
      return null;
    case "error":
      return <Centered color={c.need}>{item.text}</Centered>;
    case "card":
      if (item.card.type === "webhook-secret")
        return <WebhookCard id={item.id} url={item.card.url} claimed={Boolean(item.answer)} />;
      return item.card.type === "dynamic" ? <ResultCard item={item} card={item.card} /> : null;
    case "call":
      return item.assistant ? <VoiceItem item={item} /> : <CallItem item={item} />;
    case "page":
      return <PageCard item={item} />;
  }
});

const JUMP_AFTER = 400;
const CHAT_WINDOW = 60;
const LANDING_MS = 3000;
const HEAD_HEIGHT = 48;
const ROW_GAP = 6;

const idsIn = (row: ChatRow) =>
  row.type === "reply" ? [] : "items" in row ? row.items.map(({ id }) => id) : "item" in row ? [row.item.id] : [];
const atOf = (row: ChatRow) => {
  if (row.type === "list") return row.list.endedAt ?? 0;
  return "items" in row ? row.items[0]!.at : "item" in row ? row.item.at : 0;
};

function Placed({ ids, onPlace, children }: { ids: string[]; onPlace: OnPlace; children: ReactNode }) {
  return (
    <View
      collapsable={false}
      onLayout={({ nativeEvent: { layout } }) => {
        for (const id of ids) onPlace(id, layout.y);
      }}
    >
      {children}
    </View>
  );
}
type OnPlace = (itemId: string, y: number) => void;

type LineProps = {
  row: ChatRow;
  botId: string;
  quotePresent: boolean;
  follows: boolean;
  flash: boolean;
  hidden: boolean;
  receipt: Receipt["label"] | null;
  didOpen: boolean;
  onPlace: OnPlace;
  onReply: (itemId: string) => void;
  onHold: (itemId: string, rect: BubbleRect) => void;
  onQuote: (itemId: string) => void;
};

function lineBody({ row, botId, didOpen, onPlace, ...message }: LineProps) {
  switch (row.type) {
    case "stamp":
      return <Centered strong={row.stamp.day}>{row.stamp.time}</Centered>;
    case "asked":
      return <AskedBubble row={row} />;
    case "thing":
      return <ThingCard row={row} />;
    case "reply":
      return <ReplyBubble row={row} />;
    case "list":
      return <ListResult list={row.list} botId={botId} />;
    case "item":
      return <QuietItem item={row.item} />;
    case "talk":
      return (
        <>
          <Message item={row.item} first={row.first} last={row.last} {...message} />
          {row.did && didOpen ? <DidPanel did={row.did} /> : null}
        </>
      );
  }
}

const ChatLine = memo(function ChatLine(props: LineProps) {
  const { row, onPlace } = props;
  if (row.type === "stamp" || row.type === "reply") return lineBody(props);
  return (
    <Placed ids={idsIn(row)} onPlace={onPlace}>
      {lineBody(props)}
    </Placed>
  );
});

const AskLine = memo(function AskLine({ ask, linked, onPlace }: { ask: OpenAsk; linked?: string; onPlace: OnPlace }) {
  return (
    <Placed ids={ask.cards.map((card) => card.id)} onPlace={onPlace}>
      <AskCard ask={ask} linked={linked} />
    </Placed>
  );
});

function StreamedReply({ live, width }: { live: Live; width: number }) {
  const { c } = useTheme();
  const visibility = useVisibleTiming(Boolean(live.timing), () => getClient().replyDrawn(live));
  return (
    <View
      collapsable={false}
      {...visibility}
      style={{
        alignSelf: "flex-start",
        maxWidth: Math.min(width * 0.78, 320),
        paddingHorizontal: 14,
        paddingVertical: 8,
        borderRadius: 18,
        backgroundColor: c.bubble,
      }}
    >
      <Markdown text={live.text} color={c.ink} botId={live.botId} chat />
    </View>
  );
}

function StreamedReplies({ botId, width }: { botId: string; width: number }) {
  const live = useLive();
  return Object.values(live)
    .filter((l) => l.botId === botId)
    .map((l) => <StreamedReply key={l.itemId} live={l} width={width} />);
}

export default function Chat() {
  const { id, item: noticeItem } = useLocalSearchParams<{ id: string; item?: string }>();
  const { c } = useTheme();
  const screen = useWindowDimensions();
  const s = useFromChitti(({ state }) => state.bots[id]);
  const asks = useFromChitti(({ state }) => openAsks(state, id));
  const newestRequest = useFromChitti(({ state }) => openRequests(state.cards, id)[0]?.id);
  const others = useFromChitti(({ state }) => botRows(state).filter((b) => b.status === "need" && b.id !== id).length);
  const streaming = useStreaming(id);
  const outgoing = useUnsent(id);
  const call = useCall();
  const inCall = onCall(call) && call.botId === id;
  const now = useNow(60_000);
  const insets = useSafeAreaInsets();
  const viewer = useScreenView();
  const lastSeen = useIsLastSeenChat(id);
  const pill = usePill();
  const scroll = useRef<ScrollView>(null);
  const stuck = useRef(true);
  const measuredHeight = useRef(0);
  const grew = useRef(false);
  const openedNotice = useRef<string | undefined>(undefined);
  const positions = useRef(new Map<string, number>());
  const viewport = useRef({ y: 0, height: 0 });
  const timesPull = useSharedValue(0);
  const [headHeight, setHeadHeight] = useState(HEAD_HEIGHT);
  const [away, setAway] = useState(false);
  const [following, setFollowing] = useState(true);
  const [composerHeight, setComposerHeight] = useState(96);
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [held, setHeld] = useState<{ id: string; rect: BubbleRect } | null>(null);
  const [didOpen, setDidOpen] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [shown, setShown] = useState(CHAT_WINDOW);
  const prepending = useRef(false);
  const keyboard = useKeyboardState();
  const typingInCard = useTypingInCard();
  const inCard = useRef(typingInCard);
  inCard.current = typingInCard;
  useEffect(() => {
    if (keyboard.isVisible && !inCard.current) scroll.current?.scrollToEnd({ animated: true });
  }, [keyboard.isVisible]);
  const scrollBy = useCallback((dy: number) => {
    stuck.current = false;
    scroll.current?.scrollTo({ y: Math.max(0, viewport.current.y + dy), animated: true });
  }, []);
  const { rows, working } = useKept(
    useMemo(() => (s ? chatRows(s, now) : { rows: [], working: { steps: [], handoffs: [] } }), [s, now]),
  );
  const botId = s?.bot.id;
  useFocusEffect(
    useCallback(() => {
      if (botId) rememberAssistantBot(botId);
      return () => voiceNotes.pause();
    }, [botId]),
  );
  const decided = useRef(false);
  const [unread, setUnread] = useState<string | null>(null);
  useEffect(() => {
    if (decided.current || !s?.items.length || s.partial) return;
    decided.current = true;
    setUnread(newSince(s.items, s.readAt ?? 0, Date.now()));
  }, [s]);
  const lastId = s?.items.at(-1)?.id;
  const lastMine = s?.items.at(-1)?.kind === "user";
  const lastOutgoing = outgoing.at(-1)?.id;
  const heard = useRef(lastId);
  useEffect(() => {
    if (lastId === heard.current) return;
    heard.current = lastId;
    if (s?.items.at(-1)?.kind === "bot") feel.toggle();
  }, [lastId, s]);
  useEffect(() => {
    if (!lastOutgoing && (!lastId || !lastMine)) return;
    stuck.current = true;
    scroll.current?.scrollToEnd({ animated: true });
  }, [lastId, lastMine, lastOutgoing]);
  const showOriginal = (itemId: string) => {
    const y = positions.current.get(itemId);
    if (y === undefined) {
      const index = rows.findIndex((row) => idsIn(row).includes(itemId));
      if (index < 0 || index >= rows.length - shown) return;
      setShown(rows.length - index + 5);
      setTimeout(() => showOriginal(itemId), 250);
      return;
    }
    stuck.current = false;
    scroll.current?.scrollTo({ y: Math.max(0, y - insets.top - 140), animated: true });
    setFlash(null);
    setTimeout(() => setFlash(itemId), 30);
  };
  const latestShowOriginal = useRef(showOriginal);
  latestShowOriginal.current = showOriginal;
  const latestLand = useRef<(itemId: string, y: number) => void>(() => {});
  const landUntil = useRef(Number.POSITIVE_INFINITY);
  const partial = s?.partial === true;
  useEffect(() => {
    if (!noticeItem) return;
    landUntil.current = partial ? Number.POSITIVE_INFINITY : Date.now() + LANDING_MS;
    const y = positions.current.get(noticeItem);
    if (y !== undefined) latestLand.current(noticeItem, y);
  }, [noticeItem, partial]);
  useUnskipped(newestRequest);
  const quote = useCallback((itemId: string) => latestShowOriginal.current(itemId), []);
  const place = useCallback((itemId: string, y: number) => {
    positions.current.set(itemId, y);
    latestLand.current(itemId, y);
  }, []);
  const hold = useCallback((itemId: string, rect: BubbleRect) => setHeld({ id: itemId, rect }), []);
  useBotOnScreen(id);
  if (!s)
    return (
      <View style={{ flex: 1, backgroundColor: c.bg, alignItems: "center", justifyContent: "center", gap: 12 }}>
        <T v="title">No bot named {id}</T>
        <Pressable onPress={() => router.replace("/")}>
          <T color={c.ink3}>Back to your bots</T>
        </Pressable>
      </View>
    );
  const name = botName(s.bot);
  const ids = new Set(s.items.map((i) => i.id));
  const heldItem = held ? s.items.find((i): i is Talk => i.id === held.id && isTalk(i)) : undefined;
  const heldRow = rows.find((row) => row.id === heldItem?.id);
  const heldDid = heldRow?.type === "talk" ? heldRow.did : null;
  const replying = s.items.find((i): i is Talk => i.id === replyTo && isTalk(i)) ?? null;
  const sent = receipt(s);
  const noticeRow = noticeItem ? rows.findIndex((row) => idsIn(row).includes(noticeItem)) : -1;
  const latestPage = rows.length - shown;
  const gapRow = rows.findIndex((row) => row.id === PAST_GAP);
  const from = gapRow < 0 ? Math.max(0, Math.min(latestPage, noticeRow < 0 ? Infinity : noticeRow - 5)) : 0;
  const unreadAt = s.items.find((item) => item.id === unread)?.at;
  const newRow = unreadAt ? rows.find((row) => atOf(row) >= unreadAt) : undefined;
  const land = (itemId: string, y: number) => {
    if (itemId !== noticeItem || Date.now() > landUntil.current) return;
    stuck.current = false;
    const top = Math.max(0, y - insets.top - 140);
    requestAnimationFrame(() => {
      scroll.current?.scrollTo({ y: top, animated: false });
      if (openedNotice.current !== noticeItem) setFlash(itemId);
      openedNotice.current = noticeItem;
    });
  };
  latestLand.current = land;
  const firstReply = s.turn || streaming ? null : firstReplyState(s);
  const headerHeight = insets.top + headHeight;

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <View
        style={{ flex: 1 }}
        importantForAccessibility={viewer?.botId === id && viewer.full ? "no-hide-descendants" : "auto"}
      >
        <ScrollView
          ref={scroll}
          onLayout={(e) => {
            viewport.current.height = e.nativeEvent.layout.height;
          }}
          onContentSizeChange={(_width, height) => {
            if (prepending.current) prepending.current = false;
            else if (stuck.current) {
              scroll.current?.scrollToEnd({ animated: false });
              requestAnimationFrame(() => {
                if (stuck.current) scroll.current?.scrollToEnd({ animated: false });
              });
            } else if (height - viewport.current.y - viewport.current.height > 80) {
              grew.current = true;
              setAway(true);
            }
          }}
          onScroll={(e) => {
            checkTimingVisibility();
            const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
            viewport.current = { y: contentOffset.y, height: layoutMeasurement.height };
            const fromBottom = contentSize.height - contentOffset.y - layoutMeasurement.height;
            if (from > 0 && !prepending.current && contentOffset.y < layoutMeasurement.height) {
              prepending.current = true;
              setShown((n) => n + CHAT_WINDOW);
            }
            const grown = contentSize.height !== measuredHeight.current;
            measuredHeight.current = contentSize.height;
            stuck.current = fromBottom < 80 || (stuck.current && grown);
            setFollowing(stuck.current);
            if (stuck.current) grew.current = false;
            setAway(!stuck.current && (fromBottom > JUMP_AFTER || grew.current));
          }}
          onScrollBeginDrag={() => {
            landUntil.current = 0;
          }}
          scrollEventThrottle={64}
          maintainVisibleContentPosition={following ? undefined : { minIndexForVisible: 0 }}
          contentContainerStyle={{
            paddingTop: headerHeight + FADE,
            paddingBottom:
              composerHeight + keyboard.height + FADE + (viewer?.botId === id && !viewer.full ? TILE_SPACE : 0),
            paddingHorizontal: 16,
            gap: ROW_GAP,
          }}
          keyboardShouldPersistTaps="handled"
        >
          <CallRoom open={inCall} gap={ROW_GAP} />
          <TimesPull value={timesPull}>
            {rows.flatMap((row, index) =>
              index < from || (gapRow >= 0 && index > gapRow && index < latestPage)
                ? []
                : [
                    row === newRow ? <Centered key="new">New</Centered> : null,
                    <ChatLine
                      key={row.id}
                      row={row}
                      botId={id}
                      quotePresent={row.type === "talk" && row.item.replyTo ? ids.has(row.item.replyTo.id) : true}
                      follows={
                        row.type === "talk" &&
                        row.item.replyTo?.id === rows[index - 1]?.id &&
                        !row.item.replyTo?.excerpt
                      }
                      flash={flash === row.id}
                      hidden={held?.id === row.id}
                      receipt={sent?.id === row.id ? sent.label : null}
                      didOpen={didOpen === row.id}
                      onPlace={place}
                      onReply={setReplyTo}
                      onHold={hold}
                      onQuote={quote}
                    />,
                  ],
            )}
            <StreamedReplies botId={id} width={screen.width} />
            {outgoing.map((row) => (ids.has(row.id) ? null : <UnsentMessage key={row.id} row={row} />))}
            <ScrollBy.Provider value={scrollBy}>
              {asks.map((ask) => (
                <AskLine key={ask.id} ask={ask} linked={noticeItem} onPlace={place} />
              ))}
            </ScrollBy.Provider>
            {firstReply ? (
              <View accessibilityLiveRegion="polite">
                <Centered>{firstReply}</Centered>
              </View>
            ) : null}
            {s.meeting ? <MeetingStrip s={s} /> : <WorkLine s={s} did={working} streaming={streaming} />}
          </TimesPull>
        </ScrollView>
        <View
          pointerEvents="box-none"
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            height: headerHeight + (inCall ? CALL_ROOM : 0),
            paddingTop: insets.top + 4,
            paddingHorizontal: 12,
            flexDirection: "row",
            alignItems: "flex-start",
          }}
        >
          <EdgeFade edge="top" />
          <View pointerEvents="box-none" style={{ flex: 1, flexDirection: "row" }}>
            <View style={[{ borderRadius: 22 }, pill]}>
              <IconButton
                size={44}
                label={others ? `Back to chats, ${others} waiting for you` : "Back to chats"}
                onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))}
              >
                <ChevronLeft size={22} color={c.ink} strokeWidth={1.75} />
                {others ? (
                  <T v="cap" style={{ fontFamily: FONTS.semibold, fontSize: 15, paddingRight: 14 }}>
                    {others}
                  </T>
                ) : null}
              </IconButton>
            </View>
          </View>
          <View
            pointerEvents="none"
            onLayout={(e) => setHeadHeight(Math.round(e.nativeEvent.layout.height) + 4)}
            style={{ alignItems: "center", maxWidth: "52%", paddingTop: 44 }}
          >
            <Glow />
            {inCall ? null : <Offline />}
          </View>
          <View pointerEvents="box-none" style={{ flex: 1, flexDirection: "row", justifyContent: "flex-end" }}>
            <View style={[{ borderRadius: 22 }, pill]}>
              <IconButton size={44} label={`See ${name}'s screen`} onPress={() => screens.watch(id)}>
                <Monitor size={20} color={c.ink} strokeWidth={1.75} />
              </IconButton>
            </View>
          </View>
        </View>
        <CallCapsule key={id} s={s} onInfo={() => router.push({ pathname: "/details/[id]", params: { id } })} />
        {away && !typingInCard ? (
          <View
            style={{
              position: "absolute",
              alignSelf: "center",
              bottom: composerHeight + keyboard.height - 8,
            }}
          >
            <Fab
              label="Jump to latest"
              onPress={() => {
                stuck.current = true;
                scroll.current?.scrollToEnd({ animated: true });
              }}
            >
              <ArrowDown size={20} color={c.ink} strokeWidth={1.75} />
            </Fab>
          </View>
        ) : null}
        <Composer
          bot={s.bot}
          onHeight={setComposerHeight}
          replying={replying}
          onCancelReply={() => setReplyTo(null)}
          onCall={inCall ? null : () => void calls.start(s.bot)}
          hidden={typingInCard}
        />
        {held && heldItem ? (
          <Tapback
            item={heldItem}
            rect={held.rect}
            onReply={() => setReplyTo(heldItem.id)}
            onDid={heldDid ? () => setDidOpen(didOpen === heldItem.id ? null : heldItem.id) : null}
            onClose={() => setHeld(null)}
          />
        ) : null}
      </View>
      {viewer?.botId === id && lastSeen ? (
        <ScreenViewer s={s} view={viewer} composerTop={screen.height - composerHeight - keyboard.height} />
      ) : null}
    </View>
  );
}

import { avatarFace } from "@chitti/core/avatar.logic";
import { firstReplyState } from "@chitti/core/botSetup.logic";
import { botName } from "@chitti/core/bots.logic";
import { firstUnread, handoffLine, isTalk, openRequests, receipt, stepsLine, type Talk } from "@chitti/core/chat.logic";
import { type ChatRow, chatRows, openAsks, type Quiet as QuietRow } from "@chitti/core/chatRows.logic";
import type { ChatItemOf, Live, NoteHandoff } from "@chitti/core/protocol";
import { canUndo } from "@chitti/core/rules.logic";
import { PAST_GAP } from "@chitti/core/sync.logic";
import { BlurTargetView } from "expo-blur";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { ArrowDown, ChevronLeft, ChevronRight, Monitor } from "lucide-react-native";
import { memo, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import { useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, RadialGradient, Rect, Stop } from "react-native-svg";
import { GlassBackdrop } from "../../../modules/chitti-glass";
import { rememberAssistantBot } from "../../features/assist/lastBot";
import { CallButton } from "../../features/call/CallButton";
import { CallItem } from "../../features/call/CallItem";
import { onCall, useCall } from "../../features/call/callStore";
import { VoiceItem } from "../../features/call/VoiceItem";
import { ListCard, OpenCard, SettledCard, WebhookCard } from "../../features/chat/Card";
import { Composer } from "../../features/chat/Composer";
import { Quiet } from "../../features/chat/cardParts";
import { ResultCard } from "../../features/chat/DynamicCard";
import { type BubbleRect, Message } from "../../features/chat/Message";
import { useUnsent } from "../../features/chat/outbox";
import { Tapback } from "../../features/chat/Tapback";
import { TimesPull } from "../../features/chat/timesPull";
import { UnsentMessage } from "../../features/chat/UnsentMessage";
import { SmallButton, Turn, Worked, WorkLine } from "../../features/chat/Work";
import { useUnskipped } from "../../features/chats/saved";
import { MeetingStrip } from "../../features/meeting/MeetingStrip";
import { ScreenViewer } from "../../features/screen/ScreenViewer";
import { screens, useScreenView } from "../../features/screen/screenStore";
import { ThreadCard } from "../../features/threads/ThreadCard";
import { useOrderedBots } from "../../lib/bots";
import { feel } from "../../lib/haptics";
import { checkTimingVisibility, useVisibleTiming } from "../../lib/paint";
import { getClient, setChatOnScreen, useChitti, useLive, useNow, useStreaming } from "../../lib/store";
import { FONTS, useBubbles, useTheme } from "../../lib/theme";
import { Avatar } from "../../ui/Avatar";
import { argb, OVERLAY } from "../../ui/bubble.logic";
import { BlurTarget } from "../../ui/Glass";
import { Fab, IconButton, T, useFloat } from "../../ui/kit";
import { Markdown } from "../../ui/Markdown";
import { Offline } from "../../ui/Offline";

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

function HandoffNote({ handoff }: { handoff: NoteHandoff }) {
  const { c } = useTheme();
  const { state } = useChitti();
  const [open, setOpen] = useState(false);
  const other = state.bots[handoff.with]?.bot;
  const name = other ? botName(other) : handoff.name;
  const record = state.handoffs[handoff.id];
  const { lead, tail, wait } = handoffLine(handoff, name);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={[lead, name, tail].filter(Boolean).join(" ")}
        hitSlop={8}
        onPress={() => {
          feel.toggle();
          setOpen(!open);
        }}
        style={{ alignSelf: "center", flexDirection: "row", alignItems: "center", gap: 4, minHeight: 30 }}
      >
        <T v="meta" color={c.ink3} style={{ flexShrink: 1 }}>
          {lead ? `${lead} ` : ""}
          <T v="meta" color={c.ink2} style={{ fontFamily: FONTS.semibold }}>
            {name}
          </T>
          {tail ? ` ${tail}` : ""}
        </T>
        <Turn open={open} />
      </Pressable>
      {open && record ? (
        <View
          style={{ gap: 10, paddingHorizontal: 16, paddingVertical: 14, borderRadius: 20, backgroundColor: c.card }}
        >
          <Markdown text={record.task} color={c.ink} botId={record.from} />
          <View style={{ height: 1, backgroundColor: c.line }} />
          {record.answer ? (
            <Markdown text={record.answer} color={c.ink} botId={record.to} />
          ) : (
            <Quiet small>{wait}</Quiet>
          )}
          {other ? (
            <SmallButton raised label={`Open ${name}`} onPress={() => router.navigate(`/b/${handoff.with}`)} />
          ) : null}
        </View>
      ) : null}
    </>
  );
}

function RuleNote({ line }: { line: ChatItemOf<"note"> }) {
  const { state } = useChitti();
  const { c } = useTheme();
  const [error, setError] = useState("");
  if (!canUndo(state, line)) return <Centered>{line.text}</Centered>;
  return (
    <View style={{ alignSelf: "center", alignItems: "center", flexDirection: "row", maxWidth: "100%" }}>
      <View style={{ flexShrink: 1 }}>
        <Centered>{error || line.text}</Centered>
      </View>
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
    </View>
  );
}

const QuietItem = memo(function QuietItem({ item }: { item: QuietRow }) {
  const { c } = useTheme();
  switch (item.kind) {
    case "note":
      if (item.handoff) return <HandoffNote handoff={item.handoff} />;
      if (item.t3Thread) return <ThreadCard threadId={item.t3Thread} fallback={item.text} />;
      return item.rule ? <RuleNote line={item} /> : <Centered>{item.text}</Centered>;
    case "steps":
      return <Centered>{stepsLine(item.steps.filter((step) => step.kind === "you"))}</Centered>;
    case "error":
      return <Centered color={c.need}>{item.text}</Centered>;
    case "card":
      if (item.card.type === "webhook-secret")
        return <WebhookCard id={item.id} url={item.card.url} claimed={Boolean(item.answer)} />;
      return item.card.type === "dynamic" ? <ResultCard item={item} card={item.card} /> : null;
    case "call":
      return item.assistant ? <VoiceItem item={item} /> : <CallItem item={item} />;
  }
});

const JUMP_AFTER = 400;
const CHAT_WINDOW = 60;
const FADE = 28;
const LANDING_MS = 3000;
const HEAD_HEIGHT = 74;

const idsIn = (row: ChatRow) =>
  row.type === "settled" ? row.items.map(({ id }) => id) : "item" in row ? [row.item.id] : [];
const atOf = (row: ChatRow) => (row.type === "settled" ? row.items[0]!.at : "item" in row ? row.item.at : 0);

function BotGround({ color, background }: { color: string; background: string }) {
  return (
    <Svg pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Defs>
        <RadialGradient id="ground-top" cx="50%" cy="-6%" rx="120%" ry="46%">
          <Stop offset="0" stopColor={color} stopOpacity={0.3} />
          <Stop offset="1" stopColor={background} stopOpacity={0} />
        </RadialGradient>
        <RadialGradient id="ground-bottom" cx="50%" cy="106%" rx="120%" ry="38%">
          <Stop offset="0" stopColor={color} stopOpacity={0.22} />
          <Stop offset="1" stopColor={background} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Rect width="100%" height="100%" fill="url(#ground-top)" />
      <Rect width="100%" height="100%" fill="url(#ground-bottom)" />
    </Svg>
  );
}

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
  const { state } = useChitti();
  const streaming = useStreaming(id);
  const outgoing = useUnsent(id);
  const call = useCall();
  const inCall = onCall(call) && call.botId === id;
  const now = useNow(60_000);
  const insets = useSafeAreaInsets();
  const viewer = useScreenView();
  const seeThrough = useBubbles();
  const float = useFloat();
  const scroll = useRef<ScrollView>(null);
  const blurTarget = useRef<View>(null);
  const stuck = useRef(true);
  const measuredHeight = useRef(0);
  const grew = useRef(false);
  const openedNotice = useRef<string | undefined>(undefined);
  const positions = useRef(new Map<string, number>());
  const viewport = useRef({ y: 0, height: 0 });
  const timesPull = useSharedValue(0);
  const others = useOrderedBots(state).filter((b) => b.status === "need" && b.id !== id).length;
  const [headHeight, setHeadHeight] = useState(HEAD_HEIGHT);
  const [away, setAway] = useState(false);
  const [following, setFollowing] = useState(true);
  const [composerHeight, setComposerHeight] = useState(96);
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [held, setHeld] = useState<{ id: string; rect: BubbleRect } | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [shown, setShown] = useState(CHAT_WINDOW);
  const prepending = useRef(false);
  const keyboard = useKeyboardState();
  useEffect(() => {
    if (keyboard.isVisible) scroll.current?.scrollToEnd({ animated: true });
  }, [keyboard.isVisible]);
  const s = state.bots[id];
  const { rows, working } = useMemo(() => (s ? chatRows(s, now) : { rows: [], working: [] }), [s, now]);
  const botId = s?.bot.id;
  useFocusEffect(
    useCallback(() => {
      if (botId) rememberAssistantBot(botId);
    }, [botId]),
  );
  const decided = useRef(false);
  const [unread, setUnread] = useState<string | null>(null);
  useEffect(() => {
    if (decided.current || !s?.items.length || s.partial) return;
    decided.current = true;
    setUnread(firstUnread(s.items, s.readAt ?? 0));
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
  useUnskipped(openRequests(state.cards, id)[0]?.id);
  const quote = useCallback((itemId: string) => latestShowOriginal.current(itemId), []);
  const hold = useCallback((itemId: string, rect: BubbleRect) => setHeld({ id: itemId, rect }), []);
  useFocusEffect(
    useCallback(() => {
      setChatOnScreen(id);
      return () => setChatOnScreen(null);
    }, [id]),
  );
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
  const replying = s.items.find((i): i is Talk => i.id === replyTo && isTalk(i)) ?? null;
  const sent = receipt(s);
  const asks = openAsks(state, id);
  const noticeRow = noticeItem ? rows.findIndex((row) => idsIn(row).includes(noticeItem)) : -1;
  const latestPage = rows.length - shown;
  const gapRow = rows.findIndex((row) => row.id === PAST_GAP);
  const from = gapRow < 0 ? Math.max(0, Math.min(latestPage, noticeRow < 0 ? Infinity : noticeRow - 5)) : 0;
  const newest = rows.findLast((row) => row.type === "settled");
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
  const place = (key: string, itemIds: string[], child: ReactNode) => (
    <View
      key={key}
      onLayout={({ nativeEvent: { layout } }) => {
        for (const itemId of itemIds) {
          positions.current.set(itemId, layout.y);
          land(itemId, layout.y);
        }
      }}
    >
      {child}
    </View>
  );
  const show = (row: ChatRow, index: number) => {
    switch (row.type) {
      case "stamp":
        return (
          <Centered key={row.id} strong={row.stamp.day}>
            {row.stamp.time}
          </Centered>
        );
      case "worked":
        return <Worked key={row.id} steps={row.steps} ms={row.ms} />;
      case "settled":
        return place(row.id, idsIn(row), <SettledCard items={row.items} newest={row === newest} />);
      case "item":
        return place(row.id, idsIn(row), <QuietItem item={row.item} />);
      case "talk":
        return place(
          row.id,
          idsIn(row),
          <Message
            item={row.item}
            quotePresent={row.item.replyTo ? ids.has(row.item.replyTo.id) : true}
            follows={row.item.replyTo?.id === rows[index - 1]?.id && !row.item.replyTo?.excerpt}
            flash={flash === row.id}
            hidden={held?.id === row.id}
            first={row.first}
            receipt={sent?.id === row.id ? sent.label : null}
            onReply={setReplyTo}
            onHold={hold}
            onQuote={quote}
          />,
        );
    }
  };
  const firstReply = s.turn || streaming ? null : firstReplyState(s);
  const headerSolid = insets.top + headHeight;
  const headerHeight = headerSolid + FADE;
  const footerSolid = composerHeight + keyboard.height;
  const edgeOptics = {
    radius: 0,
    bezel: 1,
    thickness: 0,
    ior: 1,
    curve: 3,
    gain: 0,
    zoom: 0,
    split: 0,
    saturate: OVERLAY.saturate,
  };

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <BlurTarget value={blurTarget}>
        <View
          style={{ flex: 1 }}
          importantForAccessibility={viewer?.botId === id && viewer.full ? "no-hide-descendants" : "auto"}
        >
          <BlurTargetView ref={blurTarget} style={{ flex: 1, backgroundColor: c.bg }}>
            {seeThrough ? <BotGround color={c[s.bot.color]} background={c.bg} /> : null}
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
                paddingTop: insets.top + headHeight + 18,
                paddingBottom: composerHeight + keyboard.height + FADE,
                paddingHorizontal: 16,
                gap: 6,
              }}
              keyboardShouldPersistTaps="handled"
            >
              <BlurTarget value={null}>
                <TimesPull value={timesPull}>
                  {rows.flatMap((row, index) =>
                    index < from || (gapRow >= 0 && index > gapRow && index < latestPage)
                      ? []
                      : [row === newRow ? <Centered key="new">New</Centered> : null, show(row, index)],
                  )}
                  <StreamedReplies botId={id} width={screen.width} />
                  {outgoing.map((row) => (ids.has(row.id) ? null : <UnsentMessage key={row.id} row={row} />))}
                  {asks.map(({ id: askId, key, cards }) =>
                    place(
                      askId,
                      cards.map((card) => card.id),
                      key ? <ListCard ask={{ id: askId, key, cards }} /> : <OpenCard card={cards[0]!} />,
                    ),
                  )}
                  {firstReply ? (
                    <View accessibilityLiveRegion="polite">
                      <Centered>{firstReply}</Centered>
                    </View>
                  ) : null}
                  {s.meeting ? <MeetingStrip s={s} /> : <WorkLine s={s} steps={working} streaming={streaming} />}
                </TimesPull>
              </BlurTarget>
            </ScrollView>
          </BlurTargetView>
          <View
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              right: 0,
              height: headerHeight,
              paddingTop: insets.top + 4,
              paddingHorizontal: 12,
              flexDirection: "row",
              alignItems: "flex-start",
            }}
          >
            <GlassBackdrop
              target={blurTarget}
              {...edgeOptics}
              blur={OVERLAY.blur}
              tint={argb(c.bg, seeThrough ? OVERLAY.tint : 1)}
              edge="top"
              edgeSolid={headerSolid / headerHeight}
              style={{ position: "absolute", top: 0, left: 0, right: 0, height: headerHeight }}
            />
            <View style={{ flex: 1, flexDirection: "row" }}>
              <View style={[{ borderRadius: 22, backgroundColor: c.field }, float]}>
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
            <Pressable
              onPress={() => router.push({ pathname: "/details/[id]", params: { id } })}
              onLayout={(e) => setHeadHeight(Math.round(e.nativeEvent.layout.height) + 4)}
              accessibilityRole="button"
              accessibilityLabel={`${name}: details`}
              style={({ pressed }) => ({ alignItems: "center", maxWidth: "52%", opacity: pressed ? 0.6 : 1 })}
            >
              <Avatar bot={s.bot} face={avatarFace(s)} size={44} />
              <View
                style={[
                  {
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 1,
                    marginTop: -4,
                    paddingVertical: 3,
                    paddingLeft: 12,
                    paddingRight: 8,
                    borderRadius: 14,
                    backgroundColor: c.field,
                  },
                  float,
                ]}
              >
                <T
                  v="cap"
                  lines={1}
                  style={{ fontFamily: FONTS.semibold, fontSize: 14, lineHeight: 20, flexShrink: 1 }}
                >
                  {name}
                </T>
                <ChevronRight size={14} color={c.ink3} strokeWidth={1.75} />
              </View>
              {inCall ? null : <Offline />}
            </Pressable>
            <View style={{ flex: 1, flexDirection: "row", justifyContent: "flex-end" }}>
              <View style={[{ flexDirection: "row", borderRadius: 22, backgroundColor: c.field }, float]}>
                <CallButton s={s} />
                <IconButton size={44} label={`See ${name}'s screen`} onPress={() => screens.watch(id)}>
                  <Monitor size={20} color={c.ink} strokeWidth={1.75} />
                </IconButton>
              </View>
            </View>
          </View>
          <GlassBackdrop
            target={blurTarget}
            {...edgeOptics}
            blur={OVERLAY.blur}
            tint={argb(c.bg, seeThrough ? OVERLAY.tint : 1)}
            edge="bottom"
            edgeSolid={footerSolid / (footerSolid + FADE)}
            style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: footerSolid + FADE }}
          />
          {away ? (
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
            botId={id}
            name={name}
            onHeight={setComposerHeight}
            replying={replying}
            onCancelReply={() => setReplyTo(null)}
          />
          {held && heldItem ? (
            <Tapback
              item={heldItem}
              rect={held.rect}
              onReply={() => setReplyTo(heldItem.id)}
              onClose={() => setHeld(null)}
            />
          ) : null}
        </View>
      </BlurTarget>
      {viewer?.botId === id ? (
        <ScreenViewer s={s} view={viewer} composerTop={screen.height - composerHeight - keyboard.height} />
      ) : null}
    </View>
  );
}

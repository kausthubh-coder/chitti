import { type ChatApprovalGroup, chatApprovalGroups } from "@chitti/core/approvalGroupView.logic";
import { avatarFace } from "@chitti/core/avatar.logic";
import { firstReplyState } from "@chitti/core/botSetup.logic";
import { botName } from "@chitti/core/bots.logic";
import { callOver } from "@chitti/core/call.logic";
import {
  activity,
  firstUnread,
  handoffLine,
  isTalk,
  openRequests,
  placeItems,
  receipt,
  stepsLine,
  type Talk,
  watchTileShows,
} from "@chitti/core/chat.logic";
import type { ChatItem, Live, NoteHandoff } from "@chitti/core/protocol";
import { PAST_GAP } from "@chitti/core/sync.logic";
import { screenHolder } from "@chitti/core/today.logic";
import { BlurTargetView } from "expo-blur";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { ArrowDown, ArrowUp, ChevronDown, ChevronLeft, ChevronRight, Code2, Monitor, Phone } from "lucide-react-native";
import { memo, type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, RadialGradient, Rect, Stop } from "react-native-svg";
import { GlassBackdrop } from "../../../modules/chitti-glass";
import { rememberAssistantBot } from "../../features/assist/lastBot";
import {
  CallFull,
  CallItem,
  CallSaying,
  CallStrip,
  STRIP_HEIGHT,
  STRIP_TOP,
  useCallHere,
} from "../../features/call/CallViews";
import { calls, onCall, useCall } from "../../features/call/callStore";
import { VoiceItem } from "../../features/call/VoiceItem";
import { ApprovalGroupCard, useGroupOutcome } from "../../features/chat/ApprovalGroup";
import { Card } from "../../features/chat/Cards";
import { Composer } from "../../features/chat/Composer";
import { type BubbleRect, Message } from "../../features/chat/Message";
import { useUnsent } from "../../features/chat/outbox";
import { Tapback } from "../../features/chat/Tapback";
import { TimesPull } from "../../features/chat/timesPull";
import { UnsentMessage } from "../../features/chat/UnsentMessage";
import { readAt, recordRead } from "../../features/chats/read";
import { MEET_STRIP_HEIGHT, MeetingStrip } from "../../features/meeting/MeetingStrip";
import { ScreenViewer } from "../../features/screen/ScreenViewer";
import { screens, useScreenView } from "../../features/screen/screenStore";
import { AskedBy, ThreadCard } from "../../features/threads/ThreadCard";
import { useOrderedBots } from "../../lib/bots";
import { feel } from "../../lib/haptics";
import { checkTimingVisibility, useVisibleTiming } from "../../lib/paint";
import { getClient, setChatOnScreen, useChitti, useNow } from "../../lib/store";
import { FONTS, MSG_FONTS, useBubbles, useTheme } from "../../lib/theme";
import { Avatar } from "../../ui/Avatar";
import { argb, OVERLAY } from "../../ui/bubble.logic";
import { BlurTarget } from "../../ui/Glass";
import { Fab, IconButton, T } from "../../ui/kit";
import { Markdown } from "../../ui/Markdown";
import { Offline } from "../../ui/Offline";

function Dot({ delay }: { delay: number }) {
  const { c } = useTheme();
  const o = useSharedValue(0.35);
  useEffect(() => {
    o.value = withDelay(
      delay,
      withRepeat(withSequence(withTiming(1, { duration: 420 }), withTiming(0.35, { duration: 420 })), -1),
    );
  }, [delay, o]);
  const style = useAnimatedStyle(() => ({ opacity: o.value }));
  return <Animated.View style={[{ width: 8, height: 8, borderRadius: 4, backgroundColor: c.ink3 }, style]} />;
}

function Typing({ name }: { name: string }) {
  const { c } = useTheme();
  return (
    <View
      accessibilityLabel={`${name} is typing`}
      style={{ alignSelf: "flex-start", marginLeft: 4, marginTop: 2, marginBottom: 10 }}
    >
      <View
        style={{
          position: "absolute",
          left: -2,
          bottom: -2,
          width: 13,
          height: 13,
          borderRadius: 7,
          backgroundColor: c.bubble,
        }}
      />
      <View
        style={{
          position: "absolute",
          left: -8,
          bottom: -9,
          width: 7,
          height: 7,
          borderRadius: 4,
          backgroundColor: c.bubble,
        }}
      />
      <View
        style={{
          flexDirection: "row",
          gap: 5,
          paddingHorizontal: 13,
          paddingVertical: 14,
          borderRadius: 18,
          backgroundColor: c.bubble,
        }}
      >
        <Dot delay={0} />
        <Dot delay={200} />
        <Dot delay={400} />
      </View>
    </View>
  );
}

function Pulse({ on, children }: { on: boolean; children: ReactNode }) {
  const o = useSharedValue(1);
  useEffect(() => {
    o.value = on
      ? withRepeat(withSequence(withTiming(0.45, { duration: 700 }), withTiming(1, { duration: 700 })), -1)
      : 1;
  }, [on, o]);
  const style = useAnimatedStyle(() => ({ opacity: o.value }));
  return <Animated.View style={style}>{children}</Animated.View>;
}

function HandoffNote({ handoff }: { handoff: NoteHandoff }) {
  const { c } = useTheme();
  const { state } = useChitti();
  const [open, setOpen] = useState(false);
  const other = state.bots[handoff.with]?.bot;
  const name = other ? botName(other) : handoff.name;
  const record = state.handoffs[handoff.id];
  const line = handoffLine(handoff, name);
  const asker = handoff.role === "asked" ? null : name;
  return (
    <View style={{ alignSelf: "center", alignItems: "center", maxWidth: "100%", paddingHorizontal: 16 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={[line.lead, name, line.tail].filter(Boolean).join(" ")}
        onPress={() => {
          feel.toggle();
          setOpen(!open);
        }}
        style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44, paddingHorizontal: 8 }}
      >
        {line.lead ? (
          <Pulse on={line.live}>
            <T v="meta" color={c.ink3}>
              {line.lead}
            </T>
          </Pulse>
        ) : null}
        {other ? (
          <Avatar bot={other} face={line.live ? "working" : "resting"} size={18} dot={false} />
        ) : record?.thread ? (
          <Code2 size={16} color={c.ink2} />
        ) : null}
        <T v="meta" color={c.ink2} style={{ fontWeight: "600" }}>
          {name}
        </T>
        {line.tail ? (
          <T v="meta" color={c.ink3}>
            {line.tail}
          </T>
        ) : null}
        <ChevronDown size={14} color={c.ink3} style={{ transform: [{ rotate: open ? "180deg" : "0deg" }] }} />
      </Pressable>
      {open && record ? (
        <View
          style={{
            alignSelf: "stretch",
            marginBottom: 6,
            paddingHorizontal: 14,
            paddingVertical: 12,
            borderRadius: 16,
            backgroundColor: c.bubble,
            gap: 8,
          }}
        >
          <View>
            <T v="meta" color={c.ink3}>
              {asker ? `${asker} asked` : "Asked"}
            </T>
            <T v="meta">{record.task}</T>
          </View>
          {record.answer ? (
            <View>
              <T v="meta" color={c.ink3}>
                {asker ? "Answer" : `${name} answered`}
              </T>
              <T v="meta">{record.answer}</T>
            </View>
          ) : (
            <T v="meta" color={c.ink3}>
              {line.wait}
            </T>
          )}
          {other ? (
            <Pressable
              accessibilityRole="link"
              onPress={() => router.navigate(`/b/${handoff.with}`)}
              style={{ flexDirection: "row", alignItems: "center", gap: 2, minHeight: 44 }}
            >
              <T v="meta" style={{ fontWeight: "600" }}>
                Open {name}
              </T>
              <ChevronRight size={14} color={c.ink} />
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function ThreadAskFor({ botId, title }: { botId: string; title: string }) {
  const { state } = useChitti();
  const bot = state.bots[botId]?.bot;
  return <AskedBy title={title} botName={bot ? botName(bot) : botId} />;
}

const Item = memo(function Item({ item, working }: { item: Exclude<ChatItem, Talk>; working: boolean }) {
  const { c } = useTheme();
  const bubble = { maxWidth: "88%" as const, paddingHorizontal: 13, paddingVertical: 7, borderRadius: 18 };
  switch (item.kind) {
    case "note":
      if (item.handoff) return <HandoffNote handoff={item.handoff} />;
      if (item.t3Thread) return <ThreadCard threadId={item.t3Thread} fallback={item.text} />;
      return (
        <View
          style={{
            alignSelf: "center",
            maxWidth: "100%",
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            paddingVertical: 6,
            paddingHorizontal: 16,
          }}
        >
          <T v="meta" color={c.ink3} style={{ flexShrink: 1, textAlign: "center" }}>
            {item.text}
          </T>
        </View>
      );
    case "steps": {
      const yours = item.steps.filter((step) => step.kind === "you");
      return yours.length ? (
        <T
          v="meta"
          color={c.ink3}
          style={{ alignSelf: "center", textAlign: "center", paddingVertical: 6, paddingHorizontal: 12 }}
        >
          {stepsLine(yours)}
        </T>
      ) : null;
    }
    case "error":
      return (
        <View style={[bubble, { alignSelf: "flex-start", backgroundColor: `${c.need}1a` }]}>
          <T color={c.need} style={{ fontSize: 15 }}>
            {item.text}
          </T>
        </View>
      );
    case "card":
      return item.fromThread && !item.answer ? (
        <View style={{ gap: 4 }}>
          <ThreadAskFor botId={item.botId} title={item.fromThread.title} />
          <Card item={item} working={working} />
        </View>
      ) : (
        <Card item={item} working={working} />
      );
    case "call":
      return item.assistant ? <VoiceItem item={item} /> : <CallItem item={item} />;
  }
});

const JUMP_AFTER = 400;
const CHAT_WINDOW = 60;
const FADE = 28;
const WAITING_ROW = 44;
const LANDING_MS = 3000;
const SCROLL_REST_MS = 150;
const HEAD_HEIGHT = 86;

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
        maxWidth: Math.min(width * 0.72, 280),
        paddingHorizontal: 12,
        paddingVertical: 7,
        borderRadius: 18,
        backgroundColor: c.bubble,
      }}
    >
      <Markdown text={live.text} color={c.ink} botId={live.botId} chat />
    </View>
  );
}

export default function Chat() {
  const { id, item: noticeItem } = useLocalSearchParams<{ id: string; item?: string }>();
  const { c } = useTheme();
  const screen = useWindowDimensions();
  const { state, live } = useChitti();
  const groupOutcome = useGroupOutcome(id);
  const outgoing = useUnsent(id);
  const [groupView, setGroupView] = useState(() => ({
    cards: state.cards,
    botId: id,
    groups: chatApprovalGroups(state, id, []),
  }));
  if (groupView.cards !== state.cards || groupView.botId !== id)
    setGroupView({ cards: state.cards, botId: id, groups: chatApprovalGroups(state, id, groupView.groups) });
  const now = useNow(60_000);
  const insets = useSafeAreaInsets();
  const call = useCall();
  const here = useCallHere(id);
  const viewer = useScreenView();
  const inCall = here === "full" || here === "chat";
  const barSpace = here === "elsewhere" ? 52 : 0;
  const seeThrough = useBubbles();
  const scroll = useRef<ScrollView>(null);
  const blurTarget = useRef<View>(null);
  const stuck = useRef(true);
  const measuredHeight = useRef(0);
  const grew = useRef(false);
  const openedNotice = useRef<string | undefined>(undefined);
  const content = useRef<View>(null) as RefObject<View>;
  const rest = useRef<ReturnType<typeof setTimeout>>(undefined);
  const positions = useRef(new Map<string, number>());
  const cardSpots = useRef(new Map<string, { y: number; height: number }>());
  const viewport = useRef({ y: 0, height: 0 });
  const timesPull = useSharedValue(0);
  const others = useOrderedBots(state).filter((b) => b.status === "need" && b.id !== id).length;
  const [headHeight, setHeadHeight] = useState(HEAD_HEIGHT);
  const [offscreen, setOffscreen] = useState<{ ids: string[]; above: boolean }>({ ids: [], above: true });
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
  const botId = s?.bot.id;
  useFocusEffect(
    useCallback(() => {
      if (botId) rememberAssistantBot(botId);
    }, [botId]),
  );
  const decided = useRef(false);
  const [unread, setUnread] = useState<string | null>(null);
  const latest = s?.items.at(-1)?.at ?? 0;
  useEffect(() => {
    if (!s?.items.length || s.partial) return;
    if (!decided.current) {
      decided.current = true;
      setUnread(firstUnread(s.items, readAt(s.bot)));
    }
    if (stuck.current) recordRead(s.bot, latest);
  }, [s, latest]);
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
    const y = positions.current.get(itemId) ?? cardSpots.current.get(itemId)?.y;
    if (y === undefined) {
      const index = s?.items.findIndex((i) => i.id === itemId) ?? -1;
      if (index < 0 || !s || index >= s.items.length - shown) return;
      setShown(s.items.length - index + 5);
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
  const latestFindWaiting = useRef<() => void>(() => {});
  useEffect(() => () => clearTimeout(rest.current), []);
  const latestLand = useRef<(itemId: string, y: number) => void>(() => {});
  const landUntil = useRef(Number.POSITIVE_INFINITY);
  const partial = s?.partial === true;
  useEffect(() => {
    if (!noticeItem) return;
    landUntil.current = partial ? Number.POSITIVE_INFINITY : Date.now() + LANDING_MS;
    const y = cardSpots.current.get(noticeItem)?.y ?? positions.current.get(noticeItem);
    if (y !== undefined) latestLand.current(noticeItem, y);
  }, [noticeItem, partial]);
  const requestKey = s ? openRequests(state.cards, id).length : 0;
  useEffect(() => {
    void requestKey;
    const frame = requestAnimationFrame(() => latestFindWaiting.current());
    return () => cancelAnimationFrame(frame);
  }, [requestKey]);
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
  const face = avatarFace(s);
  const requests = openRequests(state.cards, id).map((card) => card.id);
  const findWaiting = () => {
    const { y, height } = viewport.current;
    if (!height) return;
    const away = requests.flatMap((cardId) => {
      const spot = cardSpots.current.get(cardId);
      if (!spot) return s.items.some((i) => i.id === cardId) ? [{ cardId, above: true }] : [];
      const above = spot.y + spot.height <= y + headerSolid + 16;
      return above || spot.y >= y + height - footerSolid - 40 ? [{ cardId, above }] : [];
    });
    const next = { ids: away.map(({ cardId }) => cardId), above: away[0]?.above ?? true };
    setOffscreen((current) => (JSON.stringify(current) === JSON.stringify(next) ? current : next));
  };
  latestFindWaiting.current = findWaiting;
  const findWaitingAtRest = () => {
    clearTimeout(rest.current);
    rest.current = setTimeout(() => {
      content.current?.measureInWindow((_x, top) => {
        viewport.current.y = -top;
        latestFindWaiting.current();
      });
    }, SCROLL_REST_MS);
  };
  const ids = new Set(s.items.map((i) => i.id));
  const heldItem = held ? s.items.find((i): i is Talk => i.id === held.id && isTalk(i)) : undefined;
  const replying = s.items.find((i): i is Talk => i.id === replyTo && isTalk(i)) ?? null;
  const out: ReactNode[] = [];
  const placed = placeItems(s.items, now);
  const sent = receipt(s);
  const noticeIndex = noticeItem ? s.items.findIndex(({ id }) => id === noticeItem) : -1;
  const latestPage = s.items.length - shown;
  const gapIndex = s.items.findIndex(({ id }) => id === PAST_GAP);
  const from = gapIndex < 0 ? Math.max(0, Math.min(latestPage, noticeIndex < 0 ? Infinity : noticeIndex - 5)) : 0;
  const land = (itemId: string, y: number) => {
    if (itemId !== noticeItem || Date.now() > landUntil.current) return;
    stuck.current = false;
    const top = Math.max(0, y - insets.top - 140);
    requestAnimationFrame(() => {
      scroll.current?.scrollTo({ y: top, animated: false });
      if (openedNotice.current !== noticeItem) setFlash(itemId);
      openedNotice.current = noticeItem;
    });
    findWaitingAtRest();
  };
  latestLand.current = land;
  const grouped = new Map<string, { group: ChatApprovalGroup; anchor: boolean }>();
  for (const group of groupView.groups)
    for (const card of group.cards) grouped.set(card.id, { group, anchor: card === group.cards.at(-1) });
  for (const [index, item] of s.items.entries()) {
    if (index < from || (gapIndex >= 0 && index > gapIndex && index < latestPage)) continue;
    if ((isTalk(item) && item.spoken) || (item.kind === "call" && !item.assistant && !callOver(item))) continue;
    const place = placed[index]!;
    if (place.stamp)
      out.push(
        <T
          key={`d-${item.id}`}
          v="msgMeta"
          color={c.ink3}
          style={{ alignSelf: "center", paddingTop: 10, paddingBottom: 4 }}
        >
          <T v="msgMeta" color={c.ink3} style={{ fontFamily: MSG_FONTS.semibold }}>
            {place.stamp.day}
          </T>{" "}
          {place.stamp.time}
        </T>,
      );
    if (item.id === unread)
      out.push(
        <View key="new" style={{ flexDirection: "row", alignItems: "center", gap: 10, marginTop: 8, marginBottom: 4 }}>
          <View style={{ flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: c.line2 }} />
          <T v="cap" color={c.ink3}>
            New
          </T>
          <View style={{ flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: c.line2 }} />
        </View>,
      );
    const inGroup = grouped.get(item.id);
    if (inGroup) {
      if (inGroup.anchor)
        out.push(
          <View
            key={`group:${inGroup.group.key}:${inGroup.group.part}`}
            onLayout={({ nativeEvent: { layout } }) => {
              const spot = { y: layout.y, height: layout.height / 2 };
              for (const card of inGroup.group.cards) cardSpots.current.set(card.id, spot);
            }}
          >
            <ApprovalGroupCard
              group={inGroup.group}
              botName={botName(s.bot)}
              onReview={() =>
                setGroupView((current) => ({
                  ...current,
                  groups: current.groups.map((group) =>
                    group === inGroup.group ? { ...group, shown: group.cards.map(({ id }) => id) } : group,
                  ),
                }))
              }
            />
          </View>,
        );
      continue;
    }
    out.push(
      isTalk(item) ? (
        <View
          key={item.id}
          onLayout={(e) => {
            const { y } = e.nativeEvent.layout;
            positions.current.set(item.id, y);
            land(item.id, y);
          }}
        >
          <Message
            item={item}
            quotePresent={item.replyTo ? ids.has(item.replyTo.id) : true}
            flash={flash === item.id}
            hidden={held?.id === item.id}
            first={place.first}
            last={place.last}
            receipt={sent?.id === item.id ? sent.label : null}
            onReply={setReplyTo}
            onHold={hold}
            onQuote={quote}
          />
        </View>
      ) : item.kind === "card" || item.kind === "call" ? (
        <View
          key={item.id}
          onLayout={({ nativeEvent: { layout } }) => {
            cardSpots.current.set(item.id, layout);
            land(item.id, layout.y);
          }}
        >
          <Item item={item} working={watchTileShows(s, item)} />
        </View>
      ) : (
        <Item key={item.id} item={item} working={watchTileShows(s, item)} />
      ),
    );
  }
  if (groupOutcome?.ids.some((cardId) => state.cards[cardId]?.status === "open"))
    out.push(
      <T
        key="group-outcome"
        v="meta"
        color={c.ink3}
        style={{ alignSelf: "center", textAlign: "center", paddingVertical: 6, paddingHorizontal: 12 }}
      >
        {groupOutcome.text}
      </T>,
    );
  const streaming = Object.values(live).filter((l) => l.botId === id);
  for (const l of streaming) out.push(<StreamedReply key={l.itemId} live={l} width={screen.width} />);
  const unsent = outgoing.filter((row) => !ids.has(row.id));
  for (const row of unsent) out.push(<UnsentMessage key={row.id} row={row} last={row === unsent.at(-1)} />);
  const doing = activity(s, streaming.length > 0);
  const firstReply = !streaming.length && firstReplyState(s);
  if (firstReply)
    out.push(
      <View key="first-reply" accessibilityLiveRegion="polite">
        <T v="msgMeta" color={c.ink3} style={{ textAlign: "center", paddingVertical: 6 }}>
          {firstReply}
        </T>
      </View>,
    );
  else if (doing && s.turn && !streaming.length) out.push(<Typing key="typing" name={botName(s.bot)} />);
  if (inCall) out.push(<CallSaying key="saying" s={s} width={screen.width} />);
  const status = doing ?? s.bot.task;
  const onScreen = (["tab", "desktop"] as const).some((where) => {
    const holder = screenHolder(state, id, where);
    return holder?.kind === "bot" || holder?.kind === "you";
  });
  const waitingRow = !inCall && offscreen.ids.length > 0;
  const nameBlock = barSpace + headHeight;
  const meetSpace = s.meeting && !inCall ? MEET_STRIP_HEIGHT + 10 : 0;
  const headerSolid =
    insets.top + (inCall ? STRIP_TOP + STRIP_HEIGHT - 8 : nameBlock + meetSpace + (waitingRow ? WAITING_ROW : 0));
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
              innerViewRef={content}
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
                findWaiting();
                findWaitingAtRest();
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
                paddingTop:
                  insets.top +
                  (inCall
                    ? STRIP_TOP + STRIP_HEIGHT + 12
                    : nameBlock + 18 + meetSpace + (requests.length ? WAITING_ROW : 0)),
                paddingBottom: composerHeight + keyboard.height + FADE,
                paddingHorizontal: 14,
                gap: 6,
              }}
              keyboardShouldPersistTaps="handled"
            >
              <BlurTarget value={null}>
                <TimesPull value={timesPull}>{out}</TimesPull>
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
              paddingTop: insets.top + 4 + barSpace,
              paddingHorizontal: 4,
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
              edgeSolid={(inCall ? insets.top + STRIP_TOP : headerSolid) / headerHeight}
              style={{ position: "absolute", top: 0, left: 0, right: 0, height: headerHeight }}
            />
            <View style={{ flex: 1, flexDirection: "row" }}>
              <IconButton
                label={others ? `Back to chats, ${others} waiting for you` : "Back to chats"}
                onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))}
              >
                <ChevronLeft size={27} color={c.ink} strokeWidth={2} />
                {others ? (
                  <View
                    style={{
                      minWidth: 22,
                      minHeight: 22,
                      marginRight: 6,
                      paddingHorizontal: 6,
                      borderRadius: 16,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: c.me,
                    }}
                  >
                    <T v="cap" color={c.onMe} style={{ fontFamily: FONTS.semibold, fontSize: 12, lineHeight: 16 }}>
                      {others}
                    </T>
                  </View>
                ) : null}
              </IconButton>
            </View>
            <Pressable
              onPress={() => router.push({ pathname: "/details/[id]", params: { id } })}
              onLayout={(e) => setHeadHeight(Math.round(e.nativeEvent.layout.height) + 4)}
              accessibilityRole="button"
              accessibilityLabel={`${botName(s.bot)}${status ? `, ${status}` : ""}: details`}
              style={({ pressed }) => ({ alignItems: "center", maxWidth: "56%", opacity: pressed ? 0.6 : 1 })}
            >
              {inCall ? null : <Avatar bot={s.bot} face={face} size={46} dot={false} />}
              <View style={{ flexDirection: "row", alignItems: "center", marginTop: inCall ? 10 : 3, paddingLeft: 12 }}>
                <T
                  v="label"
                  lines={1}
                  style={{ fontFamily: FONTS.semibold, fontSize: 14, lineHeight: 18, flexShrink: 1 }}
                >
                  {botName(s.bot)}
                </T>
                <ChevronRight size={12} color={c.ink3} strokeWidth={2.5} />
              </View>
              {status && !inCall ? (
                <T v="meta" color={c.ink3} lines={1} style={{ fontSize: 12, lineHeight: 16 }}>
                  {status}
                </T>
              ) : null}
              {inCall ? null : <Offline />}
            </Pressable>
            <View style={{ flex: 1, flexDirection: "row", justifyContent: "flex-end" }}>
              {onScreen ? (
                <IconButton label={`See ${botName(s.bot)}'s screen`} onPress={() => screens.watch(id)}>
                  <Monitor size={22} color={c.ink} strokeWidth={1.75} />
                </IconButton>
              ) : null}
              {onCall(call) ? null : (
                <IconButton label={`Call ${botName(s.bot)}`} onPress={() => calls.start(s.bot)}>
                  <Phone size={22} color={c.ink} strokeWidth={1.75} />
                </IconButton>
              )}
            </View>
          </View>
          {waitingRow ? (
            <View
              pointerEvents="box-none"
              style={{
                position: "absolute",
                left: 0,
                right: 0,
                top: headerSolid - WAITING_ROW,
                height: WAITING_ROW,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Pressable
                onPress={() => {
                  feel.toggle();
                  if (offscreen.ids[0]) showOriginal(offscreen.ids[0]);
                }}
                hitSlop={6}
                accessibilityRole="button"
                style={({ pressed }) => ({
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 5,
                  minHeight: 32,
                  paddingLeft: 14,
                  paddingRight: 10,
                  borderRadius: 16,
                  backgroundColor: pressed ? c.select : c.bubble,
                })}
              >
                <T v="cap" style={{ fontFamily: FONTS.semibold }}>
                  {offscreen.ids.length} waiting for you
                </T>
                {offscreen.above ? (
                  <ArrowUp size={14} color={c.ink3} strokeWidth={2.25} />
                ) : (
                  <ArrowDown size={14} color={c.ink3} strokeWidth={2.25} />
                )}
              </Pressable>
            </View>
          ) : null}
          {inCall ? (
            <CallStrip s={s} top={insets.top + STRIP_TOP} />
          ) : s.meeting ? (
            <MeetingStrip s={s} top={insets.top + nameBlock + 4} />
          ) : null}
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
            name={botName(s.bot)}
            working={Boolean(s.turn || s.queue?.length || s.meeting)}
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
      {here === "full" ? <CallFull s={s} stripTop={insets.top + STRIP_TOP} /> : null}
      {viewer?.botId === id ? (
        <ScreenViewer s={s} view={viewer} composerTop={screen.height - composerHeight - keyboard.height} />
      ) : null}
    </View>
  );
}

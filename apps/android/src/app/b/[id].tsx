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
  placeItems,
  receipt,
  stepsLine,
  type Talk,
  watchTileShows,
} from "@chitti/core/chat.logic";
import type { ChatItem, Live, NoteHandoff } from "@chitti/core/protocol";
import { BlurTargetView } from "expo-blur";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import * as SecureStore from "expo-secure-store";
import { ArrowDown, ChevronDown, ChevronLeft, ChevronRight, Code2, Monitor, Phone } from "lucide-react-native";
import { memo, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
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
import { Tapback } from "../../features/chat/Tapback";
import { MEET_STRIP_HEIGHT, MeetingStrip } from "../../features/meeting/MeetingStrip";
import { ScreenViewer } from "../../features/screen/ScreenViewer";
import { screens, useScreenView } from "../../features/screen/screenStore";
import { AskedBy, ThreadCard } from "../../features/threads/ThreadCard";
import { feel } from "../../lib/haptics";
import { checkTimingVisibility, useVisibleTiming } from "../../lib/paint";
import { getClient, setChatOnScreen, useChitti, useNow } from "../../lib/store";
import { FONTS, MSG_FONTS, useBubbles, useTheme } from "../../lib/theme";
import { Avatar } from "../../ui/Avatar";
import { argb, OVERLAY } from "../../ui/bubble.logic";
import { BlurTarget, LiquidFill, useGlassPress } from "../../ui/Glass";
import { Fab, T, useFloat } from "../../ui/kit";
import { Markdown } from "../../ui/Markdown";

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

const readKey = (botId: string) => `chitti-read-${botId}`;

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
  const float = useFloat();
  const seeThrough = useBubbles();
  const namePress = useGlassPress();
  const scroll = useRef<ScrollView>(null);
  const blurTarget = useRef<View>(null);
  const stuck = useRef(true);
  const grew = useRef(false);
  const openedNotice = useRef<string | undefined>(undefined);
  const positions = useRef(new Map<string, number>());
  const [away, setAway] = useState(false);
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
      setUnread(firstUnread(s.items, Number(SecureStore.getItem(readKey(s.bot.id)) ?? 0)));
    }
    if (stuck.current) SecureStore.setItem(readKey(s.bot.id), String(latest));
  }, [s, latest]);
  const lastId = s?.items.at(-1)?.id;
  const lastMine = s?.items.at(-1)?.kind === "user";
  const heard = useRef(lastId);
  useEffect(() => {
    if (lastId === heard.current) return;
    heard.current = lastId;
    if (s?.items.at(-1)?.kind === "bot") feel.toggle();
  }, [lastId, s]);
  useEffect(() => {
    if (!lastId || !lastMine) return;
    stuck.current = true;
    scroll.current?.scrollToEnd({ animated: true });
  }, [lastId, lastMine]);
  const showOriginal = (itemId: string) => {
    const y = positions.current.get(itemId);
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
        <Pressable onPress={() => router.replace("/bots")}>
          <T color={c.ink3}>Back to your bots</T>
        </Pressable>
      </View>
    );
  const face = avatarFace(s);
  const ids = new Set(s.items.map((i) => i.id));
  const heldItem = held ? s.items.find((i): i is Talk => i.id === held.id && isTalk(i)) : undefined;
  const replying = s.items.find((i): i is Talk => i.id === replyTo && isTalk(i)) ?? null;
  const out: ReactNode[] = [];
  const placed = placeItems(s.items, now);
  const sent = receipt(s);
  const noticeIndex = noticeItem ? s.items.findIndex(({ id }) => id === noticeItem) : -1;
  const from = Math.max(0, Math.min(s.items.length - shown, noticeIndex < 0 ? Infinity : noticeIndex - 5));
  const grouped = new Map<string, { group: ChatApprovalGroup; anchor: boolean }>();
  for (const group of groupView.groups)
    for (const card of group.cards) grouped.set(card.id, { group, anchor: card === group.cards.at(-1) });
  for (const [index, item] of s.items.entries()) {
    if (index < from) continue;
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
          <View style={{ flex: 1, height: 1, backgroundColor: `${c.need}59` }} />
          <T v="cap" color={c.need}>
            New
          </T>
          <View style={{ flex: 1, height: 1, backgroundColor: `${c.need}59` }} />
        </View>,
      );
    const inGroup = grouped.get(item.id);
    if (inGroup) {
      if (inGroup.anchor)
        out.push(
          <ApprovalGroupCard
            key={`group:${inGroup.group.key}:${inGroup.group.part}`}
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
          />,
        );
      continue;
    }
    out.push(
      isTalk(item) ? (
        <View key={item.id} onLayout={(e) => positions.current.set(item.id, e.nativeEvent.layout.y)}>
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
      ) : item.id === noticeItem ? (
        <View
          key={item.id}
          onLayout={(event) => {
            if (openedNotice.current === noticeItem) return;
            openedNotice.current = noticeItem;
            const y = event.nativeEvent.layout.y;
            stuck.current = false;
            requestAnimationFrame(() => {
              scroll.current?.scrollTo({ y: Math.max(0, y - insets.top - 140), animated: false });
            });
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
  const nameBlock = barSpace + 86 + (doing ? 18 : 0);
  const meetSpace = s.meeting && !inCall ? MEET_STRIP_HEIGHT + 10 : 0;
  const headerSolid = insets.top + (inCall ? STRIP_TOP + STRIP_HEIGHT - 8 : nameBlock + meetSpace);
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
              onContentSizeChange={() => {
                if (prepending.current) prepending.current = false;
                else if (stuck.current) scroll.current?.scrollToEnd({ animated: false });
                else {
                  grew.current = true;
                  setAway(true);
                }
              }}
              onScroll={(e) => {
                checkTimingVisibility();
                const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
                const fromBottom = contentSize.height - contentOffset.y - layoutMeasurement.height;
                if (from > 0 && !prepending.current && contentOffset.y < layoutMeasurement.height) {
                  prepending.current = true;
                  setShown((n) => n + CHAT_WINDOW);
                }
                stuck.current = fromBottom < 80;
                if (stuck.current) grew.current = false;
                setAway(!stuck.current && (fromBottom > JUMP_AFTER || grew.current));
              }}
              scrollEventThrottle={64}
              maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
              contentContainerStyle={{
                paddingTop: insets.top + (inCall ? STRIP_TOP + STRIP_HEIGHT + 12 : barSpace + 114 + meetSpace),
                paddingBottom: composerHeight + keyboard.height + FADE,
                paddingHorizontal: 14,
                gap: 6,
              }}
              keyboardShouldPersistTaps="handled"
            >
              <BlurTarget value={null}>{out}</BlurTarget>
            </ScrollView>
          </BlurTargetView>
          <View
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              right: 0,
              height: headerHeight,
              paddingTop: insets.top + 8 + barSpace,
              paddingHorizontal: 16,
              flexDirection: "row",
              alignItems: "flex-start",
              gap: 10,
            }}
          >
            <GlassBackdrop
              target={blurTarget}
              {...edgeOptics}
              blur={OVERLAY.blur}
              tint={argb(c.bg, OVERLAY.tint)}
              edge="top"
              edgeSolid={(insets.top + (inCall ? STRIP_TOP : barSpace)) / headerHeight}
              style={{ position: "absolute", top: 0, left: 0, right: 0, height: headerHeight }}
            />
            <Fab label="Back" onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))}>
              <ChevronLeft size={22} color={c.ink} strokeWidth={1.75} />
            </Fab>
            <View
              pointerEvents="box-none"
              style={{ position: "absolute", left: 0, right: 0, top: insets.top + 2 + barSpace, alignItems: "center" }}
            >
              <Pressable
                onPress={() => router.push({ pathname: "/details/[id]", params: { id } })}
                onPressIn={namePress.onPressIn}
                onPressOut={namePress.onPressOut}
                accessibilityRole="button"
                accessibilityLabel={`${botName(s.bot)}: details`}
                style={{ alignItems: "center" }}
              >
                {inCall ? null : <Avatar bot={s.bot} face={face} size={52} dot={false} />}
                <View
                  style={[
                    {
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 3,
                      height: 34,
                      marginTop: inCall ? 6 : -6,
                      paddingLeft: 15,
                      paddingRight: 11,
                      borderRadius: 17,
                    },
                    float,
                  ]}
                >
                  <LiquidFill radius={17} dense press={namePress.press} />
                  <T v="label" style={{ fontFamily: FONTS.semibold, fontSize: 15, lineHeight: 20 }}>
                    {botName(s.bot)}
                  </T>
                  <ChevronRight size={16} color={c.ink3} strokeWidth={2} />
                </View>
                {doing && !inCall ? (
                  <T v="meta" color={c.ink3} style={{ fontSize: 12, lineHeight: 16, marginTop: 2 }}>
                    {doing}
                  </T>
                ) : null}
              </Pressable>
            </View>
            <View style={{ flex: 1 }} />
            {onCall(call) ? null : (
              <Fab label={`Call ${botName(s.bot)}`} onPress={() => calls.start(s.bot)}>
                <Phone size={20} color={c.ink} strokeWidth={1.75} />
              </Fab>
            )}
            <Fab label={`See ${botName(s.bot)}'s screen`} onPress={() => screens.watch(id)}>
              <Monitor size={20} color={c.ink} strokeWidth={1.75} />
            </Fab>
          </View>
          {inCall ? (
            <CallStrip s={s} top={insets.top + STRIP_TOP} />
          ) : s.meeting ? (
            <MeetingStrip s={s} top={insets.top + nameBlock + 4} />
          ) : null}
          <GlassBackdrop
            target={blurTarget}
            {...edgeOptics}
            blur={OVERLAY.blur}
            tint={argb(c.bg, OVERLAY.tint)}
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

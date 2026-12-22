import { avatarFace } from "@chitti/core/avatar.logic";
import { botName } from "@chitti/core/bots.logic";
import { textChange } from "@chitti/core/browserViewer.logic";
import { type BotState, type BrowserInput, browserResource, HUMAN, type PageDialog } from "@chitti/core/protocol";
import {
  addressOf,
  DIALOG_CHOICES,
  FIT,
  fitSize,
  type Point,
  pagePoint,
  panBy,
  type Size,
  swipePage,
  toggleZoom,
  viewerLine,
  viewerNeed,
  type Zoom,
  zoomAt,
} from "@chitti/core/screen.logic";
import { useFocusEffect, useIsFocused } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { ArrowLeft, ChevronDown, ChevronLeft, Maximize2, Minimize2, X } from "lucide-react-native";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { BackHandler, Image, Keyboard, Modal, Pressable, TextInput, useWindowDimensions, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  Easing,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ChittiNotifications } from "../../../modules/chitti-notifications";
import { feel } from "../../lib/haptics";
import { afterPaint } from "../../lib/paint";
import { useChitti } from "../../lib/store";
import { FONTS, ThemeChoiceContext, useTheme } from "../../lib/theme";
import { Avatar } from "../../ui/Avatar";
import { Fab, T } from "../../ui/kit";
import { Buttons, CardButton, Frame, Quiet } from "../chat/cardParts";
import { type ScreenView, screens } from "./screenStore";
import { type LiveFrame, useBrowserStream } from "./useBrowserStream";
import { useScreenPip } from "./useScreenPip";

const STAGE = "#000";
const VEIL = "rgba(28,26,24,0.78)";
const PIP_WIDTH = 176;
const TILE_RADIUS = 14;
const HEAD = 62;
const ADDRESS = 52;
const AGAIN_MS = 4000;
const EASE = Easing.bezier(0.32, 0.72, 0, 1);
const DARK = { choice: "dark" as const, setChoice: () => {} };

function host(url: string | undefined) {
  if (!url) return "";
  const match = url.match(/^[a-z]+:\/\/([^/?#]+)([^?#]*)/i);
  if (!match) return url;
  return `${match[1]}${match[2] === "/" ? "" : match[2]}`;
}

export function ScreenViewer({
  s,
  view,
  composerTop,
}: {
  s: BotState;
  view: NonNullable<ScreenView>;
  composerTop: number;
}) {
  return (
    <ThemeChoiceContext.Provider value={DARK}>
      <Viewer key={s.bot.id} s={s} view={view} composerTop={composerTop} />
    </ThemeChoiceContext.Provider>
  );
}

function Viewer({ s, view, composerTop }: { s: BotState; view: NonNullable<ScreenView>; composerTop: number }) {
  const { c } = useTheme();
  const { state } = useChitti();
  const insets = useSafeAreaInsets();
  const [footHeight, setFootHeight] = useState(150);
  const window = useWindowDimensions();
  const still = useReducedMotion();
  const bot = s.bot;
  const name = botName(bot);
  const resource = browserResource(bot.id);
  const lease = state.leases[resource];
  const takeover = state.takeOvers[resource];
  const isDriving = lease?.holder === HUMAN && !!takeover && view.control?.takeoverSeq === takeover.seq;
  const focused = useIsFocused();
  const systemPip = useScreenPip();
  const inPip = systemPip?.active ?? false;
  const latestJpeg = useRef<string | null>(null);
  const keys = useRef<TextInput>(null);
  const typed = useRef("");
  useEffect(() => {
    const hidden = Keyboard.addListener("keyboardDidHide", () => keys.current?.blur());
    return () => hidden.remove();
  }, []);
  const stream = useBrowserStream(bot.id, 1440, true, isDriving ? view.control : undefined, {
    visible: systemPip?.visible,
    onFrame: (jpeg) => {
      latestJpeg.current = jpeg;
      if (inPip) void ChittiNotifications?.drawScreenPip(jpeg);
    },
    onKeyboard: (open) => {
      typed.current = "";
      keys.current?.clear();
      if (open) keys.current?.focus();
      else keys.current?.blur();
    },
  });
  const pending = isDriving && !stream.ready;
  const ratio = stream.frame ? stream.frame.width / stream.frame.height : 16 / 10;
  const pip = { width: PIP_WIDTH, height: PIP_WIDTH / ratio };
  const pipTop = composerTop - pip.height - 12;
  const pipLeft = window.width - pip.width - 12;
  const open = useSharedValue(view.full ? 0 : 1);
  useEffect(() => {
    const to = view.full ? 1 : 0;
    open.value = still ? to : withTiming(to, { duration: view.full ? 420 : 360, easing: EASE });
  }, [view.full, open, still]);
  const frameStyle = useAnimatedStyle(() => ({
    top: interpolate(open.value, [0, 1], [pipTop, 0]),
    left: interpolate(open.value, [0, 1], [pipLeft, 0]),
    width: interpolate(open.value, [0, 1], [pip.width, window.width]),
    height: interpolate(open.value, [0, 1], [pip.height, window.height]),
    borderRadius: interpolate(open.value, [0, 1], [TILE_RADIUS, 0]),
  }));
  const chromeStyle = useAnimatedStyle(() => ({ opacity: interpolate(open.value, [0.4, 1], [0, 1], "clamp") }));
  const tileStyle = useAnimatedStyle(() => ({ opacity: interpolate(open.value, [0, 0.4], [1, 0], "clamp") }));

  const [again, setAgain] = useState(false);
  const wasDriving = useRef(isDriving);
  useEffect(() => {
    if (wasDriving.current !== isDriving) setAgain(!isDriving && lease?.holder !== HUMAN);
    if (wasDriving.current && !isDriving && lease?.holder !== HUMAN) feel.success();
    wasDriving.current = isDriving;
  }, [isDriving, lease?.holder]);
  useEffect(() => {
    if (!again) return;
    const timer = setTimeout(() => setAgain(false), AGAIN_MS);
    return () => clearTimeout(timer);
  }, [again]);

  useFocusEffect(
    useCallback(() => {
      if (!view.full) return;
      const sub = BackHandler.addEventListener("hardwareBackPress", () => {
        screens.show(false);
        return true;
      });
      return () => sub.remove();
    }, [view.full]),
  );

  const top = insets.top + 8;
  const stageTop = top + HEAD + (isDriving && !pending ? ADDRESS : 0);
  const need = viewerNeed(s);
  const tab = stream.tabs.find((t) => t.id === stream.frame?.targetId);
  const url = tab?.url ?? stream.frame?.url ?? "";
  const title = pending ? "Connecting" : isDriving ? "You have the screen" : name;
  const sub = isDriving ? `${name} is waiting` : again ? "has the screen again" : host(url) || "Chrome on the Mac mini";
  const [tabsOpen, setTabsOpen] = useState(false);
  const frameWidth = stream.frame?.width ?? 0;
  const frameHeight = stream.frame?.height ?? 0;
  useEffect(() => {
    if (focused) void ChittiNotifications?.setScreenPip(frameWidth, frameHeight);
  }, [focused, frameWidth, frameHeight]);
  useFocusEffect(
    useCallback(
      () => () => {
        void ChittiNotifications?.setScreenPip(0, 0);
      },
      [],
    ),
  );
  useEffect(() => {
    if (!inPip) return;
    if (latestJpeg.current) void ChittiNotifications?.drawScreenPip(latestJpeg.current);
    setTabsOpen(false);
    screens.show(true);
  }, [inPip]);

  if (inPip) return null;

  return (
    <Animated.View
      style={[
        {
          position: "absolute",
          zIndex: 30,
          overflow: "hidden",
          backgroundColor: STAGE,
          boxShadow: "0 12px 32px rgba(0,0,0,0.28)",
        },
        frameStyle,
      ]}
      accessibilityViewIsModal={view.full}
      accessibilityLabel={view.full ? (isDriving ? title : `${name}'s browser`) : `${name}'s browser, minimized`}
    >
      {view.full ? <StatusBar style="light" /> : null}
      <Stage
        frame={stream.frame}
        message={stream.message}
        full={view.full}
        driving={stream.ready}
        inset={view.full ? { top: stageTop, bottom: footHeight } : { top: 0, bottom: 0 }}
        onInput={stream.input}
        name={name}
      >
        {(zoomed, toggleSize) => (
          <Animated.View style={[{ ...absolute }, chromeStyle]} pointerEvents={view.full ? "box-none" : "none"}>
            <View
              style={{
                position: "absolute",
                top,
                left: 12,
                right: 12,
                flexDirection: "row",
                alignItems: "center",
                gap: 12,
              }}
            >
              <Fab flat label="Back to the chat" onPress={() => screens.show(false)}>
                <ChevronLeft size={22} color={c.ink} strokeWidth={1.75} />
              </Fab>
              <Pressable
                disabled={stream.tabs.length < 2}
                onPress={() => setTabsOpen(true)}
                accessibilityRole={stream.tabs.length < 2 ? "header" : "button"}
                accessibilityLabel={`${title}, ${sub}${stream.tabs.length < 2 ? "" : `, ${stream.tabs.length} tabs`}`}
                accessibilityLiveRegion="polite"
                style={{ flex: 1, alignItems: "center" }}
              >
                <T lines={1} style={{ fontFamily: FONTS.semibold, fontSize: 15, lineHeight: 20 }}>
                  {title}
                </T>
                <Quiet small lines={1}>
                  {sub}
                </Quiet>
                {stream.tabs.length > 1 ? (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
                    <Quiet small>{`${stream.tabs.length} tabs`}</Quiet>
                    <ChevronDown size={14} color={c.ink3} strokeWidth={1.75} />
                  </View>
                ) : null}
              </Pressable>
              <Fab flat label={zoomed ? "Show all of it" : "Zoom in"} onPress={toggleSize}>
                {zoomed ? (
                  <Minimize2 size={20} color={c.ink} strokeWidth={1.75} />
                ) : (
                  <Maximize2 size={20} color={c.ink} strokeWidth={1.75} />
                )}
              </Fab>
            </View>
            {isDriving && !pending ? (
              <View
                style={{
                  position: "absolute",
                  top: top + HEAD,
                  left: 16,
                  right: 16,
                  height: 40,
                  borderRadius: 20,
                  paddingLeft: 12,
                  paddingRight: 14,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 10,
                  backgroundColor: c.field,
                }}
              >
                <Pressable
                  onPress={() => stream.input({ type: "back" })}
                  accessibilityRole="button"
                  accessibilityLabel="Go back a page"
                  hitSlop={12}
                >
                  <ArrowLeft size={18} color={c.ink2} strokeWidth={1.75} />
                </Pressable>
                <AddressField url={url} onGo={(to) => stream.input({ type: "goto", url: to })} />
              </View>
            ) : null}
            {stream.dialog ? (
              <DialogCard key={stream.dialog.id} dialog={stream.dialog} driving={isDriving} input={stream.input} />
            ) : null}
            <View
              onLayout={(e) => setFootHeight(e.nativeEvent.layout.height)}
              style={{
                position: "absolute",
                left: 0,
                right: 0,
                bottom: 0,
                gap: 10,
                paddingTop: 16,
                paddingHorizontal: 16,
                paddingBottom: insets.bottom + 18,
              }}
            >
              <View
                accessibilityLiveRegion="polite"
                style={{ flexDirection: "row", alignItems: "center", gap: 9, minHeight: 40 }}
              >
                <Avatar bot={bot} face={avatarFace(s)} size={24} />
                <T color={c.ink2} style={{ flex: 1, fontSize: 15, lineHeight: 20 }}>
                  {view.error ?? need ?? viewerLine(s, isDriving).replace(/…$/, "")}
                </T>
              </View>
              {isDriving ? (
                <>
                  <View accessibilityRole="toolbar" accessibilityLabel="Keys" style={{ flexDirection: "row", gap: 6 }}>
                    {KEYS.map(([label, key]) => (
                      <CardButton
                        key={key}
                        title={label}
                        onPress={() => stream.input({ type: "key", key })}
                        style={{ flex: 1, minHeight: 44, borderRadius: 14 }}
                      />
                    ))}
                  </View>
                  <Buttons
                    no="I'm stuck"
                    yes="Hand back"
                    onNo={() => void screens.give(false, bot.id, "stuck", view.control)}
                    onYes={() => void screens.give(false, bot.id, undefined, view.control)}
                  />
                </>
              ) : (
                <CardButton
                  title="Take over"
                  onPress={() => void screens.take(bot.id, view.itemId)}
                  style={{ minHeight: 52, borderRadius: 26 }}
                />
              )}
            </View>
            <TextInput
              ref={keys}
              editable={stream.ready}
              autoCapitalize="none"
              autoCorrect={false}
              blurOnSubmit={false}
              accessibilityLabel="Type in the browser"
              style={{ position: "absolute", width: 1, height: 1, opacity: 0, left: -10, top: -10 }}
              onChangeText={(text) => {
                const { deleted, added } = textChange(typed.current, text);
                typed.current = text;
                for (let n = 0; n < deleted; n++) stream.input({ type: "key", key: "Backspace" });
                if (added) stream.input({ type: "text", text: added });
              }}
              onKeyPress={(e) => {
                if (e.nativeEvent.key === "Backspace" && !typed.current)
                  stream.input({ type: "key", key: "Backspace" });
              }}
              onSubmitEditing={() => stream.input({ type: "key", key: "Enter" })}
            />
          </Animated.View>
        )}
      </Stage>
      <Animated.View
        style={[
          { ...absolute, borderWidth: 1, borderColor: "rgba(255,255,255,0.14)", borderRadius: TILE_RADIUS },
          tileStyle,
        ]}
        pointerEvents={view.full ? "none" : "box-none"}
      >
        <Pressable
          style={absolute}
          onPress={() => {
            feel.toggle();
            screens.show(true);
          }}
          accessibilityRole="button"
          accessibilityLabel={`Open ${name}'s browser full screen`}
        />
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            left: 6,
            bottom: 6,
            height: 24,
            paddingLeft: isDriving ? 9 : 3,
            paddingRight: 9,
            borderRadius: 12,
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            backgroundColor: VEIL,
          }}
        >
          {isDriving ? (
            <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: c.ink }} />
          ) : (
            <Avatar bot={bot} face={avatarFace(s)} size={18} />
          )}
          <T v="cap">{isDriving ? "You have it" : name}</T>
        </View>
        <Pressable
          onPress={() => screens.close()}
          accessibilityRole="button"
          accessibilityLabel={`Close ${name}'s browser`}
          hitSlop={8}
          style={{
            position: "absolute",
            right: 4,
            top: 4,
            width: 32,
            height: 32,
            borderRadius: 16,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: VEIL,
          }}
        >
          <X size={16} color={c.ink} strokeWidth={2} />
        </Pressable>
      </Animated.View>
      <Modal visible={tabsOpen} transparent animationType="fade" onRequestClose={() => setTabsOpen(false)}>
        <ThemeChoiceContext.Provider value={DARK}>
          <TabSheet
            tabs={stream.tabs}
            current={stream.frame?.targetId}
            driving={isDriving}
            name={name}
            onPick={(id) => {
              if (isDriving) stream.input({ type: "tab", targetId: id });
              setTabsOpen(false);
            }}
            onClose={() => setTabsOpen(false)}
          />
        </ThemeChoiceContext.Provider>
      </Modal>
    </Animated.View>
  );
}

const KEYS = [
  ["Esc", "Escape"],
  ["Tab", "Tab"],
  ["Enter", "Enter"],
] as const;

const absolute = { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 } as const;

function AddressField({ url, onGo }: { url: string; onGo: (url: string) => void }) {
  const { c } = useTheme();
  const shown = url === "about:blank" ? "" : url;
  const [typed, setTyped] = useState<string>();
  return (
    <TextInput
      value={typed ?? shown}
      onFocus={() => setTyped(shown)}
      onChangeText={setTyped}
      onBlur={() => setTyped(undefined)}
      onSubmitEditing={() => {
        if (typed?.trim()) onGo(addressOf(typed));
      }}
      selectTextOnFocus
      autoCapitalize="none"
      autoCorrect={false}
      inputMode="url"
      returnKeyType="go"
      placeholder="Search or type an address"
      placeholderTextColor={c.ink3}
      cursorColor={c.ink}
      selectionHandleColor={c.ink}
      accessibilityLabel="Address"
      style={{ flex: 1, height: 36, padding: 0, fontSize: 14, color: c.ink }}
    />
  );
}

function DialogCard({
  dialog,
  driving,
  input,
}: {
  dialog: PageDialog;
  driving: boolean;
  input: (event: BrowserInput) => void;
}) {
  const { c } = useTheme();
  const choices = DIALOG_CHOICES[dialog.kind];
  const [text, setText] = useState(dialog.value ?? "");
  const answer = (accept: boolean) =>
    input({ type: "dialog", id: dialog.id, accept, ...(dialog.kind === "prompt" ? { text } : {}) });
  return (
    <View style={{ ...absolute, alignItems: "center", justifyContent: "center", padding: 24 }} pointerEvents="box-none">
      <Frame wide label={choices.title}>
        <T v="sub">{choices.title}</T>
        {dialog.message ? <Quiet>{dialog.message}</Quiet> : null}
        {dialog.kind === "prompt" ? (
          <TextInput
            value={text}
            onChangeText={setText}
            editable={driving}
            accessibilityLabel="Your answer"
            style={{ height: 46, paddingHorizontal: 14, borderRadius: 14, color: c.ink, backgroundColor: c.bubble2 }}
          />
        ) : null}
        {driving ? (
          <Buttons no={choices.dismiss} yes={choices.accept} onNo={() => answer(false)} onYes={() => answer(true)} />
        ) : (
          <Quiet small>Take over to answer it.</Quiet>
        )}
      </Frame>
    </View>
  );
}

function TabSheet({
  tabs,
  current,
  driving,
  name,
  onPick,
  onClose,
}: {
  tabs: { id: string; url: string; title: string }[];
  current: string | undefined;
  driving: boolean;
  name: string;
  onPick: (id: string) => void;
  onClose: () => void;
}) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Pressable style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.5)", justifyContent: "flex-end" }} onPress={onClose}>
      <Pressable
        accessibilityLabel={`${name}'s tabs`}
        style={{
          margin: 8,
          marginBottom: insets.bottom + 8,
          padding: 8,
          borderRadius: 26,
          backgroundColor: c.bubble,
          gap: 2,
        }}
      >
        {tabs.map((t) => (
          <Pressable
            key={t.id}
            onPress={() => onPick(t.id)}
            disabled={!driving && t.id !== current}
            accessibilityRole="radio"
            accessibilityState={{ checked: t.id === current }}
            style={{
              minHeight: 52,
              paddingHorizontal: 14,
              paddingVertical: 8,
              borderRadius: 18,
              justifyContent: "center",
              backgroundColor: t.id === current ? c.select : undefined,
              opacity: !driving && t.id !== current ? 0.6 : 1,
            }}
          >
            <T v="label" lines={1} style={{ fontSize: 15 }}>
              {t.title || host(t.url)}
            </T>
            <T v="meta" color={c.ink3} lines={1}>
              {host(t.url)}
            </T>
          </Pressable>
        ))}
        {driving ? null : (
          <T v="meta" color={c.ink3} style={{ paddingHorizontal: 14, paddingVertical: 8 }}>
            Take over to switch tabs.
          </T>
        )}
      </Pressable>
    </Pressable>
  );
}

function Stage({
  frame,
  message,
  full,
  driving,
  inset,
  onInput,
  name,
  children,
}: {
  frame: LiveFrame | null;
  message: string;
  full: boolean;
  driving: boolean;
  inset: { top: number; bottom: number };
  onInput: ReturnType<typeof useBrowserStream>["input"];
  name: string;
  children: (zoomed: boolean, toggleSize: () => void) => ReactNode;
}) {
  const { c } = useTheme();
  const [box, setBox] = useState<Size>({ width: 0, height: 0 });
  const page: Size = frame ? { width: frame.width, height: frame.height } : { width: 0, height: 0 };
  const fit = fitSize(page, box);
  const zoom = useRef<Zoom>(FIT);
  const [zoomed, setZoomed] = useState(1);
  const scale = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const start = useRef<{ zoom: Zoom; focal: Point } | null>(null);
  const anchor = useRef<Point | null>(null);
  const lastPan = useRef<Point>({ x: 0, y: 0 });
  const apply = useCallback(
    (next: Zoom, animate = false) => {
      zoom.current = next;
      const set = (v: { value: number }, to: number) => {
        v.value = animate ? withTiming(to, { duration: 260, easing: EASE }) : to;
      };
      set(scale, next.scale);
      set(x, next.x);
      set(y, next.y);
      setZoomed(next.scale);
    },
    [scale, x, y],
  );
  useLayoutEffect(() => {
    if (!full) apply(FIT);
  }, [full, apply]);
  const pageStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: full ? x.value : 0 },
      { translateY: full ? y.value : 0 },
      { scale: full ? scale.value : 1 },
    ],
  }));

  const pinch = Gesture.Pinch()
    .runOnJS(true)
    .enabled(full)
    .onStart((e) => {
      start.current = { zoom: zoom.current, focal: { x: e.focalX, y: e.focalY } };
    })
    .onUpdate((e) => {
      const s = start.current;
      if (!s) return;
      const scaled = zoomAt(s.zoom, s.zoom.scale * e.scale, s.focal, page, box);
      apply(panBy(scaled, e.focalX - s.focal.x, e.focalY - s.focal.y, page, box));
    })
    .onFinalize(() => {
      start.current = null;
    });
  const pan = Gesture.Pan()
    .runOnJS(true)
    .enabled(full)
    .maxPointers(1)
    .minDistance(8)
    .onStart((e) => {
      lastPan.current = { x: 0, y: 0 };
      anchor.current = pagePoint({ x: e.x - e.translationX, y: e.y - e.translationY }, zoom.current, page, box);
    })
    .onUpdate((e) => {
      if (start.current || e.numberOfPointers !== 1) return;
      const dx = e.translationX - lastPan.current.x;
      const dy = e.translationY - lastPan.current.y;
      lastPan.current = { x: e.translationX, y: e.translationY };
      const current = zoom.current;
      const { next, deltaX, deltaY } = swipePage(current, { x: dx, y: dy }, page, box);
      if (next.x !== current.x || next.y !== current.y) apply(next);
      if (driving && anchor.current && (deltaX || deltaY))
        onInput({ type: "scroll", ...anchor.current, deltaX, deltaY });
    });
  const doubleTap = Gesture.Tap()
    .runOnJS(true)
    .enabled(full && !driving)
    .numberOfTaps(2)
    .onEnd((e, success) => {
      if (!success) return;
      feel.toggle();
      apply(toggleZoom(zoom.current, { x: e.x, y: e.y }, page, box), true);
    });
  const tap = Gesture.Tap()
    .runOnJS(true)
    .enabled(full && driving)
    .onEnd((e, success) => {
      if (!success) return;
      const at = pagePoint({ x: e.x, y: e.y }, zoom.current, page, box);
      if (at) onInput({ type: "click", ...at });
    });
  const gestures = Gesture.Simultaneous(pinch, pan, Gesture.Exclusive(doubleTap, tap));

  const toggleSize = () => apply(toggleZoom(zoom.current, { x: box.width / 2, y: box.height / 2 }, page, box), true);

  return (
    <>
      <GestureDetector key={frame?.viewId} gesture={gestures}>
        <View
          collapsable={false}
          onLayout={(e) => setBox({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}
          style={{ position: "absolute", left: 0, right: 0, top: inset.top, bottom: inset.bottom }}
          accessibilityLabel={driving ? `${name}'s page, tap to drive` : `${name}'s page`}
        >
          {frame && (!full || fit.width > 0) ? (
            <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
              <Animated.View
                style={[
                  {
                    width: full ? fit.width : "100%",
                    height: full ? fit.height : "100%",
                    overflow: "hidden",
                    borderWidth: driving && full ? 3 : 0,
                    borderColor: c.ink,
                  },
                  pageStyle,
                ]}
              >
                <Image
                  key={frame.viewId ?? frame.targetId}
                  source={{ uri: frame.src }}
                  onError={frame.failed}
                  onLoad={(e) => {
                    if (e.nativeEvent.source.uri === frame.src) afterPaint(frame.drawn);
                  }}
                  style={{ width: "100%", height: "100%" }}
                  resizeMode={full ? "cover" : "contain"}
                  fadeDuration={0}
                />
              </Animated.View>
            </View>
          ) : (
            <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 24 }}>
              <T v="meta" color={c.ink3} style={{ textAlign: "center" }}>
                {message}
              </T>
            </View>
          )}
        </View>
      </GestureDetector>
      {children(zoomed > 1, toggleSize)}
    </>
  );
}

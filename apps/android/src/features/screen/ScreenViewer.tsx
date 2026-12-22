import { avatarFace } from "@chitti/core/avatar.logic";
import { botName } from "@chitti/core/bots.logic";
import { textChange } from "@chitti/core/browserViewer.logic";
import { type BotState, type BrowserInput, browserResource, HUMAN, type PageDialog } from "@chitti/core/protocol";
import {
  addressOf,
  DIALOG_CHOICES,
  FIT,
  fitSize,
  MAX_ZOOM,
  type Point,
  pagePoint,
  panBy,
  type Size,
  STEP_ZOOM,
  swipePage,
  toggleZoom,
  viewerLine,
  viewerNeed,
  type Zoom,
  zoomAt,
} from "@chitti/core/screen.logic";
import { useFocusEffect, useIsFocused } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { ArrowLeft, Check, ChevronDown, CornerDownLeft, Hand, MessageCircle, X } from "lucide-react-native";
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
import { ThemeChoiceContext, useTheme } from "../../lib/theme";
import { Avatar } from "../../ui/Avatar";
import { Button, Fab, T } from "../../ui/kit";
import { type ScreenView, screens } from "./screenStore";
import { type LiveFrame, useBrowserStream } from "./useBrowserStream";
import { useScreenPip } from "./useScreenPip";

const STAGE = "#0d0c0b";
const VEIL = "rgba(28,26,24,0.78)";
const PIP_WIDTH = 176;
const TILE_RADIUS = 14;
const EASE = Easing.bezier(0.32, 0.72, 0, 1);
const DARK = { choice: "dark" as const, setChoice: () => {} };

function useClock(since: number | undefined) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!since) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [since]);
  if (!since) return "";
  const s = Math.max(0, Math.round((now - since) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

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
  const [controlsHeight, setControlsHeight] = useState(92);
  const window = useWindowDimensions();
  const compact = window.width < 370;
  const still = useReducedMotion();
  const bot = s.bot;
  const name = botName(bot);
  const resource = browserResource(bot.id);
  const lease = state.leases[resource];
  const takeover = state.takeOvers[resource];
  const isDriving = lease?.holder === HUMAN && !!takeover && view.control?.takeoverSeq === takeover.seq;
  const since = isDriving ? state.takeOvers[resource]?.since : undefined;
  const held = useClock(since);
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

  const [note, setNote] = useState<string | null>(null);
  const wasDriving = useRef(isDriving);
  useEffect(() => {
    if (wasDriving.current && !isDriving && lease?.holder !== HUMAN) {
      setNote(`${name} has it again`);
      feel.success();
    }
    if (!wasDriving.current && isDriving) setNote(null);
    wasDriving.current = isDriving;
  }, [isDriving, name, lease?.holder]);
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), 4000);
    return () => clearTimeout(t);
  }, [note]);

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
  const foot = insets.bottom + 28 + controlsHeight;
  const stageTop = top + 48 + 44;
  const line = viewerLine(s, isDriving);
  const need = viewerNeed(s);
  const title =
    isDriving && !stream.ready
      ? "Connecting to the browser…"
      : isDriving
        ? `You have ${name}'s browser`
        : `${name}'s browser`;
  const tab = stream.tabs.find((t) => t.id === stream.frame?.targetId);
  const [tabsOpen, setTabsOpen] = useState(false);
  const shown = view.error ?? note;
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
      accessibilityLabel={view.full ? title : `${name}'s browser, minimized`}
    >
      {view.full ? <StatusBar style="light" /> : null}
      <Stage
        frame={stream.frame}
        message={stream.message}
        full={view.full}
        driving={stream.ready}
        inset={view.full ? { top: stageTop, bottom: foot } : { top: 0, bottom: 0 }}
        onInput={stream.input}
        name={name}
      >
        {(zoomControl) => (
          <Animated.View style={[{ ...absolute }, chromeStyle]} pointerEvents={view.full ? "box-none" : "none"}>
            <View
              style={{
                position: "absolute",
                top,
                left: 12,
                right: 12,
                flexDirection: "row",
                alignItems: "center",
                gap: 10,
              }}
            >
              <Fab label="Minimize to chat" onPress={() => screens.show(false)}>
                <ChevronDown size={22} color={c.ink} strokeWidth={1.75} />
              </Fab>
              {isDriving ? (
                <View
                  style={{
                    width: 10,
                    height: 10,
                    borderRadius: 5,
                    marginHorizontal: 9,
                    backgroundColor: c.need,
                    boxShadow: `0 0 0 4px ${c.need}38`,
                  }}
                />
              ) : (
                <Avatar bot={bot} face={avatarFace(s)} size={28} dot={false} />
              )}
              <View style={{ flex: 1, minWidth: 0 }}>
                <T v="label" lines={1} style={{ fontWeight: "600" }}>
                  {title}
                </T>
                <T v="meta" color={c.ink3} lines={1}>
                  {isDriving ? `${line} · ${held}` : line}
                </T>
              </View>
              {stream.tabs.length > 1 ? (
                <Pressable
                  onPress={() => setTabsOpen(true)}
                  accessibilityRole="button"
                  accessibilityLabel={`${stream.tabs.length} tabs`}
                  style={{
                    height: 40,
                    paddingLeft: 10,
                    paddingRight: 14,
                    borderRadius: 20,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    backgroundColor: c.field,
                  }}
                >
                  <View
                    style={{
                      minWidth: 20,
                      height: 20,
                      borderRadius: 6,
                      borderWidth: 1.5,
                      borderColor: c.ink2,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <T v="cap" style={{ fontSize: 11, lineHeight: 14 }}>
                      {stream.tabs.length}
                    </T>
                  </View>
                  <T v="label" style={{ fontSize: 14 }}>
                    Tabs
                  </T>
                </Pressable>
              ) : null}
            </View>
            <View
              style={{
                position: "absolute",
                top: top + 54,
                left: 12,
                right: 12,
                height: 36,
                borderRadius: 12,
                paddingHorizontal: 12,
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
                backgroundColor: VEIL,
                borderWidth: 1,
                borderColor: c.line,
              }}
            >
              {isDriving ? (
                <Pressable
                  onPress={() => stream.input({ type: "back" })}
                  accessibilityRole="button"
                  accessibilityLabel="Go back a page"
                  hitSlop={8}
                  style={{ marginLeft: -4 }}
                >
                  <ArrowLeft size={16} color={c.ink2} strokeWidth={1.75} />
                </Pressable>
              ) : null}
              {isDriving ? (
                <AddressField
                  url={tab?.url ?? stream.frame?.url ?? ""}
                  onGo={(url) => stream.input({ type: "goto", url })}
                />
              ) : (
                <>
                  <T v="cap" lines={1} style={{ fontWeight: "600", maxWidth: "45%" }}>
                    {tab?.title || stream.frame?.title || "Browser"}
                  </T>
                  <T v="meta" color={c.ink3} lines={1} style={{ flex: 1 }}>
                    {host(tab?.url ?? stream.frame?.url) || "Waiting for a page"}
                  </T>
                </>
              )}
            </View>
            {shown ? (
              <View
                accessibilityLiveRegion="polite"
                style={{
                  position: "absolute",
                  top: stageTop + 4,
                  alignSelf: "center",
                  paddingHorizontal: 16,
                  paddingVertical: 9,
                  borderRadius: 18,
                  backgroundColor: c.bubble2,
                  boxShadow: "0 16px 48px rgba(0,0,0,0.55)",
                }}
              >
                <T v="label" style={{ fontSize: 14 }}>
                  {shown}
                </T>
              </View>
            ) : null}
            {stream.dialog ? (
              <DialogCard key={stream.dialog.id} dialog={stream.dialog} driving={isDriving} input={stream.input} />
            ) : null}
            <View style={{ position: "absolute", right: 12, bottom: foot + 12 }}>{zoomControl}</View>
            <View
              onLayout={(e) => setControlsHeight(e.nativeEvent.layout.height)}
              style={{
                position: "absolute",
                left: compact ? 8 : 16,
                right: compact ? 8 : 16,
                bottom: insets.bottom + 16,
                gap: 12,
              }}
            >
              {need ? (
                <T v="label" style={{ textAlign: "center", fontSize: 14 }}>
                  {need}
                </T>
              ) : null}
              {isDriving ? (
                <View style={{ flexDirection: "row", alignItems: "center", gap: compact ? 4 : 6 }}>
                  <Key label="Escape" onPress={() => stream.input({ type: "key", key: "Escape" })}>
                    <T v="label" style={{ fontSize: 14 }}>
                      Esc
                    </T>
                  </Key>
                  <Key label="Enter" onPress={() => stream.input({ type: "key", key: "Enter" })}>
                    <CornerDownLeft size={18} color={c.ink} strokeWidth={1.75} />
                  </Key>
                  <View style={{ flex: 1 }} />
                  <Button
                    title="I'm stuck"
                    style={{ paddingHorizontal: compact ? 8 : 12 }}
                    onPress={() => screens.give(false, bot.id, "stuck", view.control)}
                  />
                  <Button
                    primary
                    title="I'm done"
                    accessibilityLabel={`I'm done, give it back to ${name}`}
                    style={{ paddingHorizontal: compact ? 8 : 12 }}
                    icon={compact ? null : <Check size={17} color={c.onInk} strokeWidth={1.75} />}
                    onPress={() => screens.give(false, bot.id, undefined, view.control)}
                  />
                </View>
              ) : (
                <>
                  {need ? null : (
                    <T v="meta" color={c.ink3} style={{ textAlign: "center" }}>
                      Pinch to zoom · Take over to tap and type
                    </T>
                  )}
                  <View style={{ flexDirection: "row", gap: 10 }}>
                    <Fab label="Back to the chat" size={52} onPress={() => screens.show(false)}>
                      <MessageCircle size={22} color={c.ink} strokeWidth={1.75} />
                    </Fab>
                    <Button
                      primary
                      tall
                      title="Take over"
                      icon={<Hand size={18} color={c.onInk} strokeWidth={1.75} />}
                      style={{ flex: 1 }}
                      onPress={() => screens.take(bot.id, view.itemId)}
                    />
                  </View>
                </>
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
            <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: c.need }} />
          ) : (
            <Avatar bot={bot} face={avatarFace(s)} size={18} dot={false} />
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
      <View
        accessibilityLiveRegion="polite"
        style={{
          width: "100%",
          maxWidth: 360,
          padding: 20,
          gap: 10,
          borderRadius: 26,
          backgroundColor: c.bubble2,
          boxShadow: "0 16px 48px rgba(0,0,0,0.55)",
        }}
      >
        <T v="label" style={{ fontWeight: "600" }}>
          {choices.title}
        </T>
        {dialog.message ? <T v="label">{dialog.message}</T> : null}
        {dialog.kind === "prompt" ? (
          <TextInput
            value={text}
            onChangeText={setText}
            editable={driving}
            accessibilityLabel="Your answer"
            style={{ height: 44, paddingHorizontal: 14, borderRadius: 14, color: c.ink, backgroundColor: c.field }}
          />
        ) : null}
        {driving ? (
          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
            {choices.dismiss ? <Button title={choices.dismiss} onPress={() => answer(false)} /> : null}
            <Button primary title={choices.accept} onPress={() => answer(true)} />
          </View>
        ) : (
          <T v="meta" color={c.ink3}>
            Take over to answer it.
          </T>
        )}
      </View>
    </View>
  );
}

function Key({ label, onPress, children }: { label: string; onPress: () => void; children: ReactNode }) {
  return (
    <Fab label={label} onPress={onPress}>
      {children}
    </Fab>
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
  children: (zoomControl: ReactNode) => ReactNode;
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

  const zoomControl = (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel="Zoom"
      style={{
        flexDirection: "row",
        padding: 3,
        borderRadius: 18,
        backgroundColor: VEIL,
        borderWidth: 1,
        borderColor: c.line,
      }}
    >
      {(["Fit", "2×"] as const).map((label) => {
        const on = label === "Fit" ? zoomed === 1 : zoomed > 1;
        return (
          <Pressable
            key={label}
            accessibilityRole="radio"
            accessibilityLabel={label === "Fit" ? "Fit" : "Zoom in"}
            accessibilityState={{ checked: on }}
            onPress={() => {
              feel.toggle();
              const center = { x: box.width / 2, y: box.height / 2 };
              if (label === "Fit") apply(FIT, true);
              else
                apply(
                  zoom.current.scale >= STEP_ZOOM
                    ? zoomAt(zoom.current, Math.min(MAX_ZOOM, zoom.current.scale + 1), center, page, box)
                    : zoomAt(zoom.current, STEP_ZOOM, center, page, box),
                  true,
                );
            }}
            style={{
              height: 32,
              minWidth: 44,
              paddingHorizontal: 10,
              borderRadius: 16,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: on ? c.ink : undefined,
            }}
          >
            <T v="cap" color={on ? c.onInk : c.ink2}>
              {label === "2×" && zoomed > 1 ? `${Math.round(zoomed * 10) / 10}×` : label}
            </T>
          </Pressable>
        );
      })}
    </View>
  );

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
                    borderRadius: full ? 10 : 0,
                    overflow: "hidden",
                    borderWidth: driving && full ? 2 : 0,
                    borderColor: c.need,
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
                {full && !driving && zoomed === 1 ? (
                  <View
                    style={{
                      position: "absolute",
                      left: 8,
                      top: 8,
                      height: 22,
                      paddingHorizontal: 8,
                      borderRadius: 11,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 5,
                      backgroundColor: VEIL,
                    }}
                  >
                    <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: "#e5533d" }} />
                    <T v="cap" style={{ fontSize: 11 }}>
                      Live
                    </T>
                  </View>
                ) : null}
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
      {children(zoomControl)}
    </>
  );
}

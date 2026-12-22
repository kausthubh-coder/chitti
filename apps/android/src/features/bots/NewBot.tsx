import { nameProblem, newBotCommand, ownLook, readyBots } from "@chitti/core/readyBots.logic";
import { router } from "expo-router";
import { X } from "lucide-react-native";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { BackHandler, Pressable, ScrollView, type TextInput, useWindowDimensions, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import Animated, { FadeIn, SlideInDown, useReducedMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useChitti } from "../../lib/store";
import { FONTS, useTheme } from "../../lib/theme";
import { useSave } from "../../lib/useSave";
import { BlobFace } from "../../ui/Avatar";
import { Round, T } from "../../ui/kit";
import { Big, Help, QuietButton } from "../../ui/rows";
import { LookPicker } from "./LookPicker";
import { NameField } from "./NameField";

export function NewBot({ first = false }: { first?: boolean }) {
  const { c } = useTheme();
  const { state } = useChitti();
  const still = useReducedMotion();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { off, busy, problem, setProblem, save } = useSave();
  const [ready] = useState(() => readyBots(state));
  const [look, setLook] = useState(() => ownLook(state));
  const [name, setName] = useState("");
  const [at, setAt] = useState(0);
  const [swipes, setSwipes] = useState(true);
  const [made, setMade] = useState<string | null>(null);
  const reel = useRef<ScrollView>(null);
  const field = useRef<TextInput>(null);
  const picked = ready[at];
  const own = !picked;
  const taken = own && name.trim() ? nameProblem(state, name) : null;
  const waiting = busy || made !== null;
  const arrived = made !== null && state.bots[made] !== undefined;
  useEffect(() => {
    if (!arrived || made === null) return;
    const chat = { pathname: "/b/[id]", params: { id: made } } as const;
    if (first) router.push(chat);
    else router.replace(chat);
  }, [arrived, made, first]);
  useEffect(() => {
    if (!first) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      BackHandler.exitApp();
      return true;
    });
    return () => back.remove();
  }, [first]);
  const show = (index: number) => reel.current?.scrollTo({ x: index * width, animated: !still });
  const settle = (x: number) => {
    const near = Math.round(x / width);
    if (near === at) return;
    setAt(near);
    setProblem(null);
    if (near !== ready.length) field.current?.blur();
  };
  const create = async () => {
    const command = newBotCommand(
      state,
      picked ? { name: picked.id, job: picked.job, look: picked.look } : { name, job: "", look },
    );
    if (await save(command)) setMade(command.id);
  };
  const page = (key: string, children: ReactNode) => (
    <ScrollView
      key={key}
      nestedScrollEnabled
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      style={{ width }}
      contentContainerStyle={{
        flexGrow: 1,
        alignItems: "center",
        justifyContent: "center",
        paddingHorizontal: key === "own" ? 20 : 36,
        paddingVertical: 16,
      }}
    >
      {children}
    </ScrollView>
  );
  const body = (
    <>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: 16,
          paddingTop: first ? insets.top + 28 : 14,
        }}
      >
        {first ? null : (
          <Round label="Close" onPress={() => router.back()}>
            <X size={21} color={c.ink} strokeWidth={2} />
          </Round>
        )}
        <View accessibilityRole="header" style={{ flex: 1 }}>
          <T
            v="sub"
            style={[
              { textAlign: "center" },
              first ? { fontFamily: FONTS.bold, fontSize: 28, lineHeight: 34, letterSpacing: -0.6 } : null,
            ]}
          >
            {first ? "Who do you want first?" : "New bot"}
          </T>
        </View>
        {first ? null : <View style={{ width: 44 }} />}
      </View>
      <ScrollView
        ref={reel}
        horizontal
        pagingEnabled
        scrollEnabled={swipes && !waiting}
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={32}
        onScroll={(event) => settle(event.nativeEvent.contentOffset.x)}
        style={{ flex: 1 }}
      >
        {ready.map((bot, index) =>
          page(
            bot.id,
            <>
              <BlobFace {...bot.look} face={index === at ? "hello" : "resting"} size={188} playful={index === at} />
              <T
                style={{
                  marginTop: 26,
                  marginBottom: 8,
                  fontFamily: FONTS.bold,
                  fontSize: 32,
                  lineHeight: 38,
                  letterSpacing: -0.8,
                }}
              >
                {bot.id}
              </T>
              <T color={c.ink2} style={{ maxWidth: 300, fontSize: 17, lineHeight: 24, textAlign: "center" }}>
                {bot.line}
              </T>
            </>,
          ),
        )}
        {page(
          "own",
          <>
            <BlobFace {...look} face={name.trim() ? "hello" : "thinking"} size={132} playful={own} />
            <NameField
              input={field}
              placeholder="Name your bot"
              value={name}
              maxLength={24}
              onChangeText={(text) => {
                setName(text);
                setProblem(null);
              }}
            />
            <T color={taken ? c.bad : c.ink2} style={{ fontSize: 17, lineHeight: 24, textAlign: "center" }}>
              {taken ?? "Give it a name. It asks you the rest."}
            </T>
            <View
              onTouchStart={() => setSwipes(false)}
              onTouchEnd={() => setSwipes(true)}
              onTouchCancel={() => setSwipes(true)}
              style={{ alignSelf: "stretch", marginTop: 18 }}
            >
              <LookPicker look={look} onPick={setLook} />
            </View>
          </>,
        )}
      </ScrollView>
      <View style={{ gap: 8, paddingHorizontal: 20, paddingTop: 8, paddingBottom: insets.bottom + 12 }}>
        {problem ? <Help bad>{problem}</Help> : null}
        <View
          importantForAccessibility="no-hide-descendants"
          style={{ flexDirection: "row", justifyContent: "center", gap: 8, marginBottom: 12 }}
        >
          {[...ready.map(({ id }) => id), "own"].map((id, index) => (
            <View
              key={id}
              style={{
                width: index === at ? 22 : 8,
                height: 8,
                borderRadius: 4,
                backgroundColor: c.ink,
                opacity: index === at ? 1 : 0.16,
              }}
            />
          ))}
        </View>
        <View style={{ flexDirection: "row" }}>
          <Big
            title={waiting ? "Creating" : own ? "Create" : "Start chat"}
            busy={waiting}
            disabled={off || (own && (!name.trim() || Boolean(taken)))}
            onPress={create}
          />
        </View>
        {ready.length ? (
          <QuietButton
            title={own ? "See the ready-made ones" : "Make your own"}
            disabled={waiting}
            onPress={() => show(own ? 0 : ready.length)}
          />
        ) : null}
      </View>
    </>
  );
  if (first)
    return (
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: c.bg }}>
        {body}
      </KeyboardAvoidingView>
    );
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
      <Animated.View entering={FadeIn.duration(180)} style={{ position: "absolute", inset: 0 }}>
        <Pressable
          style={{ flex: 1, backgroundColor: c.scrim }}
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Close"
        />
      </Animated.View>
      <Animated.View
        entering={still ? undefined : SlideInDown.duration(280)}
        accessibilityViewIsModal
        style={{
          flex: 1,
          marginTop: insets.top + 12,
          borderTopLeftRadius: 30,
          borderTopRightRadius: 30,
          backgroundColor: c.bg,
          overflow: "hidden",
        }}
      >
        {body}
      </Animated.View>
    </KeyboardAvoidingView>
  );
}

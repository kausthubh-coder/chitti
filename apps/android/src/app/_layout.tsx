import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  useFonts,
} from "@expo-google-fonts/inter";
import * as Linking from "expo-linking";
import { router, Stack, useNavigationContainerRef } from "expo-router";
import * as SecureStore from "expo-secure-store";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import * as SystemUI from "expo-system-ui";
import { useEffect, useMemo, useState } from "react";
import { AppState, BackHandler } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ChittiNotifications } from "../../modules/chitti-notifications";
import { CallLayer, RoomForCall } from "../features/call/CallLayer";
import { useOutbox } from "../features/chat/outbox";
import { ConnectToChitti } from "../features/devices/ConnectToChitti";
import { setupNotifications } from "../features/notifications/notifications";
import { useScreenPip } from "../features/screen/useScreenPip";
import { feel } from "../lib/haptics";
import { useChatLinks } from "../lib/openChat";
import { needsDeviceLogin, useClient, useMacRoute } from "../lib/store";
import { type ThemeChoice, ThemeChoiceContext, useTheme } from "../lib/theme";
import { CatchBroken } from "../ui/Broken";
import { stirFaces } from "../ui/liveFace";
import { TypingBar } from "../ui/TypingBar";

SplashScreen.preventAutoHideAsync().catch(() => {});

const OVER = {
  presentation: "transparentModal",
  animation: "fade",
  contentStyle: { backgroundColor: "transparent" },
} as const;

function Shell() {
  const { c, dark } = useTheme();
  const client = useClient();
  const { server, joined } = useMacRoute();
  const pip = useScreenPip();
  const needsLogin = needsDeviceLogin();
  const root = useNavigationContainerRef();
  useOutbox();
  useChatLinks();
  useEffect(() => {
    SystemUI.setBackgroundColorAsync(c.bg).catch(() => {});
  }, [c.bg]);
  useEffect(() => {
    if (!server || needsLogin) return;
    const setup = new AbortController();
    let off: (() => void) | undefined;
    setupNotifications(client, server, setup.signal).then((cleanup) => {
      if (setup.signal.aborted) cleanup?.();
      else off = cleanup;
    });
    return () => {
      setup.abort();
      off?.();
    };
  }, [client, needsLogin, server]);
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      feel.toggle();
      if (root.isReady() && !router.canGoBack()) router.dismissTo("/");
      return false;
    });
    return () => sub.remove();
  }, [root]);
  useEffect(() => {
    if (needsLogin) return;
    const check = () => {
      const text = ChittiNotifications?.takeSharedText();
      if (text) router.push({ pathname: "/share", params: { text } });
    };
    check();
    const sub = AppState.addEventListener("change", (s) => s === "active" && check());
    const link = Linking.addEventListener("url", check);
    return () => {
      sub.remove();
      link.remove();
    };
  }, [needsLogin]);
  if (needsLogin || joined)
    return (
      <>
        <StatusBar style={dark ? "light" : "dark"} />
        <ConnectToChitti />
      </>
    );
  return (
    <>
      <StatusBar style={dark ? "light" : "dark"} />
      <RoomForCall off={!!pip?.active}>
        <Stack
          screenLayout={({ children }) => <CatchBroken>{children}</CatchBroken>}
          screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg }, animation: "ios_from_right" }}
        >
          <Stack.Screen name="index" options={{ animation: "none" }} />
          <Stack.Screen name="b/[id]" dangerouslySingular />
          <Stack.Screen name="card/[bot]/[item]" options={OVER} />
          <Stack.Screen name="new" options={OVER} />
          <Stack.Screen name="screen/[id]" options={{ animation: "fade" }} />
          <Stack.Screen name="file/[bot]" options={OVER} />
          <Stack.Screen name="share" options={OVER} />
          <Stack.Screen name="call" options={{ animation: "fade_from_bottom" }} />
        </Stack>
      </RoomForCall>
      <TypingBar />
      {pip?.active ? null : <CallLayer />}
    </>
  );
}

export default function Layout() {
  const [loaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
  });
  const [choice, setChoiceState] = useState<ThemeChoice>(
    () => (SecureStore.getItem("chitti-theme") as ThemeChoice | null) ?? "light",
  );
  const theme = useMemo(
    () => ({
      choice,
      setChoice: (next: ThemeChoice) => {
        SecureStore.setItem("chitti-theme", next);
        setChoiceState(next);
      },
    }),
    [choice],
  );
  useEffect(() => {
    if (loaded || fontError) SplashScreen.hideAsync().catch(() => {});
  }, [loaded, fontError]);
  if (!loaded && !fontError) return null;
  return (
    <GestureHandlerRootView style={{ flex: 1 }} onTouchStart={stirFaces}>
      <KeyboardProvider>
        <SafeAreaProvider>
          <ThemeChoiceContext.Provider value={theme}>
            <CatchBroken>
              <Shell />
            </CatchBroken>
          </ThemeChoiceContext.Provider>
        </SafeAreaProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}

import { savedBubbles } from "@chitti/core/glass.logic";
import {
  Figtree_400Regular,
  Figtree_500Medium,
  Figtree_600SemiBold,
  Figtree_700Bold,
  useFonts,
} from "@expo-google-fonts/figtree";
import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold } from "@expo-google-fonts/inter";
import * as Linking from "expo-linking";
import { router, Stack } from "expo-router";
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
import { CallOverlay, ReserveReturnBar } from "../features/call/CallViews";
import { ConnectToChitti } from "../features/devices/ConnectToChitti";
import { setupNotifications } from "../features/notifications/notifications";
import { useScreenPip } from "../features/screen/useScreenPip";
import { feel } from "../lib/haptics";
import { needsDeviceLogin, useClient, useMacRoute } from "../lib/store";
import { GlassContext, type ThemeChoice, ThemeChoiceContext, useTheme } from "../lib/theme";

SplashScreen.preventAutoHideAsync().catch(() => {});

function Shell() {
  const { c, dark } = useTheme();
  const client = useClient();
  const { server, joined } = useMacRoute();
  const pip = useScreenPip();
  const needsLogin = needsDeviceLogin();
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
      return false;
    });
    return () => sub.remove();
  }, []);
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
      <ReserveReturnBar off={!!pip?.active}>
        <Stack
          screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg }, animation: "ios_from_right" }}
        >
          <Stack.Screen name="(tabs)" options={{ animation: "none" }} />
          <Stack.Screen name="add-login" options={{ presentation: "transparentModal", animation: "fade" }} />
          <Stack.Screen name="connect-one-password" options={{ presentation: "transparentModal", animation: "fade" }} />
          <Stack.Screen name="elevenlabs-key" options={{ presentation: "transparentModal", animation: "fade" }} />
          <Stack.Screen name="add-connection" options={{ presentation: "transparentModal", animation: "fade" }} />
          <Stack.Screen name="card/[bot]/[item]" options={{ presentation: "transparentModal", animation: "fade" }} />
          <Stack.Screen name="new" options={{ presentation: "transparentModal", animation: "fade" }} />
          <Stack.Screen name="search" options={{ presentation: "transparentModal", animation: "fade" }} />
          <Stack.Screen name="details/[id]" options={{ presentation: "transparentModal", animation: "fade" }} />
          <Stack.Screen name="screen/[id]" options={{ animation: "fade" }} />
          <Stack.Screen name="file/[bot]" options={{ animation: "fade_from_bottom" }} />
          <Stack.Screen name="share" options={{ presentation: "transparentModal", animation: "fade" }} />
          <Stack.Screen name="call" options={{ animation: "fade_from_bottom" }} />
        </Stack>
      </ReserveReturnBar>
      {pip?.active ? null : <CallOverlay />}
    </>
  );
}

export default function Layout() {
  const [loaded, fontError] = useFonts({
    Figtree_400Regular,
    Figtree_500Medium,
    Figtree_600SemiBold,
    Figtree_700Bold,
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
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
  const [bubbles, setBubblesState] = useState(() => savedBubbles(SecureStore.getItem("chitti-glass")));
  const glass = useMemo(
    () => ({
      bubbles,
      setBubbles: (on: boolean) => {
        SecureStore.setItem("chitti-glass", on ? "bubble" : "off");
        setBubblesState(on);
      },
    }),
    [bubbles],
  );
  useEffect(() => {
    if (loaded || fontError) SplashScreen.hideAsync().catch(() => {});
  }, [loaded, fontError]);
  if (!loaded && !fontError) return null;
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <KeyboardProvider>
        <SafeAreaProvider>
          <ThemeChoiceContext.Provider value={theme}>
            <GlassContext.Provider value={glass}>
              <Shell />
            </GlassContext.Provider>
          </ThemeChoiceContext.Provider>
        </SafeAreaProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}

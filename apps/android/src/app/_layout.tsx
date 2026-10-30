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
import { CallOverlay } from "../features/call/CallViews";
import { setupNotifications } from "../features/notifications/notifications";
import { feel } from "../lib/haptics";
import { getServer, serverChosen, useClient } from "../lib/store";
import { type GlassChoice, GlassContext, type ThemeChoice, ThemeChoiceContext, useTheme } from "../lib/theme";

SplashScreen.preventAutoHideAsync().catch(() => {});

function Shell() {
  const { c, dark } = useTheme();
  const client = useClient();
  useEffect(() => {
    SystemUI.setBackgroundColorAsync(c.bg).catch(() => {});
  }, [c.bg]);
  useEffect(() => {
    if (!serverChosen()) return;
    let off: (() => void) | undefined;
    setupNotifications(client, getServer()).then((f) => {
      off = f;
    });
    return () => off?.();
  }, [client]);
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      feel.toggle();
      return false;
    });
    return () => sub.remove();
  }, []);
  useEffect(() => {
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
  }, []);
  return (
    <>
      <StatusBar style={dark ? "light" : "dark"} />
      <Stack
        screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg }, animation: "ios_from_right" }}
      >
        <Stack.Screen name="index" options={{ animation: "none" }} />
        <Stack.Screen name="sign-in/[bot]/[item]" options={{ presentation: "transparentModal", animation: "fade" }} />
        <Stack.Screen name="add-login" options={{ presentation: "transparentModal", animation: "fade" }} />
        <Stack.Screen name="card/[bot]/[item]" options={{ presentation: "transparentModal", animation: "fade" }} />
        <Stack.Screen name="new" options={{ presentation: "transparentModal", animation: "fade" }} />
        <Stack.Screen name="search" options={{ presentation: "transparentModal", animation: "fade" }} />
        <Stack.Screen name="details/[id]" options={{ presentation: "transparentModal", animation: "fade" }} />
        <Stack.Screen name="screen/[id]" options={{ animation: "fade" }} />
        <Stack.Screen name="share" options={{ presentation: "transparentModal", animation: "fade" }} />
        <Stack.Screen name="call" options={{ animation: "fade_from_bottom" }} />
      </Stack>
      <CallOverlay />
    </>
  );
}

export default function Layout() {
  const [loaded] = useFonts({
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
  const [glassChoice, setGlassChoice] = useState<GlassChoice>(() => {
    const saved = SecureStore.getItem("chitti-glass");
    return saved === "critly" || saved === "plain" ? saved : "off";
  });
  const glass = useMemo(
    () => ({
      choice: glassChoice,
      setChoice: (next: GlassChoice) => {
        SecureStore.setItem("chitti-glass", next);
        setGlassChoice(next);
      },
    }),
    [glassChoice],
  );
  useEffect(() => {
    if (loaded) SplashScreen.hideAsync().catch(() => {});
  }, [loaded]);
  if (!loaded) return null;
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

import type { PhoneExit } from "@chitti/core/protocol";
import * as SplashScreen from "expo-splash-screen";
import { Component, type ReactNode } from "react";
import { View } from "react-native";
import appConfig from "../../app.json";
import { fetchChitti } from "../lib/store";
import { useTheme } from "../lib/theme";
import { scriptFrames } from "./broken.logic";
import { Button, T } from "./kit";

function tellTheMac(error: unknown) {
  const exit: PhoneExit = {
    reason: "broken-screen",
    at: Date.now(),
    version: appConfig.expo.version,
    open: true,
    stack: scriptFrames(error),
  };
  fetchChitti("/api/phone/exits", {
    method: "POST",
    headers: { "content-type": "application/json", "x-chitti": "1" },
    body: JSON.stringify({ exits: [exit] }),
  }).catch(() => {});
}

function SomethingBroke({ onReload }: { onReload: () => void }) {
  const { c } = useTheme();
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 14, backgroundColor: c.bg }}>
      <T v="sub">Something broke</T>
      <Button title="Reload" onPress={onReload} />
    </View>
  );
}

export class CatchBroken extends Component<{ children: ReactNode }, { broke: boolean }> {
  state = { broke: false };
  static getDerivedStateFromError = () => ({ broke: true });
  componentDidCatch(error: unknown) {
    SplashScreen.hideAsync().catch(() => {});
    tellTheMac(error);
  }
  render() {
    return this.state.broke ? <SomethingBroke onReload={() => this.setState({ broke: false })} /> : this.props.children;
  }
}

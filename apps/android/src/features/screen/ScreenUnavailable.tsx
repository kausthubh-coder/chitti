import { router } from "expo-router";
import { ChevronLeft } from "lucide-react-native";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useChitti } from "../../lib/store";
import { ThemeChoiceContext, useTheme } from "../../lib/theme";
import { Avatar } from "../../ui/Avatar";
import { Button, Fab, T } from "../../ui/kit";

const DARK = { choice: "dark" as const, setChoice: () => {} };

function Unavailable({ botId, onRetry }: { botId: string; onRetry: () => void }) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { state } = useChitti();
  const bot = state.bots[botId]?.bot;
  const leave = () => (router.canGoBack() ? router.back() : router.replace("/"));
  return (
    <View style={{ flex: 1, backgroundColor: "#141210" }}>
      <View style={{ paddingTop: insets.top + 8, paddingHorizontal: 12 }}>
        <Fab label="Back" onPress={leave}>
          <ChevronLeft size={22} color={c.ink} strokeWidth={1.75} />
        </Fab>
      </View>
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 32, gap: 14 }}>
        {bot ? <Avatar bot={bot} face="resting" size={56} dot={false} /> : null}
        <View style={{ gap: 6, alignItems: "center" }}>
          <T v="title" style={{ textAlign: "center" }}>
            Couldn't open the screen
          </T>
          <T color={c.ink2} style={{ textAlign: "center" }}>
            {bot ? `${bot.name}'s screen didn't load.` : "The screen didn't load."} Check your connection, then try
            again.
          </T>
        </View>
      </View>
      <View style={{ paddingHorizontal: 20, paddingBottom: Math.max(insets.bottom, 16) + 8, gap: 4 }}>
        <Button tall primary title="Try again" onPress={onRetry} />
        <Button tall title="Go back" onPress={leave} style={{ backgroundColor: "transparent", borderWidth: 0 }} />
      </View>
    </View>
  );
}

export function ScreenUnavailable(props: { botId: string; onRetry: () => void }) {
  return (
    <ThemeChoiceContext.Provider value={DARK}>
      <Unavailable {...props} />
    </ThemeChoiceContext.Provider>
  );
}

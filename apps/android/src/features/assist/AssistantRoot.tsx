import { AssistResult, BotId, type Command } from "@chitti/core/protocol";
import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  useFonts,
} from "@expo-google-fonts/inter";
import { randomUUID } from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import { useEffect, useState } from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ChittiNotifications } from "../../../modules/chitti-notifications";
import { fetchChitti, getClient, getServer, needsDeviceLogin, useChitti } from "../../lib/store";
import { type ThemeChoice, ThemeChoiceContext } from "../../lib/theme";
import { CatchBroken } from "../../ui/Broken";
import { notificationDeviceId, registerThisPhone } from "../notifications/notifications";
import { AssistantSheet } from "./AssistantSheet";
import { prepareAssistContext } from "./assist.logic";
import { lastAssistantBot } from "./lastBot";

export function AssistantRoot() {
  useFonts({ Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold });
  const [choice] = useState(() => (SecureStore.getItem("chitti-theme") as ThemeChoice | null) ?? "light");
  const [capture, setCapture] = useState<{ id: string; hasScreenshot: boolean }>();
  const [result, setResult] = useState<AssistResult>();
  const [error, setError] = useState<string>();
  const { state, status } = useChitti();
  const [phoneId] = useState(() => notificationDeviceId(getServer()));
  const phoneKnown = !!phoneId && !!state.devices[phoneId];

  useEffect(() => {
    if (status === "online" && phoneKnown && !needsDeviceLogin()) registerThisPhone(getClient(), getServer());
  }, [status, phoneKnown]);
  useEffect(() => ChittiNotifications?.chooseLook(choice), [choice]);
  useEffect(() => {
    const native = ChittiNotifications;
    const request = native?.takeAssistRequest();
    if (!request) {
      setError("Open the assistant again to try this screen.");
      return;
    }
    const context = prepareAssistContext(request.screen);
    setCapture({ id: request.id, hasScreenshot: !!context && request.hasScreenshot });
    if (!context) native?.discardAssistRequest(request.id);
    const abort = new AbortController();
    const last = BotId.safeParse(lastAssistantBot());
    const command: Command = { type: "assist.context", context, lastBotId: last.data };
    if (needsDeviceLogin()) setError("Connect this phone in Chitti to use the assistant.");
    else {
      if (!context) setResult({ botId: null, context: null, cards: [] });
      void (async () => {
        try {
          const response = await fetchChitti("/api/commands", {
            method: "POST",
            headers: { "content-type": "application/json", "x-chitti": "1" },
            body: JSON.stringify({ commandId: randomUUID(), command }),
            signal: abort.signal,
          });
          if (!response.ok) throw Error();
          const next = AssistResult.parse((await response.json()).assist);
          if (!abort.signal.aborted) setResult(next);
        } catch {
          if (!abort.signal.aborted && (context || !getClient().getSnapshot().hasState))
            setError("Couldn't reach Chitti.");
        }
      })();
    }
    return () => {
      abort.abort();
      native?.discardAssistRequest(request.id);
    };
  }, []);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ThemeChoiceContext.Provider value={{ choice, setChoice: () => {} }}>
          <CatchBroken>
            <AssistantSheet
              requestId={capture?.id}
              captureId={capture?.hasScreenshot ? capture.id : undefined}
              result={result}
              error={error}
            />
          </CatchBroken>
        </ThemeChoiceContext.Provider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

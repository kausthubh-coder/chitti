import { AssistResult, BotId, type Command } from "@chitti/core/protocol";
import { randomUUID } from "expo-crypto";
import { router, usePathname } from "expo-router";
import { useEffect, useState } from "react";
import { AppState, Button, Modal, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ChittiNotifications } from "../../../modules/chitti-notifications";
import { fetchChitti, getServer, useChitti, useClient } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { calls, onCall, useCall } from "../call/callStore";
import { prepareAssistContext } from "./assist.logic";
import { lastAssistantBot } from "./lastBot";

type Preview = { id: string; result?: AssistResult; error?: string };

export function AssistantPreview({ needsLogin }: { needsLogin: boolean }) {
  const { c } = useTheme();
  const client = useClient();
  const server = getServer();
  const { state } = useChitti();
  const call = useCall();
  const path = usePathname();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [remember, setRemember] = useState<string | null>(null);
  const selected = preview?.result?.botId;
  const bot = selected ? state.bots[selected]?.bot : undefined;

  useEffect(() => {
    const native = ChittiNotifications;
    if (!native) return;
    let active: { id: string; request: AbortController } | undefined;
    const clear = () => {
      if (active) {
        active.request.abort();
        native.discardAssistRequest(active.id);
        active = undefined;
      }
      setPreview(null);
    };
    const check = () => {
      if (AppState.currentState !== "active") return;
      const capture = native.takeAssistRequest();
      if (!capture) return;
      clear();
      if (needsLogin) {
        native.discardAssistRequest(capture.id);
        return;
      }
      const { id } = capture;
      const context = prepareAssistContext(capture.screen);
      if (!context) native.discardAssistRequest(id);
      const last = BotId.safeParse(lastAssistantBot());
      const command: Command = { type: "assist.context", context, lastBotId: last.data };
      const request = new AbortController();
      active = { id, request };
      setRemember(null);
      setPreview({ id });
      void (async () => {
        try {
          if (!server) throw Error();
          const response = await fetchChitti("/api/commands", {
            method: "POST",
            headers: { "content-type": "application/json", "x-chitti": "1" },
            body: JSON.stringify({ commandId: randomUUID(), command }),
            signal: request.signal,
          });
          if (!response.ok) throw Error();
          const result = AssistResult.parse((await response.json()).assist);
          if (!request.signal.aborted) setPreview((current) => (current?.id === id ? { id, result } : current));
        } catch {
          if (!request.signal.aborted)
            setPreview((current) => (current?.id === id ? { id, error: "Couldn't reach Chitti." } : current));
        }
      })();
    };
    const appState = AppState.addEventListener("change", (state) => (state === "active" ? check() : clear()));
    check();
    return () => {
      appState.remove();
      clear();
    };
  }, [server, needsLogin]);

  function dismiss() {
    if (preview) ChittiNotifications?.discardAssistRequest(preview.id);
    setPreview(null);
  }

  if (!preview || needsLogin) return null;
  const { result, error } = preview;
  return (
    <Modal onRequestClose={dismiss} statusBarTranslucent={false}>
      <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
        <ScrollView contentContainerStyle={{ padding: 20, gap: 14 }}>
          <Text style={{ color: c.ink, fontSize: 24 }}>Chitti assistant</Text>
          {error ? <Text style={{ color: c.ink }}>{error}</Text> : null}
          {!result && !error ? <Text style={{ color: c.ink }}>Getting suggestions…</Text> : null}
          {result ? (
            <>
              <Text style={{ color: c.ink }}>Bot: {bot?.name ?? result.botId ?? "None selected"}</Text>
              {result.context ? (
                <>
                  <Text style={{ color: c.ink }}>{result.context.title ?? result.context.package}</Text>
                  {result.context.url ? <Text style={{ color: c.ink }}>{result.context.url}</Text> : null}
                  <Text style={{ color: c.ink }}>{result.context.text}</Text>
                </>
              ) : (
                <Text style={{ color: c.ink }}>Nothing shared from this screen</Text>
              )}
              {result.cards.map((card) => (
                <View key={card.kind} style={{ gap: 4 }}>
                  <Text style={{ color: c.ink, fontWeight: "bold" }}>{card.label}</Text>
                  <Text style={{ color: c.ink }}>{card.detail}</Text>
                  {card.kind === "remember" && result.botId ? (
                    <Button
                      title={remember === "Saved" ? "Saved" : "Remember"}
                      disabled={remember === "Saved" || remember === "Saving…"}
                      onPress={async () => {
                        const scope = result.botId;
                        if (!scope) return;
                        setRemember("Saving…");
                        const receipt = await client.send({
                          type: "fact.add",
                          scope,
                          text: card.detail,
                          source: result.context?.url?.slice(0, 80) ?? "Android assistant",
                        });
                        setRemember(receipt.ok ? "Saved" : receipt.error);
                      }}
                    />
                  ) : null}
                </View>
              ))}
              {remember && remember !== "Saved" ? <Text style={{ color: c.ink }}>{remember}</Text> : null}
              {bot ? (
                <Button
                  title={onCall(call) ? "Open call" : `Call ${bot.name ?? bot.id}`}
                  onPress={() => {
                    const active = onCall(call);
                    const callBotId = active ? call.botId : bot.id;
                    dismiss();
                    if (callBotId && path !== `/b/${callBotId}`) router.push(`/b/${callBotId}`);
                    if (active) calls.show(true, { animateOpen: false });
                    else void calls.start(bot, { animateOpen: false });
                  }}
                />
              ) : null}
            </>
          ) : null}
          <Button title="Close" onPress={dismiss} />
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

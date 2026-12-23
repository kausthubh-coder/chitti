import { useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { confirmWithFingerprint } from "../../../features/chat/cardParts";
import { backToChat } from "../../../lib/openChat";
import { getClient, useChitti } from "../../../lib/store";
import { useTheme } from "../../../lib/theme";
import { Button, T } from "../../../ui/kit";

export default function Approve() {
  const { bot, item } = useLocalSearchParams<{ bot: string; item: string }>();
  const { c } = useTheme();
  const { state, status, hasState } = useChitti();
  const [result, setResult] = useState<string | null>(null);
  const card = state.bots[bot]?.items.find((i) => i.id === item);
  useEffect(() => {
    if (status !== "online" || !hasState || result) return;
    if (card?.kind !== "card" || card.answer) {
      backToChat(bot);
      return;
    }
    const title = card.card.type === "approval" ? card.card.title : "Approve";
    (async () => {
      if (!(await confirmWithFingerprint(title))) {
        setResult("Not approved: the fingerprint check didn't pass.");
        return;
      }
      const receipt = await getClient().send({
        type: "card.answer",
        botId: bot,
        itemId: item,
        answer: { type: "approve" },
      });
      if (receipt.ok) backToChat(bot);
      else setResult(receipt.error);
    })();
  }, [status, hasState, card, bot, item, result]);
  return (
    <View
      style={{ flex: 1, backgroundColor: c.bg, alignItems: "center", justifyContent: "center", gap: 16, padding: 24 }}
    >
      {result ? (
        <>
          <T style={{ textAlign: "center" }}>{result}</T>
          <Button title={`Open ${bot}`} onPress={() => backToChat(bot)} />
        </>
      ) : (
        <ActivityIndicator color={c.ink3} />
      )}
    </View>
  );
}

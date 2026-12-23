import { avatarFace } from "@chitti/core/avatar.logic";
import { botName } from "@chitti/core/bots.logic";
import { useLocalSearchParams } from "expo-router";
import { Pressable } from "react-native";
import { drafts } from "../features/chat/drafts";
import { useOrderedBots } from "../lib/bots";
import { backToChat } from "../lib/openChat";
import { useChitti } from "../lib/store";
import { useTheme } from "../lib/theme";
import { Avatar } from "../ui/Avatar";
import { T } from "../ui/kit";
import { Sheet } from "../ui/Sheet";

export default function Share() {
  const { text } = useLocalSearchParams<{ text: string }>();
  const { c } = useTheme();
  const { state } = useChitti();
  const bots = useOrderedBots(state);
  return (
    <Sheet>
      <T v="title">Send to which bot?</T>
      <T color={c.ink3} lines={3}>
        {text}
      </T>
      {bots.map((b) => (
        <Pressable
          key={b.id}
          onPress={() => {
            drafts.write(b.state.bot, { text: text ?? "" });
            backToChat(b.id);
          }}
          style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56 }}
          accessibilityRole="button"
        >
          <Avatar bot={b.state.bot} face={avatarFace(b.state, b)} size={36} />
          <T v="sub">{botName(b.state.bot)}</T>
        </Pressable>
      ))}
    </Sheet>
  );
}

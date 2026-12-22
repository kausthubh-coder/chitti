import { avatarFace } from "@chitti/core/avatar.logic";
import { botName } from "@chitti/core/bots.logic";
import { waitingBots } from "@chitti/core/chatRows.logic";
import { ChevronRight } from "lucide-react-native";
import { Pressable, View } from "react-native";
import { ListCard, OpenCard } from "../features/chat/Card";
import { useOpenChat } from "../lib/openChat";
import { useChitti } from "../lib/store";
import { useTheme } from "../lib/theme";
import { Avatar } from "../ui/Avatar";
import { T } from "../ui/kit";
import { Page } from "../ui/Page";

export default function NeedsYou() {
  const { c } = useTheme();
  const { state } = useChitti();
  const openChat = useOpenChat();
  const bots = waitingBots(state);
  return (
    <Page title="Needs you">
      {bots.map(({ s, asks }) => (
        <View key={s.bot.id} style={{ gap: 6 }}>
          <Pressable
            onPress={() => openChat(s.bot.id)}
            accessibilityRole="button"
            accessibilityLabel={`Open ${botName(s.bot)}`}
            style={{ alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44 }}
          >
            <Avatar bot={s.bot} face={avatarFace(s)} size={28} />
            <T v="label" lines={1}>
              {botName(s.bot)}
            </T>
            <ChevronRight size={16} color={c.ink3} strokeWidth={1.75} />
          </Pressable>
          {asks.map(({ id, key, cards }) =>
            key ? <ListCard key={id} ask={{ id, key, cards }} /> : <OpenCard key={id} card={cards[0]!} />,
          )}
        </View>
      ))}
      {bots.length ? null : <T color={c.ink3}>Nothing needs you right now.</T>}
    </Page>
  );
}

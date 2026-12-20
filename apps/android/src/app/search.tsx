import { avatarFace } from "@chitti/core/avatar.logic";
import { openCard } from "@chitti/core/state.logic";
import { router } from "expo-router";
import { Search as SearchIcon } from "lucide-react-native";
import { useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import { Sheet } from "../features/sheet/Sheet";
import { useOrderedBots } from "../lib/bots";
import { useChitti } from "../lib/store";
import { TYPE, useTheme } from "../lib/theme";
import { Avatar } from "../ui/Avatar";
import { T } from "../ui/kit";

export default function Search() {
  const { c } = useTheme();
  const { state } = useChitti();
  const bots = useOrderedBots(state);
  const [q, setQ] = useState("");
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const entries = bots.flatMap((b) => {
    const card = openCard(b.state);
    const list = [];
    if (card)
      list.push({
        key: `${b.id}-card`,
        b,
        label:
          card.card.type === "approval"
            ? `Approve: ${card.card.title}`
            : card.card.type === "question"
              ? `Answer: ${card.card.prompt}`
              : card.card.type === "dynamic"
                ? `Answer: ${card.card.title}`
                : `Help: ${b.line}`,
        meta: b.id,
      });
    list.push({ key: b.id, b, label: b.id, meta: b.line });
    return list;
  });
  const shown = entries
    .filter((e) => {
      const hay = `${e.label} ${e.meta} ${e.b.state.bot.about}`.toLowerCase().split(/[\s,:;!?()]+/);
      return words.every((w) => hay.some((h) => h.startsWith(w)));
    })
    .slice(0, 8);
  return (
    <Sheet top>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          height: 58,
          paddingHorizontal: 20,
          borderBottomWidth: 1,
          borderBottomColor: c.line,
        }}
      >
        <SearchIcon size={19} color={c.ink3} />
        <TextInput
          value={q}
          onChangeText={setQ}
          autoFocus
          placeholder="Search bots, or what needs you"
          placeholderTextColor={c.ink3}
          style={[TYPE.body, { flex: 1, color: c.ink, fontSize: 17 }]}
          accessibilityLabel="Search"
        />
      </View>
      {shown.map((e) => (
        <Pressable
          key={e.key}
          onPress={() => router.replace(`/b/${e.b.id}`)}
          android_ripple={{ color: c.select }}
          style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 52, paddingHorizontal: 20 }}
        >
          <Avatar bot={e.b.state.bot} face={avatarFace(e.b.state, e.b)} size={26} dot={false} />
          <T style={{ flex: 1, fontSize: 15 }} lines={1}>
            {e.label}
          </T>
          <T v="meta" color={c.ink3} lines={1} style={{ maxWidth: "40%" }}>
            {e.meta}
          </T>
        </Pressable>
      ))}
      {!shown.length ? (
        <T color={c.ink3} style={{ padding: 20 }}>
          Nothing matches “{q}”.
        </T>
      ) : null}
    </Sheet>
  );
}

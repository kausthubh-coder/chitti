import { hostedThreadLink, type ThreadRef, threadTextParts, threadTitle } from "@chitti/core/t3Links.logic";
import { router } from "expo-router";
import { Linking, Text } from "react-native";
import { useFromChitti } from "../../lib/store";
import { FONTS } from "../../lib/theme";

function ThreadName({ thread }: { thread: ThreadRef }) {
  const followed = useFromChitti(({ state }) => {
    const known = state.t3Threads[thread.id];
    return known && { botId: known.botId, title: known.title };
  });
  const { machine } = thread;
  const open = followed
    ? () => router.push({ pathname: "/thread/[bot]/[id]", params: { bot: followed.botId, id: thread.id } })
    : machine
      ? () => void Linking.openURL(hostedThreadLink(machine, thread.id))
      : undefined;
  return (
    <Text
      style={{ textDecorationLine: open ? "underline" : "none", fontFamily: FONTS.semibold }}
      onPress={open}
      accessibilityRole={open ? "link" : undefined}
    >
      {followed?.title ?? threadTitle(thread)}
    </Text>
  );
}

export function ThreadText({ text }: { text: string }) {
  return threadTextParts(text).map((part, i) =>
    "thread" in part ? <ThreadName key={i} thread={part.thread} /> : part.text,
  );
}

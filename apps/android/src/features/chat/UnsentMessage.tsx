import { LATE_AFTER_MS, unsentLine } from "@chitti/core/chat.logic";
import { HUMAN } from "@chitti/core/protocol";
import { useEffect, useState } from "react";
import { Pressable, useWindowDimensions, View } from "react-native";
import { useChitti } from "../../lib/store";
import { bubbleWidth, FONTS, useTheme } from "../../lib/theme";
import { T } from "../../ui/kit";
import { Bubble, QuoteLine } from "./Message";
import { deleteUnsent, resend, useSendingNote } from "./outbox";
import type { Unanswered } from "./outbox.logic";

export function UnsentMessage({ row }: { row: Unanswered }) {
  const { c } = useTheme();
  const { width } = useWindowDimensions();
  const { status } = useChitti();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), LATE_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  const line = useSendingNote(row.id) ?? unsentLine(row, slow || status !== "online");
  const action = (label: string, onPress: () => void) => (
    <Pressable onPress={onPress} accessibilityRole="button" hitSlop={{ top: 14, bottom: 14, left: 6, right: 6 }}>
      <T v="msgMeta" color={c.ink2} style={{ fontFamily: FONTS.semibold }}>
        {label}
      </T>
    </Pressable>
  );
  return (
    <View style={{ alignItems: "flex-end", marginTop: 4 }}>
      {row.replyTo ? <QuoteLine quote={row.replyTo} by={HUMAN} present={false} /> : null}
      <View style={{ maxWidth: bubbleWidth(width) }}>
        <Bubble
          last
          item={{
            kind: "user",
            id: row.id,
            botId: row.botId,
            at: 0,
            text: row.text,
            attachments: row.paths.map((path) => ({ path })),
            ...(row.voiceNote ? { voiceNote: row.voiceNote } : {}),
            ...(row.part ? { part: { ...row.part, title: "", file: "" } } : {}),
          }}
        />
      </View>
      {line ? (
        <View
          accessibilityLiveRegion="polite"
          style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 12, margin: 4 }}
        >
          <T v="msgMeta" color={c.ink3}>
            {line}
          </T>
          {row.status === "rejected" ? action("Resend", () => resend(row.id)) : null}
          {action("Delete", () => deleteUnsent(row.id))}
        </View>
      ) : null}
    </View>
  );
}

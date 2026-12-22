import { fileType } from "@chitti/core/files.logic";
import { blocks, columnFloors, columnWidths, type Inline, pageOf } from "@chitti/core/markdown.logic";
import { FileText } from "lucide-react-native";
import { createContext, useContext } from "react";
import { Linking, Pressable, ScrollView, Text, type TextStyle, useWindowDimensions, View } from "react-native";
import { openFile } from "../features/files/files";
import { getServer } from "../lib/store";
import { BUBBLE_PADDING, bubbleWidth, FONTS, MSG_FONTS, TYPE, useTheme } from "../lib/theme";

const FITTED_COLUMNS = 4;
const BotContext = createContext<string | null>(null);
const TypeContext = createContext<{ body: TextStyle; bold: string; room?: number }>({
  body: TYPE.body,
  bold: FONTS.semibold,
});

function open(href: string, botId: string | null) {
  const page = pageOf(href);
  if (href.startsWith("/")) return Linking.openURL(`${getServer().replace(/\/$/, "")}${href}`);
  if (!page) return Linking.openURL(href);
  if (botId) openFile(botId, page);
}

function Inlines({ parts, color }: { parts: Inline[]; color: string }) {
  const { c } = useTheme();
  const botId = useContext(BotContext);
  const { bold } = useContext(TypeContext);
  return parts.map((p, i) => {
    if (p.t === "b")
      return (
        <Text key={i} style={{ fontFamily: bold }}>
          <Inlines parts={p.c} color={color} />
        </Text>
      );
    if (p.t === "i")
      return (
        <Text key={i} style={{ fontStyle: "italic" }}>
          <Inlines parts={p.c} color={color} />
        </Text>
      );
    if (p.t === "s")
      return (
        <Text key={i} style={{ textDecorationLine: "line-through" }}>
          <Inlines parts={p.c} color={color} />
        </Text>
      );
    if (p.t === "code")
      return (
        <Text key={i} style={{ fontFamily: "monospace", fontSize: 14, backgroundColor: c.bubble2 }}>
          {p.v}
        </Text>
      );
    if (p.t === "link")
      return (
        <Text key={i} style={{ textDecorationLine: "underline", color }} onPress={() => open(p.href, botId)}>
          {p.v}
        </Text>
      );
    return <Text key={i}>{p.v}</Text>;
  });
}

function Lines({ lines, color }: { lines: Inline[][]; color: string }) {
  return lines.map((line, j) => (
    <Text key={j}>
      {j > 0 ? "\n" : ""}
      <Inlines parts={line} color={color} />
    </Text>
  ));
}

export function Markdown({
  text,
  color,
  botId = null,
  chat = false,
}: {
  text: string;
  color: string;
  botId?: string | null;
  chat?: boolean;
}) {
  const { width } = useWindowDimensions();
  return (
    <BotContext.Provider value={botId}>
      <TypeContext.Provider
        value={
          chat
            ? { body: TYPE.msg, bold: MSG_FONTS.semibold, room: bubbleWidth(width) - 2 * BUBBLE_PADDING }
            : { body: TYPE.body, bold: FONTS.semibold }
        }
      >
        <Blocks text={text} color={color} />
      </TypeContext.Provider>
    </BotContext.Provider>
  );
}

function PageChip({ text, href }: { text: string; href: string }) {
  const { c } = useTheme();
  const botId = useContext(BotContext);
  return (
    <Pressable
      onPress={() => open(href, botId)}
      accessibilityRole="link"
      accessibilityLabel={text}
      style={({ pressed }) => ({
        alignSelf: "flex-start",
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        height: 34,
        paddingLeft: 10,
        paddingRight: 14,
        borderRadius: 17,
        backgroundColor: c.bubble2,
        borderWidth: 1,
        borderColor: pressed ? c.line2 : c.line,
      })}
    >
      <FileText size={16} color={c.ink3} strokeWidth={1.75} />
      <Text numberOfLines={1} style={{ fontFamily: FONTS.medium, fontSize: 15, lineHeight: 20, color: c.ink }}>
        {text}
      </Text>
    </Pressable>
  );
}

function Blocks({ text, color }: { text: string; color: string }) {
  const { c } = useTheme();
  const { body, room } = useContext(TypeContext);
  return (
    <View style={{ gap: 8 }}>
      {blocks(text).map((b, i) => {
        if (b.t === "pre")
          return (
            <View key={i} style={{ gap: 4 }}>
              {b.language ? <Text style={{ color: c.ink3, fontSize: 12 }}>{b.language}</Text> : null}
              <Text selectable style={{ fontFamily: "monospace", fontSize: 13, color }}>
                {b.v}
              </Text>
            </View>
          );
        if (b.t === "hr") return <View key={i} style={{ height: 1, backgroundColor: c.line, marginVertical: 4 }} />;
        if (b.t === "h")
          return (
            <Text
              key={i}
              accessibilityRole="header"
              style={[body, { color, fontFamily: FONTS.semibold, fontSize: b.level === 1 ? 18 : 17, marginTop: 4 }]}
            >
              <Inlines parts={b.c} color={color} />
            </Text>
          );
        if (b.t === "quote")
          return (
            <View key={i} style={{ borderLeftWidth: 2, borderLeftColor: c.line2, paddingLeft: 12 }}>
              <Text style={[body, { color: c.ink2 }]}>
                <Lines lines={b.lines} color={c.ink2} />
              </Text>
            </View>
          );
        if (b.t === "table") {
          const widths = columnWidths(b, { perChar: 9, padding: 12, min: 72, max: 160 });
          const floors = columnFloors(b, { perChar: 7, padding: 10, max: 72 });
          const fits = b.head.length <= FITTED_COLUMNS;
          const table = (
            <View key={i}>
              {[b.head, ...b.rows].map((row, r) => (
                <View
                  key={r}
                  style={{
                    flexDirection: "row",
                    borderBottomWidth: 1,
                    borderBottomColor: c.line,
                    maxWidth: fits ? room : undefined,
                  }}
                >
                  {row.map((cell, j) => (
                    <Text
                      key={j}
                      style={[
                        body,
                        {
                          color: r === 0 ? c.ink3 : color,
                          fontSize: 14,
                          lineHeight: 20,
                          width: widths[j],
                          paddingVertical: 7,
                          paddingRight: 10,
                          textAlign: b.align[j] === "right" ? "right" : b.align[j] === "center" ? "center" : "left",
                          fontVariant: ["tabular-nums"],
                        },
                        fits ? { flexShrink: 1, minWidth: floors[j] } : null,
                      ]}
                    >
                      <Inlines parts={cell} color={color} />
                    </Text>
                  ))}
                </View>
              ))}
            </View>
          );
          return fits ? (
            table
          ) : (
            <ScrollView key={i} horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }}>
              {table}
            </ScrollView>
          );
        }
        if (b.t === "ul" || b.t === "ol")
          return (
            <View key={i} style={{ gap: 4 }}>
              {b.items.map((item, j) => (
                <Text key={j} style={[body, { color }]}>
                  <Text style={{ color: c.ink3 }}>
                    {b.t === "ul"
                      ? b.checks?.[j] == null
                        ? "•  "
                        : b.checks[j]
                          ? "☑  "
                          : "☐  "
                      : `${j + (b.start ?? 1)}.  `}
                  </Text>
                  <Inlines parts={item} color={color} />
                </Text>
              ))}
            </View>
          );
        const only = b.lines.length === 1 && b.lines[0]?.length === 1 ? b.lines[0][0] : null;
        if (only?.t === "link" && fileType(pageOf(only.href) ?? "")?.kind === "page")
          return <PageChip key={i} text={only.v} href={only.href} />;
        return (
          <Text key={i} style={[body, { color }]}>
            <Lines lines={b.lines} color={color} />
          </Text>
        );
      })}
    </View>
  );
}

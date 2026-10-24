import { blocks, type Inline, pageOf } from "@chitti/core/markdown.logic";
import { createContext, useContext } from "react";
import { Linking, ScrollView, Text, View } from "react-native";
import { getServer } from "../lib/store";
import { FONTS, TYPE, useTheme } from "../lib/theme";

const BotContext = createContext<string | null>(null);

function open(href: string, botId: string | null) {
  const page = pageOf(href);
  if (href.startsWith("/")) return Linking.openURL(`${getServer().replace(/\/$/, "")}${href}`);
  if (!page) return Linking.openURL(href);
  if (botId) Linking.openURL(`${getServer().replace(/\/$/, "")}/api/bots/${botId}/page/${encodeURI(page)}`);
}

function Inlines({ parts, color }: { parts: Inline[]; color: string }) {
  const { c } = useTheme();
  const botId = useContext(BotContext);
  return parts.map((p, i) => {
    if (p.t === "b")
      return (
        <Text key={i} style={{ fontFamily: FONTS.semibold }}>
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

export function Markdown({ text, color, botId = null }: { text: string; color: string; botId?: string | null }) {
  return (
    <BotContext.Provider value={botId}>
      <Blocks text={text} color={color} />
    </BotContext.Provider>
  );
}

function Blocks({ text, color }: { text: string; color: string }) {
  const { c } = useTheme();
  return (
    <View style={{ gap: 8 }}>
      {blocks(text).map((b, i) => {
        if (b.t === "pre")
          return (
            <Text key={i} style={{ fontFamily: "monospace", fontSize: 13, color }}>
              {b.v}
            </Text>
          );
        if (b.t === "hr") return <View key={i} style={{ height: 1, backgroundColor: c.line, marginVertical: 4 }} />;
        if (b.t === "h")
          return (
            <Text
              key={i}
              accessibilityRole="header"
              style={[
                TYPE.body,
                { color, fontFamily: FONTS.semibold, fontSize: b.level === 1 ? 18 : 17, marginTop: 4 },
              ]}
            >
              <Inlines parts={b.c} color={color} />
            </Text>
          );
        if (b.t === "quote")
          return (
            <View key={i} style={{ borderLeftWidth: 2, borderLeftColor: c.line2, paddingLeft: 12 }}>
              <Text style={[TYPE.body, { color: c.ink2 }]}>
                <Lines lines={b.lines} color={c.ink2} />
              </Text>
            </View>
          );
        if (b.t === "table")
          return (
            <ScrollView key={i} horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }}>
              <View>
                {[b.head, ...b.rows].map((row, r) => (
                  <View key={r} style={{ flexDirection: "row", borderBottomWidth: 1, borderBottomColor: c.line }}>
                    {row.map((cell, j) => (
                      <Text
                        key={j}
                        style={[
                          TYPE.body,
                          {
                            color: r === 0 ? c.ink3 : color,
                            fontSize: 14.5,
                            lineHeight: 20,
                            minWidth: 90,
                            maxWidth: 220,
                            paddingVertical: 7,
                            paddingRight: 12,
                            textAlign: b.align[j] === "right" ? "right" : b.align[j] === "center" ? "center" : "left",
                            fontVariant: ["tabular-nums"],
                          },
                        ]}
                      >
                        <Inlines parts={cell} color={color} />
                      </Text>
                    ))}
                  </View>
                ))}
              </View>
            </ScrollView>
          );
        if (b.t === "ul" || b.t === "ol")
          return (
            <View key={i} style={{ gap: 4 }}>
              {b.items.map((item, j) => (
                <Text key={j} style={[TYPE.body, { color }]}>
                  <Text style={{ color: c.ink3 }}>{b.t === "ul" ? "•  " : `${j + 1}.  `}</Text>
                  <Inlines parts={item} color={color} />
                </Text>
              ))}
            </View>
          );
        return (
          <Text key={i} style={[TYPE.body, { color }]}>
            <Lines lines={b.lines} color={color} />
          </Text>
        );
      })}
    </View>
  );
}

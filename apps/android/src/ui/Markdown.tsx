import { blocks, type Inline } from "@chitti/core/markdown.logic";
import { Linking, Text, View } from "react-native";
import { FONTS, TYPE, useTheme } from "../lib/theme";

function Inlines({ parts, color }: { parts: Inline[]; color: string }) {
  const { c } = useTheme();
  return parts.map((p, i) => {
    if (p.t === "b")
      return (
        <Text key={i} style={{ fontFamily: FONTS.semibold }}>
          {p.v}
        </Text>
      );
    if (p.t === "i")
      return (
        <Text key={i} style={{ fontStyle: "italic" }}>
          {p.v}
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
        <Text key={i} style={{ textDecorationLine: "underline", color }} onPress={() => Linking.openURL(p.href)}>
          {p.v}
        </Text>
      );
    return <Text key={i}>{p.v}</Text>;
  });
}

export function Markdown({ text, color }: { text: string; color: string }) {
  return (
    <View style={{ gap: 8 }}>
      {blocks(text).map((b, i) => {
        if (b.t === "pre")
          return (
            <Text key={i} style={{ fontFamily: "monospace", fontSize: 13, color }}>
              {b.v}
            </Text>
          );
        if (b.t === "ul" || b.t === "ol")
          return (
            <View key={i} style={{ gap: 4 }}>
              {b.items.map((item, j) => (
                <Text key={j} style={[TYPE.body, { color }]}>
                  {b.t === "ul" ? "•  " : `${j + 1}.  `}
                  <Inlines parts={item} color={color} />
                </Text>
              ))}
            </View>
          );
        return (
          <Text key={i} style={[TYPE.body, { color }]}>
            {b.lines.map((line, j) => (
              <Text key={j}>
                {j > 0 ? "\n" : ""}
                <Inlines parts={line} color={color} />
              </Text>
            ))}
          </Text>
        );
      })}
    </View>
  );
}

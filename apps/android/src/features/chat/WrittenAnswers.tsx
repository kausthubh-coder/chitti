import { writtenLines } from "@chitti/core/approval.logic";
import { nameOf } from "@chitti/core/bots.logic";
import type { ApprovalCard, WrittenAnswer } from "@chitti/core/protocol";
import { TextInput, View } from "react-native";
import { useFromChitti } from "../../lib/store";
import { FONTS, TYPE, useTheme } from "../../lib/theme";
import { T } from "../../ui/kit";
import { Quiet } from "./cardParts";

export function WrittenAnswers({ card, botId, written }: { card: ApprovalCard; botId: string; written?: string[] }) {
  const name = useFromChitti(({ state }) => nameOf(state, botId));
  const { c } = useTheme();
  return writtenLines(card, written, name).map(({ question, text, by }) => (
    <View key={question} style={{ paddingTop: 10, gap: 4, borderTopWidth: 1, borderTopColor: c.line }}>
      <Quiet small>{by}</Quiet>
      <T style={{ fontFamily: FONTS.medium, fontSize: 15, lineHeight: 21 }}>{question}</T>
      <T style={{ fontSize: 15, lineHeight: 21 }}>{text}</T>
    </View>
  ));
}

export function ChangeAnswers({
  answers,
  texts,
  onChange,
}: {
  answers: WrittenAnswer[];
  texts: string[];
  onChange: (texts: string[]) => void;
}) {
  const { c } = useTheme();
  return answers.map(({ question }, at) => (
    <View key={question} style={{ gap: 6 }}>
      <Quiet small>{question}</Quiet>
      <TextInput
        value={texts[at]}
        onChangeText={(text) => onChange(texts.map((old, other) => (other === at ? text : old)))}
        multiline
        maxLength={4000}
        accessibilityLabel={question}
        cursorColor={c.ink}
        selectionHandleColor={c.ink}
        style={[
          TYPE.body,
          {
            minHeight: 96,
            paddingHorizontal: 14,
            paddingVertical: 10,
            borderRadius: 14,
            backgroundColor: c.bubble2,
            color: c.ink,
            textAlignVertical: "top",
          },
        ]}
      />
    </View>
  ));
}

import { optionLetter } from "@chitti/core/dynamicCard.logic";
import type { ThreadDetail, ThreadQuestion } from "@chitti/core/protocol";
import {
  answersAtOnce,
  askAnswers,
  NO_ANSWERS,
  pickOption,
  type ThreadAct,
  typeAnswer,
} from "@chitti/core/threadView.logic";
import { useState } from "react";
import { ScrollView, TextInput, useWindowDimensions, View } from "react-native";
import { TYPE, useTheme } from "../../lib/theme";
import { T } from "../../ui/kit";
import { Buttons, Choice, Choices } from "../chat/cardParts";

type Ask = NonNullable<ThreadDetail["ask"]>;
type Props = { ask: Ask; busy: boolean; act: ThreadAct };

export function ThreadAsk(props: Props) {
  const { c } = useTheme();
  const { height } = useWindowDimensions();
  return (
    <ScrollView
      accessibilityLabel="The thread needs you"
      keyboardShouldPersistTaps="handled"
      style={{
        flexGrow: 0,
        maxHeight: height * 0.5,
        borderRadius: 24,
        backgroundColor: c.card,
        borderWidth: 1,
        borderColor: c.line,
      }}
      contentContainerStyle={{ padding: 16, gap: 14 }}
    >
      {props.ask.kind === "approval" ? <Approval {...props} /> : <Questions {...props} />}
    </ScrollView>
  );
}

function Approval({ ask, busy, act }: Props) {
  const { c } = useTheme();
  return (
    <>
      <T v="label">{ask.text}?</T>
      {ask.command ? (
        <View style={{ borderRadius: 12, backgroundColor: c.sunken, paddingHorizontal: 12, paddingVertical: 10 }}>
          <T v="meta" style={{ fontFamily: "monospace" }}>
            {ask.command}
          </T>
        </View>
      ) : null}
      <Buttons
        no="Don't allow"
        yes="Allow"
        busy={busy}
        onNo={() => act("answer", { ask: ask.id, decision: "decline" })}
        onYes={() => act("answer", { ask: ask.id, decision: "accept" })}
      />
    </>
  );
}

function Questions({ ask, busy, act }: Props) {
  const { c } = useTheme();
  const [draft, setDraft] = useState(NO_ANSWERS);
  const only = answersAtOnce(ask.questions);
  const answers = askAnswers(ask.questions, draft);
  const pick = (question: ThreadQuestion, label: string) => {
    if (only) void act("answer", { ask: ask.id, answers: { [question.id]: label } });
    else setDraft(pickOption(draft, question, label));
  };
  return (
    <>
      {ask.questions.map((q) => (
        <View key={q.id} style={{ gap: 6 }}>
          <T v="label" style={{ marginBottom: 2 }}>
            {q.question}
          </T>
          <Choices label={q.question}>
            {q.options.map((option, i) => (
              <Choice
                key={option.label}
                role={only ? "button" : "checkbox"}
                mark={optionLetter(i)}
                title={option.label}
                note={option.detail}
                first={!i}
                on={(draft.picked[q.id] ?? []).includes(option.label)}
                off={busy}
                onPress={() => pick(q, option.label)}
              />
            ))}
          </Choices>
          <TextInput
            editable={!busy}
            accessibilityLabel={`Your own answer to: ${q.question}`}
            placeholder={q.options.length ? "Or type your own answer" : "Type your answer"}
            placeholderTextColor={c.ink3}
            cursorColor={c.ink}
            selectionHandleColor={c.ink}
            value={draft.typed[q.id] ?? ""}
            onChangeText={(text) => setDraft(typeAnswer(draft, q, text))}
            style={[
              TYPE.body,
              { minHeight: 48, borderRadius: 14, backgroundColor: c.bubble2, paddingHorizontal: 14, color: c.ink },
            ]}
          />
        </View>
      ))}
      {!only || answers ? (
        <Buttons
          yes="Send answer"
          busy={busy}
          off={!answers}
          onYes={() => {
            if (answers) void act("answer", { ask: ask.id, answers });
          }}
        />
      ) : null}
    </>
  );
}

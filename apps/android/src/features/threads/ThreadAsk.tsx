import type { ThreadDetail, ThreadQuestion } from "@chitti/core/protocol";
import {
  answersAtOnce,
  askAnswers,
  NO_ANSWERS,
  pickOption,
  type ThreadAct,
  typeAnswer,
} from "@chitti/core/threadView.logic";
import { Check } from "lucide-react-native";
import { useState } from "react";
import { Pressable, ScrollView, TextInput, useWindowDimensions, View } from "react-native";
import { TYPE, useTheme } from "../../lib/theme";
import { Button, T } from "../../ui/kit";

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
        borderRadius: 22,
        backgroundColor: c.card,
        borderWidth: 1,
        borderColor: `${c.need}66`,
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
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
        <Button
          title="Don't allow"
          disabled={busy}
          onPress={() => act("answer", { ask: ask.id, decision: "decline" })}
        />
        <Button
          primary
          title="Allow"
          disabled={busy}
          onPress={() => act("answer", { ask: ask.id, decision: "accept" })}
        />
      </View>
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
          {q.options.map((option) => {
            const on = (draft.picked[q.id] ?? []).includes(option.label);
            return (
              <Pressable
                key={option.label}
                accessibilityRole="button"
                accessibilityState={only ? { disabled: busy } : { selected: on, disabled: busy }}
                disabled={busy}
                onPress={() => pick(q, option.label)}
                style={({ pressed }) => ({
                  minHeight: 48,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 10,
                  borderRadius: 14,
                  paddingHorizontal: 14,
                  paddingVertical: 9,
                  backgroundColor: pressed ? c.hover : c.bubble2,
                  borderWidth: 1,
                  borderColor: on ? c.ink : c.line,
                })}
              >
                <View style={{ flex: 1 }}>
                  <T v="label">{option.label}</T>
                  {option.detail ? (
                    <T v="meta" color={c.ink3}>
                      {option.detail}
                    </T>
                  ) : null}
                </View>
                {on ? <Check size={16} color={c.ink} strokeWidth={1.75} /> : null}
              </Pressable>
            );
          })}
          <TextInput
            editable={!busy}
            accessibilityLabel={`Your own answer to: ${q.question}`}
            placeholder={q.options.length ? "Or type your own answer" : "Type your answer"}
            placeholderTextColor={c.ink3}
            value={draft.typed[q.id] ?? ""}
            onChangeText={(text) => setDraft(typeAnswer(draft, q, text))}
            style={[
              TYPE.body,
              { minHeight: 48, borderRadius: 14, backgroundColor: c.field, paddingHorizontal: 14, color: c.ink },
            ]}
          />
        </View>
      ))}
      {!only || answers ? (
        <Button
          primary
          title={busy ? "Sending…" : "Send answer"}
          disabled={busy || !answers}
          style={{ alignSelf: "flex-end" }}
          onPress={() => {
            if (answers) void act("answer", { ask: ask.id, answers });
          }}
        />
      ) : null}
    </>
  );
}

import { ReadRule, type RuleDraft } from "@chitti/core/protocol";
import { Plus } from "lucide-react-native";
import { useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { fetchChitti } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { ActRow, Field, Group, Problem, QuietButton } from "../../ui/rows";
import { ModalSheet } from "../../ui/Sheet";
import { RuleSheet } from "./RuleSheet";

async function readRule(text: string, botId: string | null): Promise<ReadRule> {
  try {
    const response = await fetchChitti("/api/rules/read", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, botId }),
    });
    return ReadRule.parse(await response.json());
  } catch {
    return { problem: "Can't reach your Mac. Try again when it's back." };
  }
}

export function AddRule({ botId }: { botId: string | null }) {
  const [adding, setAdding] = useState(false);
  return (
    <>
      <ActRow icon={Plus} title="Add a rule" onAct={() => setAdding(true)} />
      {adding ? <SayRule botId={botId} onClose={() => setAdding(false)} /> : null}
    </>
  );
}

function SayRule({ botId, onClose }: { botId: string | null; onClose: () => void }) {
  const { c } = useTheme();
  const [text, setText] = useState("");
  const [reading, setReading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [draft, setDraft] = useState<RuleDraft | null>(null);
  if (draft) return <RuleSheet title="New rule" start={draft} onClose={onClose} />;
  const read = async () => {
    setReading(true);
    setProblem(null);
    const result = await readRule(text.trim(), botId);
    setReading(false);
    if ("rule" in result) setDraft(result.rule);
    else setProblem(result.problem);
  };
  return (
    <ModalSheet
      title="New rule"
      action={{ label: "Next", ready: text.trim().length > 0 && !reading, run: read }}
      onClose={onClose}
    >
      <Group help="You see the rule before it's saved.">
        <Field
          label="Say it in your own words"
          autoCapitalize="sentences"
          autoCorrect
          autoFocus
          multiline
          maxLength={600}
          placeholder="You can submit job applications on LinkedIn without asking"
          value={text}
          onChangeText={(typed) => {
            setText(typed);
            setProblem(null);
          }}
          style={{ minHeight: 78, textAlignVertical: "top" }}
        />
      </Group>
      <Problem>{problem}</Problem>
      <View accessibilityLiveRegion="polite" style={{ minHeight: 44, justifyContent: "center" }}>
        {reading ? (
          <ActivityIndicator color={c.ink3} accessibilityLabel="Reading it" />
        ) : (
          <QuietButton
            title="Fill it in myself"
            onPress={() => setDraft({ says: "asks", botId, kinds: ["submit"], where: { type: "anywhere" } })}
          />
        )}
      </View>
    </ModalSheet>
  );
}

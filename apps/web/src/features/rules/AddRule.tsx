import { ReadRule, type RuleDraft } from "@chitti/core/protocol";
import { Plus } from "lucide-react";
import { useState } from "react";
import { ActRow, Group, Problem, Sheet, Spinner } from "../../ui/kit";
import { RuleSheet } from "./RuleSheet";

async function readRule(text: string, botId: string | null): Promise<ReadRule> {
  try {
    const response = await fetch("/api/rules/read", {
      method: "POST",
      headers: { "content-type": "application/json", "x-chitti": "1" },
      body: JSON.stringify({ text, botId }),
      cache: "no-store",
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
    <Sheet
      title="New rule"
      action={{ label: "Next", ready: text.trim().length > 0 && !reading }}
      onClose={onClose}
      onSubmit={read}
    >
      <Group help="You see the rule before it's saved.">
        <label className="fieldrow">
          <span>Say it in your own words</span>
          <textarea
            className="writein"
            rows={3}
            maxLength={600}
            value={text}
            placeholder="You can submit job applications on LinkedIn without asking"
            onChange={(event) => {
              setText(event.target.value);
              setProblem(null);
            }}
          />
        </label>
      </Group>
      <Problem>{problem}</Problem>
      <div className="rulealt" role="status">
        {reading ? (
          <Spinner />
        ) : (
          <button
            type="button"
            className="quietbtn"
            onClick={() => setDraft({ says: "asks", botId, kinds: ["submit"], where: { type: "anywhere" } })}
          >
            Fill it in myself
          </button>
        )}
      </div>
    </Sheet>
  );
}

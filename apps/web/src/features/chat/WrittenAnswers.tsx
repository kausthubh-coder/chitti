import { writtenLines } from "@chitti/core/approval.logic";
import { nameOf } from "@chitti/core/bots.logic";
import type { ApprovalCard, WrittenAnswer } from "@chitti/core/protocol";
import { useChitti } from "../../lib/store";

export function WrittenAnswers({ card, botId, written }: { card: ApprovalCard; botId: string; written?: string[] }) {
  const { state } = useChitti();
  return writtenLines(card, written, nameOf(state, botId)).map(({ question, text, by }) => (
    <div key={question} className="ctext">
      <p className="cwho">{by}</p>
      <p className="cwrote">{question}</p>
      {text}
    </div>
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
  return (
    <div className="cwritten">
      {answers.map(({ question }, at) => (
        <label key={question}>
          <span className="cwho">{question}</span>
          <textarea
            className="in ta"
            rows={3}
            maxLength={4000}
            value={texts[at]}
            onChange={(event) => onChange(texts.with(at, event.target.value))}
          />
        </label>
      ))}
    </div>
  );
}

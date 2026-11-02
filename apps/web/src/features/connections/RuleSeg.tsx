import { SegmentedControl } from "bubli";

const ACTIONS = [
  { value: "allow", label: "Allow" },
  { value: "ask", label: "Ask" },
  { value: "never", label: "Never" },
] as const;

type Action = (typeof ACTIONS)[number]["value"];

export function RuleSeg({
  label,
  current,
  onPick,
}: {
  label: string;
  current: string;
  onPick: (value: Action) => void;
}) {
  return (
    <SegmentedControl
      aria-label={label}
      value={current}
      items={ACTIONS.map((a) => ({
        key: a.value,
        label: a.value === "ask" && current === "ask" ? <span className="ask">{a.label}</span> : a.label,
      }))}
      onValueChange={(value) => onPick(value as Action)}
    />
  );
}

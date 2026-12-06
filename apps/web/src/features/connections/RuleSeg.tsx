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
  askOnly = false,
}: {
  label: string;
  current: string;
  onPick: (value: Action) => void;
  askOnly?: boolean;
}) {
  return (
    <SegmentedControl
      aria-label={label}
      value={current}
      items={ACTIONS.filter((a) => !askOnly || a.value === "ask").map((a) => ({
        key: a.value,
        label: a.value === "ask" && current === "ask" ? <span className="ask">{a.label}</span> : a.label,
      }))}
      onValueChange={(value) => onPick(value as Action)}
    />
  );
}

import {
  type CardDraft,
  type CardField,
  checklistCount,
  isOutside,
  monthGrid,
  pickRangeDay,
  rangeLength,
  rangeMark,
  sourceHost,
  timeChoices,
  timeGroups,
  timelineGroups,
  timeText,
} from "@chitti/core/dynamicCard.logic";
import { pageOf } from "@chitti/core/markdown.logic";
import type { CardBlock } from "@chitti/core/protocol";
import { Check, ChevronLeft, ChevronRight, Circle, CircleAlert, CircleDot, Minus } from "lucide-react-native";
import { type ReactNode, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { feel } from "../../lib/haptics";
import { FONTS, useTheme } from "../../lib/theme";
import { T } from "../../ui/kit";
import { openFile } from "../files/files";

type Block<T extends CardBlock["type"]> = Extract<CardBlock, { type: T }>;

function usePanel() {
  const { c } = useTheme();
  return { borderRadius: 14, backgroundColor: c.bubble2, borderWidth: 1, borderColor: c.line } as const;
}

function Tag({ children, color }: { children: ReactNode; color?: string }) {
  const { c } = useTheme();
  return (
    <View style={{ paddingHorizontal: 7, borderRadius: 999, backgroundColor: c.select, alignSelf: "center" }}>
      <T v="cap" color={color ?? c.ink2} style={{ fontSize: 12, lineHeight: 20 }}>
        {children}
      </T>
    </View>
  );
}

export function Timeline({ block }: { block: Block<"timeline"> }) {
  const { c } = useTheme();
  return (
    <View style={{ gap: 10 }}>
      {timelineGroups(block.items).map((group, g) => (
        <View key={`${group.day ?? ""}-${g}`} style={{ gap: 2 }}>
          {group.day ? (
            <T v="cap" color={c.ink3} style={{ marginBottom: 2 }}>
              {group.day}
            </T>
          ) : null}
          {group.items.map((item, i) => {
            const state =
              item.state === "done"
                ? "done, "
                : item.state === "now"
                  ? "happening now, "
                  : item.state === "cancelled"
                    ? "cancelled, "
                    : "";
            return (
              <View
                key={`${item.when}-${i}`}
                accessible
                accessibilityLabel={`${item.when}, ${state}${item.title}${item.note ? `. ${item.note}` : ""}`}
                style={{ flexDirection: "row", gap: 10, paddingVertical: 6 }}
              >
                <T
                  v="meta"
                  color={c.ink2}
                  style={{ width: 66, textAlign: "right", lineHeight: 22, fontVariant: ["tabular-nums"] }}
                >
                  {item.when}
                </T>
                <View style={{ width: 14, alignItems: "center", paddingTop: 5 }}>
                  {i ? (
                    <View style={{ position: "absolute", top: -12, height: 18, width: 2, backgroundColor: c.line2 }} />
                  ) : null}
                  <View
                    style={{
                      width: 12,
                      height: 12,
                      borderRadius: 6,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: item.state === "done" ? c.ok : item.state === "now" ? c.ink : c.bubble2,
                      borderWidth: item.state === "done" || item.state === "now" ? 0 : 2,
                      borderColor: c.line2,
                    }}
                  >
                    {item.state === "done" ? <Check size={9} color={c.bubble2} strokeWidth={3} /> : null}
                  </View>
                </View>
                <View style={{ flex: 1, gap: 1 }}>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                    <T
                      color={item.state === "cancelled" ? c.ink3 : item.state === "done" ? c.ink2 : c.ink}
                      style={{
                        fontSize: 15,
                        lineHeight: 22,
                        fontFamily: item.state === "now" ? FONTS.semibold : FONTS.regular,
                        textDecorationLine: item.state === "cancelled" ? "line-through" : "none",
                      }}
                    >
                      {item.title}
                    </T>
                    {item.state === "now" ? <Tag>Now</Tag> : null}
                  </View>
                  {item.note ? (
                    <T v="meta" color={c.ink3}>
                      {item.note}
                    </T>
                  ) : null}
                </View>
              </View>
            );
          })}
        </View>
      ))}
    </View>
  );
}

const CHECK_WORD = { done: "Done", doing: "In progress", todo: "To do", blocked: "Blocked", skipped: "Skipped" };

function CheckMark({ state }: { state: Block<"checklist">["items"][number]["state"] }) {
  const { c } = useTheme();
  if (state === "done")
    return (
      <View
        style={{
          width: 20,
          height: 20,
          borderRadius: 10,
          backgroundColor: c.ok,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Check size={13} color={c.bubble2} strokeWidth={3} />
      </View>
    );
  const Icon = state === "doing" ? CircleDot : state === "blocked" ? CircleAlert : state === "skipped" ? Minus : Circle;
  return (
    <Icon size={20} color={state === "doing" ? c.ink : state === "blocked" ? c.need : c.ink3} strokeWidth={1.75} />
  );
}

export function Checklist({ block }: { block: Block<"checklist"> }) {
  const { c } = useTheme();
  const panel = usePanel();
  const { done, total } = checklistCount(block.items);
  return (
    <View style={{ gap: 8 }}>
      <View
        accessible
        accessibilityLabel={`${done} of ${total} done`}
        style={{ flexDirection: "row", alignItems: "center", gap: 12 }}
      >
        <T v="cap" color={c.ink2} style={{ fontVariant: ["tabular-nums"] }}>
          {done} of {total} done
        </T>
        <View style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: c.select, overflow: "hidden" }}>
          <View style={{ width: `${total ? (done / total) * 100 : 0}%`, height: "100%", backgroundColor: c.ok }} />
        </View>
      </View>
      <View style={{ ...panel, paddingHorizontal: 14, paddingVertical: 4 }}>
        {block.items.map((item, i) => (
          <View
            key={`${item.label}-${i}`}
            accessible
            accessibilityLabel={`${CHECK_WORD[item.state]}: ${item.label}${item.note ? `. ${item.note}` : ""}`}
            style={{
              flexDirection: "row",
              gap: 10,
              paddingVertical: 9,
              borderTopWidth: i ? 1 : 0,
              borderTopColor: c.line,
            }}
          >
            <View style={{ paddingTop: 1 }}>
              <CheckMark state={item.state} />
            </View>
            <View style={{ flex: 1, gap: 1 }}>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                <T
                  color={item.state === "done" ? c.ink2 : item.state === "skipped" ? c.ink3 : c.ink}
                  style={{
                    fontSize: 15,
                    lineHeight: 22,
                    textDecorationLine: item.state === "skipped" ? "line-through" : "none",
                  }}
                >
                  {item.label}
                </T>
                {item.state === "doing" || item.state === "blocked" ? (
                  <Tag color={item.state === "blocked" ? c.need : undefined}>{CHECK_WORD[item.state]}</Tag>
                ) : null}
              </View>
              {item.note ? (
                <T v="meta" color={c.ink3}>
                  {item.note}
                </T>
              ) : null}
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

const SURE = { high: "High confidence", medium: "Medium confidence", low: "Low confidence" };

export function Findings({
  block,
  botId,
  open,
}: {
  block: Block<"findings">;
  botId: string;
  open: (url: string) => void;
}) {
  const { c } = useTheme();
  const panel = usePanel();
  const dot = { high: c.ok, medium: c.orange, low: c.need };
  return (
    <View style={panel}>
      {block.items.map((finding, i) => (
        <View
          key={`${finding.claim}-${i}`}
          style={{ padding: 14, gap: 6, borderTopWidth: i ? 1 : 0, borderTopColor: c.line }}
        >
          <T style={{ fontFamily: FONTS.medium, fontSize: 15, lineHeight: 21 }}>{finding.claim}</T>
          {finding.confidence ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: dot[finding.confidence] }} />
              <T v="meta" color={c.ink3}>
                {SURE[finding.confidence]}
              </T>
            </View>
          ) : null}
          {finding.detail ? (
            <T v="meta" color={c.ink2}>
              {finding.detail}
            </T>
          ) : null}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 2 }}>
            {finding.sources.map((source, s) => (
              <Pressable
                key={`${source.url}-${s}`}
                onPress={() => {
                  const page = pageOf(source.url);
                  if (page) openFile(botId, page);
                  else open(source.url);
                }}
                android_ripple={{ color: c.select }}
                accessibilityRole="link"
                accessibilityLabel={`Source ${s + 1}: ${source.label}, ${sourceHost(source.url)}`}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  minHeight: 36,
                  maxWidth: "100%",
                  paddingLeft: 5,
                  paddingRight: 11,
                  borderRadius: 999,
                  backgroundColor: c.select,
                }}
              >
                <View
                  style={{
                    width: 22,
                    height: 22,
                    borderRadius: 11,
                    backgroundColor: c.bubble2,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <T v="cap" color={c.ink2} style={{ fontSize: 11, lineHeight: 14 }}>
                    {s + 1}
                  </T>
                </View>
                <T v="meta" lines={1} style={{ flexShrink: 1 }}>
                  {source.label}
                  <T v="meta" color={c.ink3}>
                    {`  ${sourceHost(source.url)}`}
                  </T>
                </T>
              </Pressable>
            ))}
          </View>
        </View>
      ))}
    </View>
  );
}

export function Changes({ block }: { block: Block<"changes"> }) {
  const { c } = useTheme();
  const panel = usePanel();
  return (
    <View style={{ ...panel, paddingHorizontal: 14, paddingVertical: 4 }}>
      {block.items.map((change, i) => {
        const added = !change.before.trim();
        const removed = !change.after.trim();
        const spoken = added
          ? `${change.label}: added ${change.after}`
          : removed
            ? `${change.label}: removed ${change.before}`
            : `${change.label}: changed from ${change.before} to ${change.after}`;
        return (
          <View
            key={`${change.label}-${i}`}
            accessible
            accessibilityLabel={change.note ? `${spoken}. ${change.note}` : spoken}
            style={{ paddingVertical: 9, gap: 2, borderTopWidth: i ? 1 : 0, borderTopColor: c.line }}
          >
            <T v="meta" color={c.ink3}>
              {change.label}
            </T>
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 8 }}>
              {added ? (
                <Tag>New</Tag>
              ) : (
                <T color={c.ink3} style={{ fontSize: 15, textDecorationLine: "line-through" }}>
                  {change.before}
                </T>
              )}
              {added || removed ? null : <T color={c.ink3}>→</T>}
              {removed ? <Tag>Removed</Tag> : <T style={{ fontSize: 15, fontFamily: FONTS.medium }}>{change.after}</T>}
            </View>
            {change.note ? (
              <T v="meta" color={c.ink3}>
                {change.note}
              </T>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

type FieldProps<K extends CardField["type"]> = {
  field: Extract<CardField, { type: K }>;
  value: CardDraft[string] | undefined;
  onChange: (value: CardDraft[string]) => void;
};

function Label({ field }: { field: CardField }) {
  const { c } = useTheme();
  return (
    <T v="cap" color={c.ink3}>
      {field.label}
      {field.required ? "" : " (optional)"}
    </T>
  );
}

function Help({ field }: { field: CardField }) {
  const { c } = useTheme();
  return field.help ? (
    <T v="meta" color={c.ink3}>
      {field.help}
    </T>
  ) : null;
}

export function RankedChoice({ field, value, onChange }: FieldProps<"ranked_choice">) {
  const { c } = useTheme();
  return (
    <View style={{ gap: 6 }}>
      <Label field={field} />
      <View accessibilityRole="radiogroup" accessibilityLabel={field.label} style={{ gap: 6 }}>
        {field.options.map((option, i) => {
          const on = value === option.label;
          return (
            <Pressable
              key={option.label}
              onPress={() => {
                feel.toggle();
                onChange(option.label);
              }}
              android_ripple={{ color: c.select }}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              accessibilityLabel={`${i === 0 ? "Top pick. " : `Rank ${i + 1}. `}${option.label}. ${option.why}${option.facts.length ? `. ${option.facts.join(", ")}` : ""}`}
              style={{
                flexDirection: "row",
                gap: 12,
                padding: 14,
                borderRadius: 14,
                backgroundColor: c.bubble2,
                borderWidth: on ? 2 : 1,
                borderColor: on ? c.ink : c.line,
                margin: on ? 0 : 1,
              }}
            >
              <View
                style={{
                  width: 26,
                  height: 26,
                  borderRadius: 8,
                  backgroundColor: on ? c.ink : c.bubble,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                {on ? (
                  <Check size={15} color={c.onInk} strokeWidth={2} />
                ) : (
                  <T v="cap" color={c.ink2}>
                    {i + 1}
                  </T>
                )}
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                  <T style={{ fontFamily: FONTS.medium, fontSize: 15, lineHeight: 21 }}>{option.label}</T>
                  {i === 0 ? <Tag>Top pick</Tag> : null}
                </View>
                <T v="meta" color={c.ink2}>
                  {option.why}
                </T>
                {option.facts.length ? (
                  <T v="meta" style={{ fontVariant: ["tabular-nums"] }}>
                    {option.facts.join("  ·  ")}
                  </T>
                ) : null}
              </View>
            </Pressable>
          );
        })}
      </View>
      <Help field={field} />
    </View>
  );
}

function Chips({
  label,
  chips,
  value,
  onPick,
  scroll,
}: {
  label: string;
  chips: { key: string; text: string }[];
  value: string | null;
  onPick: (key: string) => void;
  scroll?: boolean;
}) {
  const { c } = useTheme();
  const row = chips.map((chip) => {
    const on = value === chip.key;
    return (
      <Pressable
        key={chip.key}
        onPress={() => {
          feel.toggle();
          onPick(chip.key);
        }}
        android_ripple={{ color: c.select }}
        accessibilityRole="radio"
        accessibilityState={{ checked: on }}
        accessibilityLabel={chip.text}
        style={{
          minWidth: 78,
          minHeight: 44,
          paddingHorizontal: 12,
          borderRadius: 12,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: on ? c.ink : c.bubble2,
          borderWidth: on ? 0 : 1,
          borderColor: c.line,
        }}
      >
        <T color={on ? c.onInk : c.ink} style={{ fontSize: 15, fontVariant: ["tabular-nums"] }}>
          {chip.text}
        </T>
      </Pressable>
    );
  });
  return scroll ? (
    <ScrollView
      horizontal
      nestedScrollEnabled
      showsHorizontalScrollIndicator={false}
      accessibilityRole="radiogroup"
      accessibilityLabel={label}
      contentContainerStyle={{ gap: 6 }}
    >
      {row}
    </ScrollView>
  ) : (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={label}
      style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}
    >
      {row}
    </View>
  );
}

const SHORT_LIST = 16;

export function TimeField({ field, value, onChange }: FieldProps<"time_input">) {
  const times = timeChoices(field);
  const picked = typeof value === "string" && times.includes(value) ? value : null;
  const groups = timeGroups(times);
  const [hour, setHour] = useState(() => groups.find((g) => picked && g.times.includes(picked))?.hour ?? null);
  const minutes = groups.find((g) => g.hour === hour)?.times ?? [];
  return (
    <View style={{ gap: 6 }}>
      <Label field={field} />
      {times.length <= SHORT_LIST ? (
        <Chips
          label={field.label}
          value={picked}
          chips={times.map((t) => ({ key: t, text: timeText(t) }))}
          onPick={onChange}
        />
      ) : (
        <View style={{ gap: 8 }}>
          <Chips
            scroll
            label="Hour"
            value={hour}
            chips={groups.map((g) => ({ key: g.hour, text: g.hour }))}
            onPick={(next) => {
              setHour(next);
              const first = groups.find((g) => g.hour === next)?.times[0];
              if (first) onChange(first);
            }}
          />
          {minutes.length > 1 ? (
            <Chips
              label="Minute"
              value={picked}
              chips={minutes.map((t) => ({ key: t, text: timeText(t) }))}
              onPick={onChange}
            />
          ) : null}
        </View>
      )}
      <Help field={field} />
    </View>
  );
}

const WEEKDAYS = ["S", "M", "T", "W", "T", "F", "S"];

const longDate = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });

const shortDate = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });

function hint(range: readonly string[], count: "days" | "nights") {
  const [start, end] = range;
  const nights = count === "nights";
  if (!start) return nights ? "Pick the check-in date" : "Pick the first day";
  if (!end)
    return nights
      ? `Check-in ${shortDate(start)}. Now pick check-out`
      : `From ${shortDate(start)}. Now pick the last day`;
  const n = rangeLength(start, end, count);
  return `${shortDate(start)} – ${shortDate(end)} · ${n} ${nights ? (n === 1 ? "night" : "nights") : n === 1 ? "day" : "days"}`;
}

export function DateRangeField({ field, value, onChange }: FieldProps<"date_range">) {
  const { c } = useTheme();
  const panel = usePanel();
  const range = Array.isArray(value) ? value : [];
  const today = new Date();
  const anchor =
    range[0] ??
    field.min ??
    `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const [shown, setShown] = useState({ year: Number(anchor.slice(0, 4)), month: Number(anchor.slice(5, 7)) - 1 });
  const move = (by: number) => {
    const next = new Date(shown.year, shown.month + by, 1);
    setShown({ year: next.getFullYear(), month: next.getMonth() });
  };
  const title = new Date(shown.year, shown.month, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });
  const solo = !range[1] || range[0] === range[1];
  const cell = { width: `${100 / 7}%` as const, height: 44, alignItems: "center", justifyContent: "center" } as const;
  const nav = { width: 44, height: 44, alignItems: "center", justifyContent: "center" } as const;
  return (
    <View style={{ gap: 6 }}>
      <Label field={field} />
      <View style={{ ...panel, padding: 8 }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <Pressable
            onPress={() => move(-1)}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel="Previous month"
            style={nav}
          >
            <ChevronLeft size={18} color={c.ink2} strokeWidth={1.75} />
          </Pressable>
          <View accessibilityLiveRegion="polite">
            <T style={{ fontFamily: FONTS.semibold, fontSize: 15 }}>{title}</T>
          </View>
          <Pressable
            onPress={() => move(1)}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel="Next month"
            style={nav}
          >
            <ChevronRight size={18} color={c.ink2} strokeWidth={1.75} />
          </Pressable>
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
          {WEEKDAYS.map((day, i) => (
            <View key={`${day}-${i}`} style={{ ...cell, height: 28 }}>
              <T v="meta" color={c.ink3}>
                {day}
              </T>
            </View>
          ))}
          {monthGrid(shown.year, shown.month).map((day, i) => {
            if (!day) return <View key={`lead-${i}`} style={cell} />;
            const mark = rangeMark(range, day.iso);
            const off = isOutside(day.iso, field.min, field.max);
            const end = mark === "start" || mark === "end";
            const band = mark === "between" || (end && !solo);
            return (
              <Pressable
                key={day.iso}
                disabled={off}
                onPress={() => {
                  feel.toggle();
                  onChange(pickRangeDay(range, day.iso));
                }}
                accessibilityRole="button"
                accessibilityLabel={`${longDate(day.iso)}${mark === "start" ? ", start" : mark === "end" ? ", end" : mark === "between" ? ", in range" : ""}`}
                accessibilityState={{ selected: end, disabled: off }}
                style={cell}
              >
                {band ? (
                  <View
                    style={{
                      position: "absolute",
                      top: 4,
                      bottom: 4,
                      left: mark === "start" ? "50%" : 0,
                      right: mark === "end" ? "50%" : 0,
                      borderTopLeftRadius: i % 7 === 0 ? 18 : 0,
                      borderBottomLeftRadius: i % 7 === 0 ? 18 : 0,
                      borderTopRightRadius: i % 7 === 6 ? 18 : 0,
                      borderBottomRightRadius: i % 7 === 6 ? 18 : 0,
                      backgroundColor: c.select,
                    }}
                  />
                ) : null}
                <View
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 18,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: end ? c.ink : "transparent",
                  }}
                >
                  <T
                    color={end ? c.onInk : off ? c.ink3 : c.ink}
                    style={{
                      fontSize: 14,
                      opacity: off ? 0.45 : 1,
                      fontFamily: end ? FONTS.semibold : FONTS.regular,
                    }}
                  >
                    {day.day}
                  </T>
                </View>
              </Pressable>
            );
          })}
        </View>
        <View accessibilityLiveRegion="polite" style={{ marginHorizontal: 6, marginTop: 4 }}>
          <T v="meta" color={c.ink2}>
            {hint(range, field.count)}
          </T>
        </View>
      </View>
      <Help field={field} />
    </View>
  );
}

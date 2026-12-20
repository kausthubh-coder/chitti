import { needsHim } from "@chitti/core/chat.logic";
import {
  answerLines,
  answerProblem,
  asksToReconnect,
  assetPath,
  barWidths,
  type CardDraft,
  type CardField,
  hasFields,
  isField,
  monthGrid,
  numericColumns,
  optionLetter,
  promptStep,
  stepProblem,
  valuesFromDraft,
} from "@chitti/core/dynamicCard.logic";
import { pageOf } from "@chitti/core/markdown.logic";
import type { CardAnswer, CardBlock, ChatItemOf, DynamicCard } from "@chitti/core/protocol";
import { Check, ChevronLeft, ChevronRight } from "lucide-react-native";
import { useState } from "react";
import { Linking, Pressable, ScrollView, TextInput, View } from "react-native";
import { feel } from "../../lib/haptics";
import { getClient, getServer } from "../../lib/store";
import { FONTS, TYPE, useTheme } from "../../lib/theme";
import { ChittiImage } from "../../ui/ChittiImage";
import { GlassSwitch } from "../../ui/Glass";
import { Button, T, useCardFrame } from "../../ui/kit";
import { Markdown } from "../../ui/Markdown";
import { openFile } from "../files/files";
import { Changes, Checklist, DateRangeField, Findings, RankedChoice, TimeField, Timeline } from "./CardBlocks";

function absolute(path: string) {
  return path.startsWith("/") ? `${getServer().replace(/\/$/, "")}${path}` : path;
}

function Display({ block, botId }: { block: Exclude<CardBlock, CardField>; botId: string }) {
  const { c } = useTheme();
  const panel = { borderRadius: 14, backgroundColor: c.bubble2, borderWidth: 1, borderColor: c.line };
  switch (block.type) {
    case "text":
      return <Markdown text={block.text} color={c.ink} botId={botId} />;
    case "facts":
      return (
        <View style={{ ...panel, padding: 14, gap: 6 }}>
          {block.rows.map((row, i) => (
            <View key={`${row.label}-${i}`} style={{ flexDirection: "row", gap: 10 }}>
              <T color={c.ink3} style={{ width: 92, fontSize: 15 }}>
                {row.label}
              </T>
              <T style={{ flex: 1, fontSize: 15 }}>{row.value}</T>
            </View>
          ))}
        </View>
      );
    case "table": {
      const numeric = numericColumns(block.rows, block.columns.length);
      const widths = block.columns.map((column, i) => {
        const longest = Math.max(column.length, ...block.rows.map((row) => row[i]?.length ?? 0));
        return Math.min(Math.max(longest * 8 + 24, 64), 180);
      });
      return (
        <ScrollView horizontal nestedScrollEnabled style={panel} contentContainerStyle={{ minWidth: "100%" }}>
          <View style={{ flexGrow: 1 }}>
            {[block.columns, ...block.rows].map((row, r) => (
              <View
                key={`row-${r}`}
                style={{ flexDirection: "row", borderTopWidth: r ? 1 : 0, borderTopColor: c.line }}
              >
                {row.map((cell, i) => (
                  <View
                    key={`cell-${i}`}
                    style={{
                      width: widths[i],
                      flexGrow: widths[i],
                      flexShrink: 0,
                      paddingHorizontal: 12,
                      paddingVertical: 9,
                    }}
                  >
                    <T
                      color={r ? c.ink : c.ink3}
                      style={{
                        fontSize: 14,
                        lineHeight: 19,
                        fontVariant: ["tabular-nums"],
                        textAlign: numeric[i] ? "right" : "left",
                      }}
                    >
                      {cell}
                    </T>
                  </View>
                ))}
              </View>
            ))}
          </View>
        </ScrollView>
      );
    }
    case "stats":
      return (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {block.items.map((stat, i) => (
            <View key={`${stat.label}-${i}`} style={{ ...panel, flexGrow: 1, flexBasis: 96, padding: 12, gap: 2 }}>
              <T v="cap" color={c.ink3}>
                {stat.label}
              </T>
              <T v="sub" style={{ fontVariant: ["tabular-nums"] }}>
                {stat.value}
              </T>
              {stat.note ? (
                <T v="meta" color={c.ink2}>
                  {stat.note}
                </T>
              ) : null}
            </View>
          ))}
        </View>
      );
    case "bars": {
      const widths = barWidths(block.items);
      return (
        <View style={{ gap: 10 }}>
          {block.items.map((bar, i) => (
            <View key={`${bar.label}-${i}`} style={{ gap: 4 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 10 }}>
                <T color={c.ink2} style={{ flex: 1, fontSize: 14 }}>
                  {bar.label}
                </T>
                <T style={{ fontSize: 14, fontVariant: ["tabular-nums"] }}>{bar.text ?? String(bar.value)}</T>
              </View>
              <View style={{ height: 8, borderRadius: 4, backgroundColor: c.select, overflow: "hidden" }}>
                <View
                  style={{
                    width: `${Math.max(widths[i]! * 100, 1)}%`,
                    height: "100%",
                    borderRadius: 4,
                    backgroundColor: c.ink,
                  }}
                />
              </View>
            </View>
          ))}
        </View>
      );
    }
    case "image": {
      const path = assetPath(botId, block.url);
      if (!path) return null;
      return (
        <View style={{ gap: 6 }}>
          <Pressable
            disabled={!pageOf(block.url)}
            onPress={() => {
              const page = pageOf(block.url);
              if (page) openFile(botId, page);
            }}
          >
            <ChittiImage
              path={path}
              accessibilityLabel={block.alt}
              resizeMode="cover"
              style={{ width: "100%", aspectRatio: 16 / 10, borderRadius: 14, backgroundColor: c.bubble2 }}
            />
          </Pressable>
          {block.caption ? (
            <T v="meta" color={c.ink3}>
              {block.caption}
            </T>
          ) : null}
        </View>
      );
    }
    case "timeline":
      return <Timeline block={block} />;
    case "checklist":
      return <Checklist block={block} />;
    case "findings":
      return <Findings block={block} botId={botId} open={(url) => Linking.openURL(absolute(url))} />;
    case "changes":
      return <Changes block={block} />;
    case "links":
      return (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {block.links.map((link) => {
            const path = assetPath(botId, link.url);
            const page = pageOf(link.url);
            if (page) return <Button key={link.url} title={link.label} onPress={() => openFile(botId, page)} />;
            return path ? (
              <Button key={link.url} title={link.label} onPress={() => Linking.openURL(absolute(path))} />
            ) : null;
          })}
        </View>
      );
  }
}

function FieldLabel({ field }: { field: CardField }) {
  const { c } = useTheme();
  return (
    <T v="cap" color={c.ink3}>
      {field.label}
      {field.required ? "" : " (optional)"}
    </T>
  );
}

const WEEKDAYS = ["S", "M", "T", "W", "T", "F", "S"];

function Calendar({ value, onChange }: { value: string | null; onChange: (iso: string) => void }) {
  const { c } = useTheme();
  const start = value ? new Date(`${value}T12:00:00`) : new Date();
  const [shown, setShown] = useState({ year: start.getFullYear(), month: start.getMonth() });
  const move = (by: number) => {
    const next = new Date(shown.year, shown.month + by, 1);
    setShown({ year: next.getFullYear(), month: next.getMonth() });
  };
  const title = new Date(shown.year, shown.month, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });
  const cell = { width: `${100 / 7}%` as const, height: 44, alignItems: "center", justifyContent: "center" } as const;
  return (
    <View style={{ borderRadius: 14, backgroundColor: c.bubble2, borderWidth: 1, borderColor: c.line, padding: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <Pressable
          onPress={() => move(-1)}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel="Previous month"
          style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}
        >
          <ChevronLeft size={18} color={c.ink2} strokeWidth={1.75} />
        </Pressable>
        <T style={{ fontFamily: FONTS.semibold, fontSize: 15 }}>{title}</T>
        <Pressable
          onPress={() => move(1)}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel="Next month"
          style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}
        >
          <ChevronRight size={18} color={c.ink2} strokeWidth={1.75} />
        </Pressable>
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
        {WEEKDAYS.map((day, i) => (
          <View key={`${day}-${i}`} style={{ ...cell, height: 32 }}>
            <T v="meta" color={c.ink3}>
              {day}
            </T>
          </View>
        ))}
        {monthGrid(shown.year, shown.month).map((day, i) =>
          day ? (
            <Pressable
              key={day.iso}
              onPress={() => onChange(day.iso)}
              accessibilityRole="button"
              accessibilityLabel={day.iso}
              accessibilityState={{ selected: value === day.iso }}
              style={cell}
            >
              <View
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 18,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: value === day.iso ? c.ink : "transparent",
                }}
              >
                <T color={value === day.iso ? c.onInk : c.ink} style={{ fontSize: 14 }}>
                  {day.day}
                </T>
              </View>
            </Pressable>
          ) : (
            <View key={`lead-${i}`} style={cell} />
          ),
        )}
      </View>
    </View>
  );
}

function Field({
  field,
  value,
  onChange,
}: {
  field: CardField;
  value: CardDraft[string] | undefined;
  onChange: (value: CardDraft[string]) => void;
}) {
  const { c } = useTheme();
  const help = field.help ? (
    <T v="meta" color={c.ink3}>
      {field.help}
    </T>
  ) : null;
  const input = [
    TYPE.body,
    { minHeight: 48, borderRadius: 14, backgroundColor: c.field, paddingHorizontal: 16, color: c.ink },
  ];
  if (field.type === "ranked_choice") return <RankedChoice field={field} value={value} onChange={onChange} />;
  if (field.type === "time_input") return <TimeField field={field} value={value} onChange={onChange} />;
  if (field.type === "date_range") return <DateRangeField field={field} value={value} onChange={onChange} />;
  if (field.type === "toggle")
    return (
      <View style={{ gap: 6 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 44 }}>
          <T style={{ flex: 1 }}>{field.label}</T>
          <GlassSwitch on={value === true} label={field.label} onChange={onChange} />
        </View>
        {help}
      </View>
    );
  if (field.type === "text_input")
    return (
      <View style={{ gap: 6 }}>
        <FieldLabel field={field} />
        <TextInput
          style={[input, field.multiline ? { minHeight: 96, paddingTop: 12, textAlignVertical: "top" } : null]}
          value={typeof value === "string" ? value : ""}
          onChangeText={onChange}
          multiline={field.multiline}
          maxLength={4000}
          accessibilityLabel={field.label}
          placeholder={field.placeholder}
          placeholderTextColor={c.ink3}
        />
        {help}
      </View>
    );
  if (field.type === "number_input")
    return (
      <View style={{ gap: 6 }}>
        <FieldLabel field={field} />
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <TextInput
            style={[input, { flex: 1 }]}
            value={value === undefined ? "" : String(value)}
            onChangeText={onChange}
            keyboardType="decimal-pad"
            accessibilityLabel={field.label}
            placeholderTextColor={c.ink3}
          />
          {field.unit ? <T color={c.ink2}>{field.unit}</T> : null}
        </View>
        {help}
      </View>
    );
  if (field.type === "date_input")
    return (
      <View style={{ gap: 6 }}>
        <FieldLabel field={field} />
        <Calendar
          value={typeof value === "string" ? value : null}
          onChange={(iso) => {
            feel.toggle();
            onChange(iso);
          }}
        />
        {help}
      </View>
    );
  if (field.type === "rating")
    return (
      <View style={{ gap: 6 }}>
        <FieldLabel field={field} />
        <View accessibilityRole="radiogroup" style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {Array.from({ length: field.max }, (_, i) => i + 1).map((n) => (
            <Pressable
              key={n}
              onPress={() => {
                feel.toggle();
                onChange(n);
              }}
              android_ripple={{ color: c.select }}
              accessibilityRole="radio"
              accessibilityLabel={`${n} of ${field.max}`}
              accessibilityState={{ checked: value === n }}
              style={{
                flexGrow: 1,
                flexBasis: 36,
                minHeight: 48,
                borderRadius: 12,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: value === n ? c.ink : c.bubble2,
                borderWidth: value === n ? 0 : 1,
                borderColor: c.line,
              }}
            >
              <T color={value === n ? c.onInk : c.ink}>{n}</T>
            </Pressable>
          ))}
        </View>
        {field.low || field.high ? (
          <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 12 }}>
            <T v="meta" color={c.ink3}>
              {field.low ?? ""}
            </T>
            <T v="meta" color={c.ink3}>
              {field.high ?? ""}
            </T>
          </View>
        ) : null}
        {help}
      </View>
    );
  const picks = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
  return (
    <View style={{ gap: 6 }}>
      <FieldLabel field={field} />
      <View
        accessibilityRole={field.multiple ? undefined : "radiogroup"}
        style={{
          borderRadius: 14,
          backgroundColor: c.bubble2,
          borderWidth: 1,
          borderColor: c.line,
          overflow: "hidden",
        }}
      >
        {field.options.map((option, i) => {
          const on = picks.includes(option.label);
          return (
            <Pressable
              key={option.label}
              onPress={() => {
                feel.toggle();
                onChange(
                  field.multiple
                    ? on
                      ? picks.filter((p) => p !== option.label)
                      : [...picks, option.label]
                    : option.label,
                );
              }}
              android_ripple={{ color: c.select }}
              accessibilityRole={field.multiple ? "checkbox" : "radio"}
              accessibilityLabel={option.note ? `${option.label}. ${option.note}` : option.label}
              accessibilityState={{ checked: on }}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 12,
                minHeight: 50,
                paddingHorizontal: 14,
                paddingVertical: 8,
                backgroundColor: on ? c.select : undefined,
                borderTopWidth: i ? 1 : 0,
                borderTopColor: c.line,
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
                  <T v="cap" color={c.ink3}>
                    {optionLetter(i)}
                  </T>
                )}
              </View>
              <View style={{ flex: 1 }}>
                <T>{option.label}</T>
                {option.note ? (
                  <T v="meta" color={c.ink3}>
                    {option.note}
                  </T>
                ) : null}
              </View>
            </Pressable>
          );
        })}
      </View>
      {help}
    </View>
  );
}

export function DynamicCardView({
  item,
  card,
  busy,
  error,
  answer,
  wide,
}: {
  item: ChatItemOf<"card">;
  card: DynamicCard;
  busy: string | null;
  error: string | null;
  answer: (key: string, value: CardAnswer) => void;
  wide: boolean;
}) {
  const { c } = useTheme();
  const frame = useCardFrame();
  const [form, setForm] = useState(() => getClient().prompts.read(item));
  const { draft, step } = form;
  const [problem, setProblem] = useState<string | null>(null);
  if (item.answer && item.answer.type !== "values") return null;
  const answered = item.answer ? answerLines(card, item.answer.values).filter((l) => !l.blank) : null;
  const page = answered ? null : promptStep(card, step);
  const values = valuesFromDraft(card, draft);
  const save = (next: typeof form) => {
    if (busy) return;
    getClient().prompts.save(item, next);
    setForm(next);
    setProblem(null);
  };
  const set = (id: string, value: CardDraft[string]) => save({ step, draft: { ...draft, [id]: value } });
  const move = (nextStep: number) => {
    save({ step: nextStep, draft });
  };
  const send = () => {
    if (busy) return;
    if (page?.field) {
      const problem = stepProblem(page.field, values);
      if (problem) setProblem(problem);
      else move(page.index + 1);
      return;
    }
    const wrong = answerProblem(card, values);
    if (wrong) setProblem(wrong);
    else answer("send", { type: "values", values });
  };
  const action =
    busy === "send"
      ? "Sending…"
      : page?.field
        ? page.index === page.total - 1
          ? "Review answers"
          : "Next"
        : card.submit;
  const summary = page?.review ? answerLines(card, values) : answered;
  const shownError = problem ?? error;
  const reconnect = !hasFields(card) && asksToReconnect(card) && !answered;
  const reconnectLinks = reconnect ? card.blocks.flatMap((block) => (block.type === "links" ? block.links : [])) : [];
  return (
    <View
      style={{
        alignSelf: "flex-start",
        width: wide ? "100%" : "96%",
        gap: 12,
        ...frame,
      }}
    >
      <T v="sub">{card.title}</T>
      {page ? (
        <View accessibilityLiveRegion="polite" style={{ gap: 6 }}>
          <T v="meta">
            {page.review ? "Review your answers" : `Question ${page.index + 1} of ${page.total}`} · Nothing sent yet
          </T>
          <View style={{ height: 4, borderRadius: 4, backgroundColor: c.line }}>
            <View
              style={{
                height: 4,
                borderRadius: 4,
                backgroundColor: c.ink,
                width: `${(100 * Math.min(page.index + 1, page.total)) / page.total}%`,
              }}
            />
          </View>
        </View>
      ) : null}
      {card.blocks.map((block, i) =>
        isField(block) ? (
          answered || (page && page.field?.id !== block.id) ? null : (
            <Field
              key={block.id}
              field={block}
              value={Object.hasOwn(draft, block.id) ? draft[block.id] : undefined}
              onChange={(v) => set(block.id, v)}
            />
          )
        ) : reconnect && block.type === "links" ? null : (
          <Display key={`block-${i}`} block={block} botId={item.botId} />
        ),
      )}
      {summary ? (
        <View style={{ padding: 12, gap: 10, borderRadius: 14, backgroundColor: c.me }}>
          {summary.map((line, i) => (
            <View key={line.id} style={{ gap: 2 }}>
              <T v="cap" color={c.onMe} style={{ opacity: 0.72 }}>
                {line.label}
              </T>
              <T color={c.onMe}>{line.blank ? "Skipped" : line.text}</T>
              {page?.review ? (
                <Button title={`Edit ${line.label}`} disabled={Boolean(busy)} onPress={() => move(i)} />
              ) : null}
            </View>
          ))}
        </View>
      ) : null}
      {shownError ? (
        <T v="meta" color={c.need}>
          {shownError}
        </T>
      ) : null}
      {needsHim(card) && !answered ? (
        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
          {page && page.index > 0 ? (
            <Button title="Back" disabled={Boolean(busy)} onPress={() => move(page.index - 1)} />
          ) : null}
          {hasFields(card) ? <Button primary title={action} disabled={Boolean(busy)} onPress={send} /> : null}
          {reconnectLinks.map((link) => (
            <Button key={link.url} primary title={link.label} onPress={() => Linking.openURL(absolute(link.url))} />
          ))}
          <Button
            title={card.dismiss}
            disabled={Boolean(busy)}
            onPress={() => answer("dismiss", { type: "dismissed" })}
          />
        </View>
      ) : null}
    </View>
  );
}

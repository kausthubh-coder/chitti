import { isBooked } from "@chitti/core/bookings.logic";
import { timeText } from "@chitti/core/dates.logic";
import {
  answerLines,
  answerProblem,
  asksToReconnect,
  assetPath,
  barWidths,
  type CardDisplay,
  type CardDraft,
  type CardField,
  checklistCount,
  drawnBlocks,
  fitsBeside,
  foldedTo,
  hasFields,
  isField,
  isOutside,
  monthGrid,
  namesItself,
  numericColumns,
  optionLetter,
  pickRangeDay,
  promptStep,
  rangeText,
  sourceHost,
  statColumns,
  stepProblem,
  tableList,
  timeChoices,
  timelineGroups,
  valuesFromDraft,
} from "@chitti/core/dynamicCard.logic";
import { pageOf } from "@chitti/core/markdown.logic";
import { placesPath } from "@chitti/core/places.logic";
import type { Booked, CardState, ChatItemOf, CustomTone, DynamicCard } from "@chitti/core/protocol";
import { Check, ChevronLeft, ChevronRight } from "lucide-react-native";
import { type ReactNode, useState } from "react";
import { Linking, Pressable, ScrollView, TextInput, View } from "react-native";
import { feel } from "../../lib/haptics";
import { getClient, getServer } from "../../lib/store";
import { FONTS, TYPE, useTheme } from "../../lib/theme";
import { ChittiImage } from "../../ui/ChittiImage";
import { IconButton, Switch, T } from "../../ui/kit";
import { Markdown } from "../../ui/Markdown";
import { BookedFace } from "../bookings/BookedFace";
import { openFile } from "../files/files";
import { Places } from "../places/Places";
import { Rows } from "./CardFacts";
import { Custom } from "./CustomBlock";
import {
  Badge,
  ButtonRow,
  Buttons,
  CardButton,
  Choice,
  Choices,
  Detail,
  Frame,
  Meter,
  Problem,
  Quiet,
  useAnswer,
} from "./cardParts";

const STATE: Record<string, { word: string; tone: CustomTone }> = {
  doing: { word: "In progress", tone: "plain" },
  blocked: { word: "Blocked", tone: "warn" },
  skipped: { word: "Skipped", tone: "quiet" },
  cancelled: { word: "Cancelled", tone: "quiet" },
  now: { word: "Now", tone: "plain" },
};
const SURE: Record<string, { word: string; tone: CustomTone }> = {
  high: { word: "Sure", tone: "good" },
  medium: { word: "Fairly sure", tone: "quiet" },
  low: { word: "Not sure", tone: "warn" },
};
const TEXT = { fontSize: 15, lineHeight: 21 };
const TABULAR = { ...TEXT, fontVariant: ["tabular-nums" as const] };

function openLink(botId: string, url: string) {
  const page = pageOf(url);
  if (page) return openFile(botId, page);
  const path = assetPath(botId, url);
  if (path) void Linking.openURL(path.startsWith("/") ? `${getServer().replace(/\/$/, "")}${path}` : path);
}

function Headed({ title, badge, over = false }: { title: string; badge?: ReactNode; over?: boolean }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 12 }}>
      <T
        color={over ? c.ink2 : c.ink}
        style={[
          TEXT,
          { flex: 1, fontFamily: over ? FONTS.regular : FONTS.medium },
          over && { textDecorationLine: "line-through" },
        ]}
      >
        {title}
      </T>
      {badge}
    </View>
  );
}

type LineProps = { title: string; note?: string; state: string; when?: string; joined?: boolean };

function Line({ title, note, state, when, joined = false }: LineProps) {
  const { c } = useTheme();
  const blocked = state === "blocked";
  const filled = state === "now" || state === "doing" || blocked;
  const over = state === "skipped" || state === "cancelled";
  return (
    <View style={{ flexDirection: "row", gap: 12 }}>
      {joined ? (
        <View
          style={{
            position: "absolute",
            top: 24,
            bottom: -12,
            left: 8,
            width: 2,
            borderRadius: 1,
            backgroundColor: c.line2,
          }}
        />
      ) : null}
      <View
        style={{
          width: 18,
          height: 18,
          marginTop: 2,
          borderRadius: 9,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: state === "done" ? c.ink2 : "transparent",
          borderWidth: state === "done" ? 0 : filled ? 5 : 1.5,
          borderColor: blocked ? c.need : filled ? c.ink : c.ink3,
        }}
      >
        {state === "done" ? <Check size={12} color={c.onInk} strokeWidth={2.5} /> : null}
      </View>
      <View style={{ flex: 1 }}>
        {when ? <Detail>{when}</Detail> : null}
        <Headed title={title} over={over} badge={STATE[state] ? <Badge {...STATE[state]!} /> : null} />
        {note ? <Detail>{note}</Detail> : null}
      </View>
    </View>
  );
}

function Fold({ total, children }: { total: number; children: (shown: number) => ReactNode }) {
  const { c } = useTheme();
  const [all, setAll] = useState(false);
  const few = foldedTo(total);
  return (
    <View>
      {children(all ? total : few)}
      {few < total ? (
        <Pressable
          onPress={() => setAll(!all)}
          accessibilityRole="button"
          accessibilityState={{ expanded: all }}
          hitSlop={{ top: 4, bottom: 8, left: 12, right: 12 }}
          style={{ alignSelf: "flex-start", paddingTop: 10, paddingBottom: 4 }}
        >
          <T v="cap" color={c.ink2} style={{ textDecorationLine: "underline" }}>
            {all ? "Show less" : `Show all ${total}`}
          </T>
        </Pressable>
      ) : null}
    </View>
  );
}

function Table({ columns, rows }: Omit<Extract<CardDisplay, { type: "table" }>, "type">) {
  const { c } = useTheme();
  const list = tableList(columns, rows);
  if (list)
    return (
      <Fold total={list.length}>
        {(shown) =>
          list.slice(0, shown).map((row, i) => (
            <View
              key={i}
              accessible
              style={{ paddingVertical: 9, gap: 1, borderTopWidth: i ? 1 : 0, borderTopColor: c.line }}
            >
              <View style={{ flexDirection: "row", alignItems: "baseline", gap: 12 }}>
                <T style={[TEXT, { flex: 1, fontFamily: FONTS.medium }]}>{row.title}</T>
                {row.aside ? <Detail>{row.aside}</Detail> : null}
              </View>
              {row.lines.map((line) => (
                <Detail key={line.label}>{line.text}</Detail>
              ))}
            </View>
          ))
        }
      </Fold>
    );
  const numeric = numericColumns(rows, columns.length);
  const widths = columns.map((column, i) => {
    const longest = Math.max(column.length, ...rows.map((row) => row[i]?.length ?? 0));
    return Math.min(Math.max(longest * 8 + 12, 56), 180);
  });
  return (
    <Fold total={rows.length}>
      {(shown) => (
        <ScrollView
          horizontal
          nestedScrollEnabled
          style={{ marginHorizontal: -14 }}
          contentContainerStyle={{ minWidth: "100%", paddingHorizontal: 16 }}
        >
          <View style={{ flexGrow: 1 }}>
            {[columns, ...rows.slice(0, shown)].map((row, r) => (
              <View key={r} style={{ flexDirection: "row", borderTopWidth: r ? 1 : 0, borderTopColor: c.line }}>
                {row.map((cell, i) => (
                  <T
                    key={i}
                    v={r ? "body" : "cap"}
                    color={r ? c.ink : c.ink2}
                    style={[
                      r ? TABULAR : { fontSize: 14, lineHeight: 20 },
                      r && !i ? { fontFamily: FONTS.medium } : null,
                      { width: widths[i], flexGrow: widths[i], paddingVertical: 8, paddingRight: 12 },
                      { textAlign: numeric[i] ? "right" : "left" },
                    ]}
                  >
                    {cell}
                  </T>
                ))}
              </View>
            ))}
          </View>
        </ScrollView>
      )}
    </Fold>
  );
}

function Display({ block, botId }: { block: Exclude<CardDisplay, Booked | { type: "places" }>; botId: string }) {
  const { c } = useTheme();
  switch (block.type) {
    case "custom":
      return <Custom block={block} botId={botId} open={(url) => openLink(botId, url)} />;
    case "text":
      return <Markdown text={block.text} color={c.ink} botId={botId} />;
    case "facts":
      return <Rows rows={block.rows.map((row) => [row.label, row.value] as const)} />;
    case "table":
      return <Table columns={block.columns} rows={block.rows} />;
    case "stats":
      return (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
          {block.items.map((stat, i) => (
            <View key={i} style={{ flexGrow: 1, flexBasis: statColumns(block.items.length) === 2 ? "40%" : 90 }}>
              <Detail>{stat.label}</Detail>
              <T v="title" style={{ fontVariant: ["tabular-nums"] }}>
                {stat.value}
              </T>
              {stat.note ? <Detail>{stat.note}</Detail> : null}
            </View>
          ))}
        </View>
      );
    case "bars": {
      const widths = barWidths(block.items);
      return (
        <View style={{ gap: 12 }}>
          {block.items.map((bar, i) => (
            <Meter key={i} large label={bar.label} text={bar.text ?? String(bar.value)} share={widths[i]!} />
          ))}
        </View>
      );
    }
    case "image": {
      const path = assetPath(botId, block.url);
      if (!path) return null;
      return (
        <Pressable disabled={!pageOf(block.url)} onPress={() => openLink(botId, block.url)} style={{ gap: 6 }}>
          <ChittiImage
            path={path}
            accessibilityLabel={block.alt}
            resizeMode="cover"
            style={{ width: "100%", aspectRatio: 16 / 10, borderRadius: 14, backgroundColor: c.sunken }}
          />
          {block.caption ? <Detail>{block.caption}</Detail> : null}
        </Pressable>
      );
    }
    case "timeline":
      return (
        <View style={{ gap: 16 }}>
          {timelineGroups(block.items).map((group, g) => (
            <View key={g} style={{ gap: 14 }}>
              {group.day ? (
                <Detail color={c.ink} style={{ fontFamily: FONTS.semibold, marginBottom: -6 }}>
                  {group.day}
                </Detail>
              ) : null}
              {group.items.map((item, i) => (
                <Line key={i} {...item} joined={i < group.items.length - 1} />
              ))}
            </View>
          ))}
        </View>
      );
    case "checklist": {
      const { done, total } = checklistCount(block.items);
      return (
        <View style={{ gap: 14 }}>
          <Meter label={`${done} of ${total} done`} share={total ? done / total : 0} />
          {block.items.map((item, i) => (
            <Line key={i} title={item.label} note={item.note} state={item.state} />
          ))}
        </View>
      );
    }
    case "findings":
      return (
        <View style={{ gap: 14 }}>
          {block.items.map((finding, i) => (
            <View key={i} style={i ? { paddingTop: 14, borderTopWidth: 1, borderTopColor: c.line } : undefined}>
              <Headed
                title={finding.claim}
                badge={finding.confidence ? <Badge {...SURE[finding.confidence]!} /> : null}
              />
              {finding.detail ? <Detail>{finding.detail}</Detail> : null}
              {finding.sources.map((source, s) => (
                <Pressable
                  key={s}
                  onPress={() => openLink(botId, source.url)}
                  accessibilityRole="link"
                  hitSlop={{ top: 4, bottom: 6 }}
                  style={{ flexDirection: "row", gap: 12, marginTop: 8 }}
                >
                  <T
                    lines={1}
                    style={{
                      flex: 1,
                      fontFamily: FONTS.medium,
                      fontSize: 14,
                      lineHeight: 20,
                      textDecorationLine: "underline",
                    }}
                  >
                    {source.label}
                  </T>
                  <Detail>{sourceHost(source.url)}</Detail>
                </Pressable>
              ))}
            </View>
          ))}
        </View>
      );
    case "changes":
      return (
        <View style={{ gap: 14 }}>
          {block.items.map((change, i) => (
            <View key={i}>
              <Detail>{change.label}</Detail>
              <View
                style={
                  fitsBeside(change.before, change.after) ? { flexDirection: "row", flexWrap: "wrap", gap: 10 } : null
                }
              >
                {change.before.trim() ? (
                  <T color={c.ink3} style={[TEXT, { textDecorationLine: "line-through" }]}>
                    {change.before}
                  </T>
                ) : null}
                <T style={[TEXT, { fontFamily: FONTS.medium }]}>{change.after.trim() || "Removed"}</T>
              </View>
              {change.note ? <Detail>{change.note}</Detail> : null}
            </View>
          ))}
        </View>
      );
    case "links":
      return (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {block.links.map((link) => (
            <CardButton
              key={link.url}
              title={link.label}
              role="link"
              onPress={() => openLink(botId, link.url)}
              style={{ flexGrow: 1, minHeight: 44, borderRadius: 12 }}
            />
          ))}
        </View>
      );
  }
}

type Value = CardDraft[string];

const WEEKDAYS = ["S", "M", "T", "W", "T", "F", "S"];
const DAY_CELL = { width: `${100 / 7}%`, height: 42, alignItems: "center", justifyContent: "center" } as const;
const longDate = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { dateStyle: "full" });

function Calendar({
  picked,
  min,
  max,
  onPick,
}: {
  picked: readonly string[];
  min?: string;
  max?: string;
  onPick: (iso: string) => void;
}) {
  const { c } = useTheme();
  const [month, setMonth] = useState(() => {
    const from = picked[0] ?? min;
    const day = from ? new Date(`${from}T12:00:00`) : new Date();
    return new Date(day.getFullYear(), day.getMonth(), 1);
  });
  const [start, end = start] = picked;
  const turn = (by: number, label: string, icon: ReactNode) => (
    <IconButton
      size={44}
      label={label}
      onPress={() => setMonth(new Date(month.getFullYear(), month.getMonth() + by, 1))}
    >
      {icon}
    </IconButton>
  );
  return (
    <View style={{ padding: 6, borderRadius: 14, backgroundColor: c.bubble2 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        {turn(-1, "Previous month", <ChevronLeft size={18} color={c.ink2} strokeWidth={1.75} />)}
        <T style={[TEXT, { fontFamily: FONTS.semibold }]}>
          {month.toLocaleDateString("en-US", { month: "long", year: "numeric" })}
        </T>
        {turn(1, "Next month", <ChevronRight size={18} color={c.ink2} strokeWidth={1.75} />)}
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
        {WEEKDAYS.map((day, i) => (
          <View key={i} style={[DAY_CELL, { height: 28 }]}>
            <Detail>{day}</Detail>
          </View>
        ))}
        {monthGrid(month.getFullYear(), month.getMonth()).map((day, i) => {
          if (!day) return <View key={i} style={DAY_CELL} />;
          const off = isOutside(day.iso, min, max);
          const on = day.iso === start || day.iso === end;
          const between = Boolean(start && end && day.iso > start && day.iso < end);
          return (
            <Pressable
              key={day.iso}
              disabled={off}
              onPress={() => {
                feel.toggle();
                onPick(day.iso);
              }}
              accessibilityRole="button"
              accessibilityLabel={longDate(day.iso)}
              accessibilityState={{ selected: on || between, disabled: off }}
              style={DAY_CELL}
            >
              <View
                key={on ? "on" : between ? "between" : "off"}
                style={{
                  width: between ? "100%" : 36,
                  height: 36,
                  borderRadius: between ? 0 : 18,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: on ? c.me : between ? c.select : "transparent",
                }}
              >
                <T color={on ? c.onMe : c.ink} style={[TABULAR, { opacity: off ? 0.35 : 1 }]}>
                  {day.day}
                </T>
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function rangeHint(field: Extract<CardField, { type: "date_range" }>, [start, end]: readonly string[]) {
  if (start && end) return rangeText(start, end, field.count);
  if (field.count === "nights") return start ? "Now pick the check-out day" : "Pick the check-in day";
  return start ? "Now pick the last day" : "Pick the first day";
}

function Control({
  field,
  value,
  onChange,
}: {
  field: CardField;
  value: Value | undefined;
  onChange: (value: Value) => void;
}) {
  const { c } = useTheme();
  const text = value === undefined ? "" : String(value);
  const picks = Array.isArray(value) ? value : value === undefined ? [] : [text];
  const long = field.type === "text_input" && field.multiline;
  switch (field.type) {
    case "choice":
    case "ranked_choice": {
      const multiple = field.type === "choice" && field.multiple;
      return (
        <Choices label={field.label}>
          {field.options.map((option, i) => {
            const on = picks.includes(option.label);
            return (
              <Choice
                key={option.label}
                role={multiple ? "checkbox" : "radio"}
                mark={optionLetter(i)}
                title={option.label}
                facts={"facts" in option ? option.facts : undefined}
                note={"why" in option ? option.why : option.note}
                first={!i}
                on={on}
                onPress={() =>
                  onChange(
                    multiple ? (on ? picks.filter((p) => p !== option.label) : [...picks, option.label]) : option.label,
                  )
                }
              />
            );
          })}
        </Choices>
      );
    }
    case "date_input":
      return <Calendar picked={picks} onPick={onChange} />;
    case "date_range":
      return (
        <>
          <Calendar
            picked={picks}
            min={field.min}
            max={field.max}
            onPick={(iso) => onChange(pickRangeDay(picks, iso))}
          />
          <View accessibilityLiveRegion="polite">
            <Detail>{rangeHint(field, picks)}</Detail>
          </View>
        </>
      );
    case "time_input":
      return (
        <ScrollView nestedScrollEnabled style={{ maxHeight: 240, marginHorizontal: -14 }}>
          <View accessibilityLabel={field.label}>
            {timeChoices(field).map((time, i) => (
              <Choice
                key={time}
                mark=""
                title={timeText(time)}
                first={!i}
                on={text === time}
                onPress={() => onChange(time)}
              />
            ))}
          </View>
        </ScrollView>
      );
    case "toggle":
      return (
        <View style={{ alignSelf: "flex-start" }}>
          <Switch on={value === true} label={field.label} onChange={onChange} />
        </View>
      );
    case "rating":
      return (
        <>
          <View accessibilityLabel={field.label} style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {Array.from({ length: field.max }, (_, i) => i + 1).map((n) => (
              <CardButton
                key={n}
                title={String(n)}
                yes={value === n}
                onPress={() => onChange(n)}
                style={{ flexGrow: 1, flexBasis: 36, minHeight: 44, borderRadius: 14, paddingHorizontal: 0 }}
              />
            ))}
          </View>
          {field.low || field.high ? (
            <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 12 }}>
              <Detail>{field.low ?? ""}</Detail>
              <Detail>{field.high ?? ""}</Detail>
            </View>
          ) : null}
        </>
      );
    default:
      return (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <TextInput
            value={text}
            onChangeText={onChange}
            multiline={long}
            maxLength={4000}
            keyboardType={field.type === "number_input" ? "decimal-pad" : "default"}
            accessibilityLabel={field.label}
            placeholder={field.type === "text_input" ? field.placeholder : undefined}
            placeholderTextColor={c.ink3}
            cursorColor={c.ink}
            selectionHandleColor={c.ink}
            style={[
              TYPE.body,
              {
                flex: 1,
                minHeight: long ? 96 : 46,
                paddingHorizontal: 14,
                paddingVertical: 10,
                borderRadius: 14,
                backgroundColor: c.bubble2,
                color: c.ink,
                textAlignVertical: long ? "top" : "center",
              },
            ]}
          />
          {field.type === "number_input" && field.unit ? <Quiet>{field.unit}</Quiet> : null}
        </View>
      );
  }
}

function Blocks({ card, botId, itemId, edge }: BlocksProps) {
  const blocks = drawnBlocks(card);
  return blocks.map((block, i) =>
    isField(block) || (block.type === "links" && asksToReconnect(card)) ? null : block.type === "places" ? (
      <Places
        key={i}
        block={block}
        path={placesPath(botId, itemId, i)}
        top={edge === "both" && i === 0}
        bottom={edge !== "none" && i === blocks.length - 1}
      />
    ) : isBooked(block) ? (
      <BookedFace key={i} block={block} divided={i > 0 && isBooked(blocks[i - 1]!)} />
    ) : (
      <Display key={i} block={block} botId={botId} />
    ),
  );
}
type BlocksProps = { card: DynamicCard; botId: string; itemId: string; edge: "none" | "bottom" | "both" };

export function ResultCard({ item, card }: { item: ChatItemOf<"card">; card: DynamicCard }) {
  const untitled = namesItself(card);
  return (
    <Frame label={card.title}>
      {untitled ? null : <T v="sub">{card.title}</T>}
      <Blocks card={card} botId={item.botId} itemId={item.id} edge={untitled ? "both" : "bottom"} />
    </Frame>
  );
}

export function DynamicForm({ asked, card, wide }: { asked: CardState; card: DynamicCard; wide?: boolean }) {
  const { c } = useTheme();
  const { busy, error, answer } = useAnswer(asked);
  const saved = { id: asked.id, botId: asked.botId, at: asked.postedAt ?? 0 };
  const [form, setForm] = useState(() => getClient().prompts.read(saved));
  const [problem, setProblem] = useState<string | null>(null);
  const { draft, step } = form;
  const page = promptStep(card, step);
  const values = valuesFromDraft(card, draft);
  const save = (next: typeof form) => {
    getClient().prompts.save(saved, next);
    setForm(next);
    setProblem(null);
  };
  const move = (to: number) => save({ step: to, draft });
  const next = () => {
    const wrong = page?.field ? stepProblem(page.field, values) : answerProblem(card, values);
    if (wrong) setProblem(wrong);
    else if (page?.field && page.total > 1) move(page.index + 1);
    else void answer({ type: "values", values });
  };
  const field = page?.field;
  const connect = asksToReconnect(card) ? card.blocks.flatMap((b) => (b.type === "links" ? b.links : [])) : [];
  return (
    <Frame label={card.title} wide={wide}>
      <T v="sub">{card.title}</T>
      <Blocks card={card} botId={asked.botId} itemId={asked.id} edge="none" />
      {page && (page.review || page.total > 1) ? (
        <View accessibilityLiveRegion="polite" style={{ flexDirection: "row", gap: 12 }}>
          {page.index > 0 && !busy ? (
            <Pressable onPress={() => move(page.index - 1)} accessibilityRole="button" hitSlop={14}>
              <T v="cap" style={{ fontFamily: FONTS.semibold }}>
                Back
              </T>
            </Pressable>
          ) : null}
          <Detail>{page.review ? "Check your answers" : `${page.index + 1} of ${page.total}`}</Detail>
        </View>
      ) : null}
      {field ? (
        <View style={{ gap: 8 }}>
          <T style={[TEXT, { fontFamily: FONTS.semibold }]}>
            {field.label}
            {field.required || field.type === "toggle" ? (
              ""
            ) : (
              <T color={c.ink3} style={TEXT}>
                {" (optional)"}
              </T>
            )}
          </T>
          <Control
            key={field.id}
            field={field}
            value={Object.hasOwn(draft, field.id) ? draft[field.id] : undefined}
            onChange={(value) => save({ step, draft: { ...draft, [field.id]: value } })}
          />
          {field.help ? <Detail>{field.help}</Detail> : null}
        </View>
      ) : null}
      {page?.review
        ? answerLines(card, values).map((line, i) => (
            <Pressable
              key={line.id}
              disabled={busy}
              onPress={() => move(i)}
              accessibilityRole="button"
              accessibilityLabel={`Change ${line.label}`}
              hitSlop={4}
              style={{ flexDirection: "row", gap: 16, minHeight: 28 }}
            >
              <T color={c.ink3} style={[TEXT, { maxWidth: "50%" }]}>
                {line.label}
              </T>
              <T style={[TEXT, { flex: 1, textAlign: "right", textDecorationLine: "underline" }]}>
                {line.blank ? "Skipped" : line.text}
              </T>
            </Pressable>
          ))
        : null}
      <Problem error={problem ?? error} />
      {hasFields(card) ? (
        <Buttons
          no={card.dismiss}
          yes={!field || page.total === 1 ? card.submit : page.index === page.total - 1 ? "Review" : "Next"}
          busy={busy}
          onNo={() => answer({ type: "dismissed" })}
          onYes={next}
        />
      ) : (
        <ButtonRow>
          <CardButton title={card.dismiss} busy={busy} onPress={() => answer({ type: "dismissed" })} />
          {connect.map((link) => (
            <CardButton key={link.url} yes title={link.label} onPress={() => openLink(asked.botId, link.url)} />
          ))}
        </ButtonRow>
      )}
    </Frame>
  );
}

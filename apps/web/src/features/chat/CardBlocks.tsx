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
import { Check, ChevronLeft, ChevronRight, Circle, CircleAlert, CircleDot, Minus } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { pathOf } from "../../lib/router";
import { openFile } from "../files/FileCards";
import "./cardBlocks.css";

type Block<T extends CardBlock["type"]> = Extract<CardBlock, { type: T }>;

function Tag({ className = "cb-tag", children }: { className?: string; children: ReactNode }) {
  return (
    <>
      <span className="cb-gap"> </span>
      <span className={className}>{children}</span>
    </>
  );
}

export function Timeline({ block }: { block: Block<"timeline"> }) {
  return (
    <div className="cb-timeline">
      {timelineGroups(block.items).map((group, g) => (
        <section key={`${group.day ?? ""}-${g}`} aria-label={group.day ?? undefined}>
          {group.day ? <h4 className="cb-day">{group.day}</h4> : null}
          <ol>
            {group.items.map((item, i) => (
              <li key={`${item.when}-${i}`} className={`cb-stop ${item.state}`}>
                <span className="cb-when">{item.when}</span>
                <span className="cb-dot" aria-hidden="true">
                  {item.state === "done" ? <Check className="i" /> : null}
                </span>
                <span className="cb-what">
                  <span className="cb-title">
                    {item.state === "cancelled" ? <span className="cb-sr">Cancelled: </span> : null}
                    {item.state === "done" ? <span className="cb-sr">Done: </span> : null}
                    {item.title}
                    {item.state === "now" ? <Tag>Now</Tag> : null}
                  </span>
                  {item.note ? <span className="cb-note">{item.note}</span> : null}
                </span>
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}

const CHECK_ICON = {
  done: <Check className="i" />,
  doing: <CircleDot className="i" />,
  todo: <Circle className="i" />,
  blocked: <CircleAlert className="i" />,
  skipped: <Minus className="i" />,
};

const CHECK_WORD = { done: "Done", doing: "In progress", todo: "To do", blocked: "Blocked", skipped: "Skipped" };

export function Checklist({ block }: { block: Block<"checklist"> }) {
  const { done, total } = checklistCount(block.items);
  return (
    <div className="cb-checklist">
      <div className="cb-progress">
        <span>
          {done} of {total} done
        </span>
        <progress value={done} max={Math.max(total, 1)} aria-label={`${done} of ${total} done`} />
      </div>
      <ul>
        {block.items.map((item, i) => (
          <li key={`${item.label}-${i}`} className={`cb-check ${item.state}`}>
            <span className="cb-mark" aria-hidden="true">
              {CHECK_ICON[item.state]}
            </span>
            <span className="cb-what">
              <span className="cb-title">
                <span className="cb-sr">{CHECK_WORD[item.state]}: </span>
                {item.label}
                {item.state === "doing" || item.state === "blocked" ? <Tag>{CHECK_WORD[item.state]}</Tag> : null}
              </span>
              {item.note ? <span className="cb-note">{item.note}</span> : null}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const SURE = { high: "High confidence", medium: "Medium confidence", low: "Low confidence" };

export function Findings({ block, botId }: { block: Block<"findings">; botId: string }) {
  return (
    <ol className="cb-findings">
      {block.items.map((finding, i) => (
        <li key={`${finding.claim}-${i}`} className="cb-finding">
          <p className="cb-claim">
            {finding.claim}
            {finding.confidence ? (
              <Tag className={`cb-sure ${finding.confidence}`}>
                <i aria-hidden="true" />
                {SURE[finding.confidence]}
              </Tag>
            ) : null}
          </p>
          {finding.detail ? <p className="cb-note">{finding.detail}</p> : null}
          <ul className="cb-sources" aria-label="Sources">
            {finding.sources.map((source, s) => {
              const page = pageOf(source.url);
              const body = (
                <>
                  <span className="cb-num">{s + 1}</span>
                  <span className="cb-src">{source.label}</span>
                  <span className="cb-host">{sourceHost(source.url)}</span>
                </>
              );
              return (
                <li key={`${source.url}-${s}`}>
                  {page ? (
                    <a href={pathOf({ name: "bot", botId, page })} onClick={(e) => openFile(e, botId, page)}>
                      {body}
                    </a>
                  ) : (
                    <a href={source.url} target="_blank" rel="noreferrer noopener">
                      {body}
                    </a>
                  )}
                </li>
              );
            })}
          </ul>
        </li>
      ))}
    </ol>
  );
}

export function Changes({ block }: { block: Block<"changes"> }) {
  return (
    <dl className="cb-changes">
      {block.items.map((change, i) => {
        const added = !change.before.trim();
        const removed = !change.after.trim();
        return (
          <div key={`${change.label}-${i}`} className="cb-change">
            <dt>{change.label}</dt>
            <dd>
              <span className="cb-diff">
                {added ? (
                  <span className="cb-tag">New</span>
                ) : (
                  <del>
                    <span className="cb-sr">Before: </span>
                    {change.before}
                  </del>
                )}
                {removed ? (
                  <span className="cb-tag">Removed</span>
                ) : (
                  <ins>
                    {added ? null : <span className="cb-arrow" aria-hidden="true" />}
                    <span className="cb-sr">After: </span>
                    {change.after}
                  </ins>
                )}
              </span>
              {change.note ? <span className="cb-note">{change.note}</span> : null}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

type FieldProps<T extends CardField["type"]> = {
  field: Extract<CardField, { type: T }>;
  value: CardDraft[string] | undefined;
  groupId: string;
  onChange: (value: CardDraft[string]) => void;
};

function Legend({ field }: { field: CardField }) {
  return (
    <legend className="dyn-label">
      {field.label}
      {field.required ? null : <em> (optional)</em>}
    </legend>
  );
}

function Help({ field, id }: { field: CardField; id: string }) {
  return field.help ? (
    <p className="dyn-help" id={id}>
      {field.help}
    </p>
  ) : null;
}

export function RankedChoice({ field, value, groupId, onChange }: FieldProps<"ranked_choice">) {
  return (
    <fieldset className="dyn-field" aria-describedby={field.help ? `${groupId}-help` : undefined}>
      <Legend field={field} />
      <div className="cb-ranked">
        {field.options.map((option, i) => {
          const on = value === option.label;
          return (
            <label key={option.label} className={`cb-rank press${on ? " on" : ""}`}>
              <input
                className="dyn-native"
                type="radio"
                name={groupId}
                checked={on}
                onChange={() => onChange(option.label)}
              />
              <span className="cb-place" aria-hidden="true">
                {on ? <Check className="i s" /> : i + 1}
              </span>
              <span className="cb-rankx">
                <span className="cb-title">
                  {option.label}
                  {i === 0 ? <Tag>Top pick</Tag> : null}
                </span>
                <span className="cb-why">{option.why}</span>
                {option.facts.length ? (
                  <span className="cb-facts">
                    {option.facts.map((fact, f) => (
                      <span key={`${fact}-${f}`}>{fact}</span>
                    ))}
                  </span>
                ) : null}
              </span>
            </label>
          );
        })}
      </div>
      <Help field={field} id={`${groupId}-help`} />
    </fieldset>
  );
}

function Chips({
  name,
  times,
  value,
  label,
  onPick,
}: {
  name: string;
  times: { key: string; text: string }[];
  value: string | null;
  label: string;
  onPick: (key: string) => void;
}) {
  return (
    <div className="cb-chips" role="radiogroup" aria-label={label}>
      {times.map((time) => (
        <label key={time.key} className={`cb-chip press${value === time.key ? " on" : ""}`}>
          <input
            className="dyn-native"
            type="radio"
            name={name}
            checked={value === time.key}
            onChange={() => onPick(time.key)}
          />
          {time.text}
        </label>
      ))}
    </div>
  );
}

const SHORT_LIST = 16;

export function TimeField({ field, value, groupId, onChange }: FieldProps<"time_input">) {
  const times = timeChoices(field);
  const picked = typeof value === "string" && times.includes(value) ? value : null;
  const groups = timeGroups(times);
  const [hour, setHour] = useState(() => groups.find((g) => picked && g.times.includes(picked))?.hour ?? null);
  const minutes = groups.find((g) => g.hour === hour)?.times ?? [];
  const hours = useRef<HTMLDivElement>(null);
  const hourIndex = groups.findIndex((g) => g.hour === hour);
  useEffect(() => {
    const row = hours.current?.firstElementChild;
    const on = row?.children[hourIndex];
    if (!row || !on) return;
    const box = row.getBoundingClientRect();
    const chip = on.getBoundingClientRect();
    const edge = 12;
    if (chip.left < box.left + edge) row.scrollLeft -= box.left + edge - chip.left;
    else if (chip.right > box.right - edge) row.scrollLeft += chip.right - box.right + edge;
  }, [hourIndex]);
  return (
    <fieldset className="dyn-field" aria-describedby={field.help ? `${groupId}-help` : undefined}>
      <Legend field={field} />
      {times.length <= SHORT_LIST ? (
        <Chips
          name={groupId}
          label={field.label}
          value={picked}
          times={times.map((t) => ({ key: t, text: timeText(t) }))}
          onPick={onChange}
        />
      ) : (
        <div className="cb-timepick" ref={hours}>
          <Chips
            name={`${groupId}-hour`}
            label="Hour"
            value={hour}
            times={groups.map((g) => ({ key: g.hour, text: g.hour }))}
            onPick={(next) => {
              setHour(next);
              const first = groups.find((g) => g.hour === next)?.times[0];
              if (first) onChange(first);
            }}
          />
          {minutes.length > 1 ? (
            <Chips
              name={`${groupId}-minute`}
              label="Minute"
              value={picked}
              times={minutes.map((t) => ({ key: t, text: timeText(t) }))}
              onPick={onChange}
            />
          ) : null}
        </div>
      )}
      <Help field={field} id={`${groupId}-help`} />
    </fieldset>
  );
}

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

const longDate = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });

const shortDate = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });

const isoOf = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

const shift = (iso: string, days: number) => {
  const date = new Date(`${iso}T12:00:00`);
  date.setDate(date.getDate() + days);
  return isoOf(date);
};

const ARROWS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

const countWord = (n: number, count: "days" | "nights") =>
  `${n} ${count === "nights" ? (n === 1 ? "night" : "nights") : n === 1 ? "day" : "days"}`;

function rangeHint(range: readonly string[], field: FieldProps<"date_range">["field"]): ReactNode {
  const [start, end] = range;
  const nights = field.count === "nights";
  const most = field.max_length;
  if (!start) return nights ? "Pick the check-in date" : "Pick the first day";
  if (!end) {
    const ask = nights
      ? `Check-in ${shortDate(start)}. Now pick check-out`
      : `From ${shortDate(start)}. Now pick the last day`;
    return most ? `${ask}, up to ${countWord(most, field.count)}` : ask;
  }
  const n = rangeLength(start, end, field.count);
  return (
    <>
      <b>
        {shortDate(start)} – {shortDate(end)}
      </b>
      {` · ${countWord(n, field.count)}`}
      {most && n > most ? <span className="cb-over">{`Pick up to ${countWord(most, field.count)}`}</span> : null}
    </>
  );
}

export function DateRangeField({ field, value, groupId, onChange }: FieldProps<"date_range">) {
  const range = Array.isArray(value) ? value : [];
  const anchor = range[0] ?? field.min ?? isoOf(new Date());
  const [shown, setShown] = useState(() => ({
    year: Number(anchor.slice(0, 4)),
    month: Number(anchor.slice(5, 7)) - 1,
  }));
  const [focus, setFocus] = useState(anchor);
  const grid = useRef<HTMLDivElement>(null);
  const days = monthGrid(shown.year, shown.month);
  const title = new Date(shown.year, shown.month, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });
  const move = (by: number) => {
    const next = new Date(shown.year, shown.month + by, 1);
    setShown({ year: next.getFullYear(), month: next.getMonth() });
  };
  const inMonth = days.some((d) => d?.iso === focus);
  const tabbable = inMonth ? focus : (days.find((d) => d && !isOutside(d.iso, field.min, field.max))?.iso ?? null);
  const keys = (e: KeyboardEvent<HTMLButtonElement>, iso: string) => {
    const by = ARROWS[e.key];
    if (by === undefined) return;
    e.preventDefault();
    const next = shift(iso, by);
    if (isOutside(next, field.min, field.max)) return;
    setFocus(next);
    const date = new Date(`${next}T12:00:00`);
    if (date.getMonth() !== shown.month) setShown({ year: date.getFullYear(), month: date.getMonth() });
    requestAnimationFrame(() => grid.current?.querySelector<HTMLButtonElement>(`[data-iso="${next}"]`)?.focus());
  };
  return (
    <fieldset className="dyn-field" aria-describedby={field.help ? `${groupId}-help` : undefined}>
      <Legend field={field} />
      <div className="cb-cal">
        <div className="cb-month">
          <button type="button" className="cb-nav press" aria-label="Previous month" onClick={() => move(-1)}>
            <ChevronLeft className="i" />
          </button>
          <span aria-live="polite">{title}</span>
          <button type="button" className="cb-nav press" aria-label="Next month" onClick={() => move(1)}>
            <ChevronRight className="i" />
          </button>
        </div>
        <div className="cb-grid" ref={grid}>
          {WEEKDAYS.map((day) => (
            <span key={day} className="cb-wd" aria-hidden="true">
              {day}
            </span>
          ))}
          {days.map((day, i) => {
            if (!day) return <span key={`lead-${i}`} />;
            const mark = rangeMark(range, day.iso);
            const off = isOutside(day.iso, field.min, field.max);
            return (
              <button
                key={day.iso}
                type="button"
                data-iso={day.iso}
                className={`cb-dayc${mark ? ` ${mark}` : ""}${mark && (!range[1] || range[0] === range[1]) ? " solo" : ""}${i % 7 === 0 ? " sun" : i % 7 === 6 ? " sat" : ""}`}
                disabled={off}
                tabIndex={day.iso === tabbable ? 0 : -1}
                aria-pressed={mark === "start" || mark === "end"}
                aria-label={`${longDate(day.iso)}${mark === "start" ? ", start" : mark === "end" ? ", end" : mark === "between" ? ", in range" : ""}`}
                onKeyDown={(e) => keys(e, day.iso)}
                onClick={() => {
                  setFocus(day.iso);
                  onChange(pickRangeDay(range, day.iso));
                }}
              >
                <span>{day.day}</span>
              </button>
            );
          })}
        </div>
        <p className="cb-rangehint" aria-live="polite">
          {rangeHint(range, field)}
        </p>
      </div>
      <Help field={field} id={`${groupId}-help`} />
    </fieldset>
  );
}

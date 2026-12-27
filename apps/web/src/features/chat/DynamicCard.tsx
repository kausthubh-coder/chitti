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
  namesItself,
  numericColumns,
  optionLetter,
  promptStep,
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
import type { CardState, ChatItemOf, CustomTone, DynamicCard } from "@chitti/core/protocol";
import { Check } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { client } from "../../lib/store";
import { Markdown } from "../../ui/Markdown";
import { BookedFace } from "../bookings/BookedFace";
import { ChatImage } from "../files/ChatImage";
import { Places } from "../places/Places";
import { Buttons, useAnswer } from "./Card";
import { Rows } from "./CardFacts";
import { CardLink } from "./CardLink";
import { Custom } from "./CustomBlock";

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

const Badge = ({ word, tone }: { word: string; tone: CustomTone }) => (
  <em className="cbadge" data-tone={tone}>
    {word}
  </em>
);

function Line({ title, note, state, when }: { title: string; note?: string; state: string; when?: string }) {
  return (
    <li data-state={state}>
      <i aria-hidden="true">{state === "done" ? <Check className="i s" /> : null}</i>
      <div>
        {when ? <time>{when}</time> : null}
        <p>
          <b>{title}</b>
          {STATE[state] ? <Badge {...STATE[state]!} /> : null}
        </p>
        {note ? <small>{note}</small> : null}
      </div>
    </li>
  );
}

function Fold({ total, children }: { total: number; children: (shown: number) => ReactNode }) {
  const [all, setAll] = useState(false);
  const few = foldedTo(total);
  return (
    <>
      {children(all ? total : few)}
      {few < total ? (
        <button type="button" className="cshowall" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show less" : `Show all ${total}`}
        </button>
      ) : null}
    </>
  );
}

function Table({ columns, rows }: Omit<Extract<CardDisplay, { type: "table" }>, "type">) {
  const list = tableList(columns, rows);
  if (list)
    return (
      <Fold total={list.length}>
        {(shown) => (
          <ul className="crows">
            {list.slice(0, shown).map((row, i) => (
              <li key={i}>
                <b>{row.title}</b>
                {row.aside ? <span>{row.aside}</span> : null}
                {row.lines.map((line) => (
                  <small key={line.label}>{line.text}</small>
                ))}
              </li>
            ))}
          </ul>
        )}
      </Fold>
    );
  const numeric = numericColumns(rows, columns.length);
  const cell = (i: number) => (numeric[i] ? "num" : undefined);
  return (
    <Fold total={rows.length}>
      {(shown) => (
        <div className="ctable" data-sideways>
          <table>
            <thead>
              <tr>
                {columns.map((column, i) => (
                  <th key={i} scope="col" className={cell(i)}>
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, shown).map((row, r) => (
                <tr key={r}>
                  {row.map((value, i) => (
                    <td key={i} className={cell(i)}>
                      {value}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Fold>
  );
}

function Display({
  block,
  botId,
  itemId,
  index,
}: {
  block: CardDisplay;
  botId: string;
  itemId: string;
  index: number;
}) {
  switch (block.type) {
    case "places":
      return <Places block={block} path={placesPath(botId, itemId, index)} />;
    case "booking":
    case "flight":
      return <BookedFace block={block} />;
    case "custom":
      return <Custom block={block} botId={botId} />;
    case "text":
      return <Markdown text={block.text} botId={botId} />;
    case "facts":
      return <Rows rows={block.rows.map((row) => [row.label, row.value] as const)} />;
    case "table":
      return <Table columns={block.columns} rows={block.rows} />;
    case "stats":
      return (
        <div className="cstats" style={{ gridTemplateColumns: `repeat(${statColumns(block.items.length)}, 1fr)` }}>
          {block.items.map((stat, i) => (
            <p key={i}>
              <small>{stat.label}</small>
              <b>{stat.value}</b>
              {stat.note ? <small>{stat.note}</small> : null}
            </p>
          ))}
        </div>
      );
    case "bars": {
      const widths = barWidths(block.items);
      return (
        <div className="cbars">
          {block.items.map((bar, i) => (
            <p key={i} className="cmeter">
              <span>{bar.label}</span>
              <span>{bar.text ?? bar.value}</span>
              <i aria-hidden="true">
                <i style={{ width: `${widths[i]! * 100}%` }} />
              </i>
            </p>
          ))}
        </div>
      );
    }
    case "image": {
      const src = assetPath(botId, block.url);
      if (!src) return null;
      const image = <ChatImage src={src} alt={block.alt} />;
      return (
        <figure className="cimage">
          {pageOf(block.url) ? (
            <CardLink botId={botId} url={block.url}>
              {image}
            </CardLink>
          ) : (
            image
          )}
          {block.caption ? <figcaption>{block.caption}</figcaption> : null}
        </figure>
      );
    }
    case "timeline":
      return (
        <div className="clist times">
          {timelineGroups(block.items).map((group, g) => (
            <section key={g}>
              {group.day ? <h4>{group.day}</h4> : null}
              <ol>
                {group.items.map((item, i) => (
                  <Line key={i} {...item} />
                ))}
              </ol>
            </section>
          ))}
        </div>
      );
    case "checklist": {
      const { done, total } = checklistCount(block.items);
      return (
        <div className="clist">
          <p className="cmeter">
            <span>
              {done} of {total} done
            </span>
            <i aria-hidden="true">
              <i style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
            </i>
          </p>
          <ul>
            {block.items.map((item, i) => (
              <Line key={i} title={item.label} note={item.note} state={item.state} />
            ))}
          </ul>
        </div>
      );
    }
    case "findings":
      return (
        <ol className="cfindings">
          {block.items.map((finding, i) => (
            <li key={i}>
              <p>
                <b>{finding.claim}</b>
                {finding.confidence ? <Badge {...SURE[finding.confidence]!} /> : null}
              </p>
              {finding.detail ? <small>{finding.detail}</small> : null}
              {finding.sources.map((source, s) => (
                <CardLink key={s} botId={botId} url={source.url}>
                  {source.label}
                  <small>{sourceHost(source.url)}</small>
                </CardLink>
              ))}
            </li>
          ))}
        </ol>
      );
    case "changes":
      return (
        <dl className="cchanges">
          {block.items.map((change, i) => (
            <div key={i} className={fitsBeside(change.before, change.after) ? "beside" : undefined}>
              <dt>{change.label}</dt>
              <dd>
                {change.before.trim() ? <del>{change.before}</del> : null}
                <ins>{change.after.trim() || "Removed"}</ins>
                {change.note ? <small>{change.note}</small> : null}
              </dd>
            </div>
          ))}
        </dl>
      );
    case "links":
      return (
        <div className="clinks">
          {block.links.map((link) => (
            <CardLink key={link.url} botId={botId} url={link.url} className="cbtn">
              {link.label}
            </CardLink>
          ))}
        </div>
      );
  }
}

type Value = CardDraft[string];

function DateRange({
  field,
  value,
  id,
  onChange,
}: {
  field: Extract<CardField, { type: "date_range" }>;
  value: Value | undefined;
  id: string;
  onChange: (value: Value) => void;
}) {
  const [start = "", end = ""] = Array.isArray(value) ? value : [];
  const nights = field.count === "nights";
  return (
    <div className="crange">
      <label>
        {nights ? "Check in" : "First day"}
        <input
          id={id}
          className="in"
          type="date"
          min={field.min}
          max={field.max}
          value={start}
          onChange={({ target }) =>
            onChange(target.value ? (end && end >= target.value ? [target.value, end] : [target.value]) : [])
          }
        />
      </label>
      <label>
        {nights ? "Check out" : "Last day"}
        <input
          className="in"
          type="date"
          min={start || field.min}
          max={field.max}
          disabled={!start}
          value={end}
          onChange={({ target }) => onChange(target.value ? [start, target.value] : [start])}
        />
      </label>
    </div>
  );
}

function Choices({
  field,
  value,
  id,
  onChange,
}: {
  field: Extract<CardField, { options: unknown }>;
  value: Value | undefined;
  id: string;
  onChange: (value: Value) => void;
}) {
  const multiple = field.type === "choice" && field.multiple;
  const picks = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
  return (
    <div className="cops">
      {field.options.map((option, i) => {
        const on = picks.includes(option.label);
        const note = "why" in option ? option.why : option.note;
        const facts = "facts" in option ? option.facts : [];
        return (
          <label key={option.label} className={on ? "cop on" : "cop"}>
            <input
              id={i ? undefined : id}
              type={multiple ? "checkbox" : "radio"}
              name={id}
              checked={on}
              onChange={() =>
                onChange(
                  multiple ? (on ? picks.filter((p) => p !== option.label) : [...picks, option.label]) : option.label,
                )
              }
            />
            <i>{on ? <Check className="i s" /> : optionLetter(i)}</i>
            <span>
              {option.label}
              {facts.length ? <small className="cofacts">{facts.join(" · ")}</small> : null}
              {note ? <small>{note}</small> : null}
            </span>
          </label>
        );
      })}
    </div>
  );
}

function Control({
  field,
  value,
  id,
  onChange,
}: {
  field: CardField;
  value: Value | undefined;
  id: string;
  onChange: (value: Value) => void;
}) {
  const text = value === undefined ? "" : String(value);
  switch (field.type) {
    case "choice":
    case "ranked_choice":
      return <Choices field={field} value={value} id={id} onChange={onChange} />;
    case "date_range":
      return <DateRange field={field} value={value} id={id} onChange={onChange} />;
    case "toggle":
      return (
        <button
          type="button"
          role="switch"
          aria-checked={value === true}
          aria-label={field.label}
          className="switch"
          onClick={() => onChange(value !== true)}
        >
          <span className="sw" aria-hidden="true">
            <i />
          </span>
        </button>
      );
    case "time_input":
      return (
        <select id={id} className="in" value={text} onChange={(e) => onChange(e.target.value)}>
          <option value="">Pick a time</option>
          {timeChoices(field).map((time) => (
            <option key={time} value={time}>
              {timeText(time)}
            </option>
          ))}
        </select>
      );
    case "rating":
      return (
        <>
          <div className="crate" role="radiogroup" aria-label={field.label}>
            {Array.from({ length: field.max }, (_, i) => i + 1).map((n) => (
              <label key={n} className={value === n ? "on" : undefined}>
                <input
                  id={n === 1 ? id : undefined}
                  type="radio"
                  name={id}
                  checked={value === n}
                  onChange={() => onChange(n)}
                />
                {n}
              </label>
            ))}
          </div>
          {field.low || field.high ? (
            <p className="cends">
              <span>{field.low}</span>
              <span>{field.high}</span>
            </p>
          ) : null}
        </>
      );
    case "text_input":
      if (field.multiline)
        return (
          <textarea
            id={id}
            className="in ta"
            rows={3}
            maxLength={4000}
            placeholder={field.placeholder}
            value={text}
            onChange={(e) => onChange(e.target.value)}
          />
        );
  }
  return (
    <span className="cunit">
      <input
        id={id}
        className="in"
        type={field.type === "date_input" ? "date" : "text"}
        inputMode={field.type === "number_input" ? "decimal" : undefined}
        maxLength={4000}
        placeholder={field.type === "text_input" ? field.placeholder : undefined}
        value={text}
        onChange={(e) => onChange(e.target.value)}
      />
      {field.type === "number_input" ? field.unit : null}
    </span>
  );
}

function Blocks({ card, botId, itemId }: { card: DynamicCard; botId: string; itemId: string }) {
  return drawnBlocks(card).map((block, i) =>
    isField(block) || (block.type === "links" && asksToReconnect(card)) ? null : (
      <Display key={i} block={block} botId={botId} itemId={itemId} index={i} />
    ),
  );
}

export function ResultCard({ item, card }: { item: ChatItemOf<"card">; card: DynamicCard }) {
  return (
    <section className="acard" id={`request-${item.id}`} aria-label={card.title}>
      {namesItself(card) ? null : <p className="ct">{card.title}</p>}
      <Blocks card={card} botId={item.botId} itemId={item.id} />
    </section>
  );
}

export function DynamicForm({ asked, card }: { asked: CardState; card: DynamicCard }) {
  const { busy, error, answer } = useAnswer(asked);
  const saved = { id: asked.id, botId: asked.botId, at: asked.postedAt ?? 0 };
  const [form, setForm] = useState(() => client.prompts.read(saved));
  const [problem, setProblem] = useState<string | null>(null);
  const root = useRef<HTMLElement>(null);
  const { draft, step } = form;
  const page = promptStep(card, step);
  const values = valuesFromDraft(card, draft);
  const save = (next: typeof form) => {
    client.prompts.save(saved, next);
    setForm(next);
    setProblem(null);
  };
  const move = (to: number) => {
    save({ step: to, draft });
    requestAnimationFrame(() =>
      root.current
        ?.querySelector<HTMLElement>(":is(.cfield :is(input, select, textarea, button), .ckv button)")
        ?.focus(),
    );
  };
  const next = () => {
    const wrong = page?.field ? stepProblem(page.field, values) : answerProblem(card, values);
    if (wrong) setProblem(wrong);
    else if (page?.field && page.total > 1) move(page.index + 1);
    else void answer({ type: "values", values });
  };
  const field = page?.field;
  const id = `${asked.id}-${field?.id}`;
  const connect = asksToReconnect(card) ? card.blocks.flatMap((b) => (b.type === "links" ? b.links : [])) : [];
  return (
    <section className="acard" id={`request-${asked.id}`} aria-label={card.title} ref={root}>
      <p className="ct">{card.title}</p>
      <Blocks card={card} botId={asked.botId} itemId={asked.id} />
      {page && (page.review || page.total > 1) ? (
        <div className="cstep">
          {page.index > 0 && !busy ? (
            <button type="button" onClick={() => move(page.index - 1)}>
              Back
            </button>
          ) : null}
          {page.review ? "Check your answers" : `${page.index + 1} of ${page.total}`}
        </div>
      ) : null}
      {field ? (
        <div className="cfield">
          <label htmlFor={id}>
            {field.label}
            {field.required || field.type === "toggle" ? null : <small> (optional)</small>}
          </label>
          <Control
            field={field}
            value={Object.hasOwn(draft, field.id) ? draft[field.id] : undefined}
            id={id}
            onChange={(value) => save({ step, draft: { ...draft, [field.id]: value } })}
          />
          {field.help ? <p className="cd">{field.help}</p> : null}
        </div>
      ) : null}
      {page?.review ? (
        <dl className="ckv">
          {answerLines(card, values).map((line, i) => (
            <div key={line.id}>
              <dt>{line.label}</dt>
              <dd>
                <button type="button" disabled={busy} aria-label={`Change ${line.label}`} onClick={() => move(i)}>
                  {line.blank ? "Skipped" : line.text}
                </button>
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {(problem ?? error) ? (
        <p className="cwarn" role="alert">
          {problem ?? error}
        </p>
      ) : null}
      {hasFields(card) ? (
        <Buttons
          no={card.dismiss}
          yes={!field || page.total === 1 ? card.submit : page.index === page.total - 1 ? "Review" : "Next"}
          busy={busy}
          onNo={() => answer({ type: "dismissed" })}
          onYes={next}
        />
      ) : (
        <div className="cbtns">
          <button type="button" className="cbtn" disabled={busy} onClick={() => answer({ type: "dismissed" })}>
            {card.dismiss}
          </button>
          {connect.map((link) => (
            <a key={link.url} className="cbtn yes" href={link.url} target="_blank" rel="noreferrer">
              {link.label}
            </a>
          ))}
        </div>
      )}
    </section>
  );
}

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
  numericColumns,
  optionLetter,
  promptStep,
  stepProblem,
  valuesFromDraft,
} from "@chitti/core/dynamicCard.logic";
import { pageOf } from "@chitti/core/markdown.logic";
import type { CardAnswer, CardBlock, ChatItemOf, DynamicCard } from "@chitti/core/protocol";
import { Toggle } from "bubli";
import { Check } from "lucide-react";
import { useRef, useState } from "react";
import { client } from "../../lib/store";
import "./questions.css";
import { pathOf } from "../../lib/router";
import { Bubble, Film } from "../../ui/bubbles";
import { Markdown } from "../../ui/Markdown";
import { ChatImage } from "../files/ChatImage";
import { openFile } from "../files/FileCards";
import { Changes, Checklist, DateRangeField, Findings, RankedChoice, TimeField, Timeline } from "./CardBlocks";

function Display({ block, botId }: { block: Exclude<CardBlock, CardField>; botId: string }) {
  switch (block.type) {
    case "text":
      return <Markdown text={block.text} botId={botId} />;
    case "facts":
      return (
        <div className="rows">
          <dl className="kv">
            {block.rows.map((row, i) => (
              <div key={`${row.label}-${i}`} className="kvr">
                <dt>{row.label}</dt>
                <dd>{row.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      );
    case "table": {
      const numeric = numericColumns(block.rows, block.columns.length);
      return (
        <div className="dyn-table">
          <table>
            <thead>
              <tr>
                {block.columns.map((column, i) => (
                  <th key={`${column}-${i}`} scope="col" className={numeric[i] ? "num" : undefined}>
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, r) => (
                <tr key={`row-${r}`}>
                  {row.map((cell, i) => (
                    <td key={`cell-${i}`} className={numeric[i] ? "num" : undefined}>
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    case "stats":
      return (
        <div className="dyn-stats">
          {block.items.map((stat, i) => (
            <div key={`${stat.label}-${i}`} className="dyn-stat">
              <span className="cap">{stat.label}</span>
              <span className="num">{stat.value}</span>
              {stat.note ? <span className="sub">{stat.note}</span> : null}
            </div>
          ))}
        </div>
      );
    case "bars": {
      const widths = barWidths(block.items);
      return (
        <div className="dyn-bars">
          {block.items.map((bar, i) => (
            <div key={`${bar.label}-${i}`} className="dyn-bar">
              <span className="lab">{bar.label}</span>
              <span className="track">
                <i style={{ width: `${Math.max(widths[i]! * 100, 1)}%` }} />
              </span>
              <span className="val">{bar.text ?? bar.value}</span>
            </div>
          ))}
        </div>
      );
    }
    case "image": {
      const src = assetPath(botId, block.url);
      const page = pageOf(block.url);
      if (!src) return null;
      const img = <ChatImage src={src} alt={block.alt} />;
      return (
        <figure className="dyn-image">
          {page ? (
            <a href={pathOf({ name: "bot", botId, page })} onClick={(e) => openFile(e, botId, page)}>
              {img}
            </a>
          ) : (
            img
          )}
          {block.caption ? <figcaption>{block.caption}</figcaption> : null}
        </figure>
      );
    }
    case "timeline":
      return <Timeline block={block} />;
    case "checklist":
      return <Checklist block={block} />;
    case "findings":
      return <Findings block={block} botId={botId} />;
    case "changes":
      return <Changes block={block} />;
    case "links":
      return (
        <div className="acts">
          {block.links.map((link) => {
            const href = assetPath(botId, link.url);
            const page = pageOf(link.url);
            if (page)
              return (
                <a
                  key={link.url}
                  className="btn press"
                  href={pathOf({ name: "bot", botId, page })}
                  onClick={(e) => openFile(e, botId, page)}
                >
                  <Film />
                  {link.label}
                </a>
              );
            return href ? (
              <a key={link.url} className="btn press" href={href} target="_blank" rel="noreferrer">
                <Film />
                {link.label}
              </a>
            ) : null;
          })}
        </div>
      );
  }
}

function ToggleField({ on, label, onChange }: { on: boolean; label: string; onChange: (on: boolean) => void }) {
  return (
    <div className="signin-save">
      <Toggle color="oklch(62% 0.15 150)" checked={on} aria-label={label} onCheckedChange={onChange} />
      {label}
    </div>
  );
}

function Field({
  field,
  value,
  groupId,
  onChange,
}: {
  field: CardField;
  value: CardDraft[string] | undefined;
  groupId: string;
  onChange: (value: CardDraft[string]) => void;
}) {
  const help = field.help ? <p className="dyn-help">{field.help}</p> : null;
  const name = (
    <>
      {field.label}
      {field.required ? null : <em> (optional)</em>}
    </>
  );
  if (field.type === "ranked_choice")
    return <RankedChoice field={field} value={value} groupId={groupId} onChange={onChange} />;
  if (field.type === "time_input")
    return <TimeField field={field} value={value} groupId={groupId} onChange={onChange} />;
  if (field.type === "date_range")
    return <DateRangeField field={field} value={value} groupId={groupId} onChange={onChange} />;
  if (field.type === "toggle")
    return (
      <div className="dyn-field">
        <ToggleField on={value === true} label={field.label} onChange={onChange} />
        {help}
      </div>
    );
  if (field.type === "text_input" || field.type === "number_input" || field.type === "date_input") {
    const text = value === undefined ? "" : String(value);
    return (
      <div className="fl dyn-field">
        <label className="dyn-label" htmlFor={groupId}>
          {name}
        </label>
        {field.type === "text_input" && field.multiline ? (
          <textarea
            id={groupId}
            className="in ta"
            rows={3}
            maxLength={4000}
            placeholder={field.placeholder}
            value={text}
            onChange={(e) => onChange(e.target.value)}
          />
        ) : field.type === "number_input" ? (
          <span className="dyn-unit">
            <input
              id={groupId}
              className="in"
              inputMode="decimal"
              value={text}
              onChange={(e) => onChange(e.target.value)}
            />
            {field.unit ? <span>{field.unit}</span> : null}
          </span>
        ) : (
          <input
            id={groupId}
            className="in"
            type={field.type === "date_input" ? "date" : "text"}
            maxLength={4000}
            placeholder={field.type === "text_input" ? field.placeholder : undefined}
            value={text}
            onChange={(e) => onChange(e.target.value)}
          />
        )}
        {help}
      </div>
    );
  }
  if (field.type === "rating") {
    const numbers = Array.from({ length: field.max }, (_, i) => i + 1);
    return (
      <fieldset className="dyn-field">
        <legend className="dyn-label">{name}</legend>
        <div className="dyn-scale">
          {numbers.map((n) => (
            <label key={n} className={`dyn-num press${value === n ? " on" : ""}`}>
              <input
                className="dyn-native"
                type="radio"
                name={groupId}
                checked={value === n}
                onChange={() => onChange(n)}
              />
              {n}
            </label>
          ))}
        </div>
        {field.low || field.high ? (
          <p className="dyn-ends">
            <span>{field.low}</span>
            <span>{field.high}</span>
          </p>
        ) : null}
        {help}
      </fieldset>
    );
  }
  const picks = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
  return (
    <fieldset className="dyn-field">
      <legend className="dyn-label">{name}</legend>
      <div className="rows">
        {field.options.map((option, i) => {
          const on = picks.includes(option.label);
          return (
            <label key={option.label} className={`opt${on ? " on" : ""}`}>
              <input
                className="dyn-native"
                type={field.multiple ? "checkbox" : "radio"}
                name={groupId}
                checked={on}
                onChange={() =>
                  onChange(
                    field.multiple
                      ? on
                        ? picks.filter((p) => p !== option.label)
                        : [...picks, option.label]
                      : option.label,
                  )
                }
              />
              <span className="k">{on ? <Check className="i s" /> : optionLetter(i)}</span>
              <span className="optx">
                {option.label}
                {option.note ? <small>{option.note}</small> : null}
              </span>
            </label>
          );
        })}
      </div>
      {help}
    </fieldset>
  );
}

export function DynamicCardView({
  item,
  card,
  busy,
  error,
  answer,
}: {
  item: ChatItemOf<"card">;
  card: DynamicCard;
  busy: string | null;
  error: string | null;
  answer: (key: string, value: CardAnswer) => void;
}) {
  const holder = useRef<HTMLDivElement>(null);
  const [form, setForm] = useState(() => client.prompts.read(item));
  const { draft, step } = form;
  const [problem, setProblem] = useState<string | null>(null);
  if (item.answer && item.answer.type !== "values") return null;
  const answered = item.answer ? answerLines(card, item.answer.values).filter((l) => !l.blank) : null;
  const page = answered ? null : promptStep(card, step);
  const values = valuesFromDraft(card, draft);
  const save = (next: typeof form) => {
    if (busy) return;
    client.prompts.save(item, next);
    setForm(next);
    setProblem(null);
  };
  const set = (id: string, value: CardDraft[string]) => save({ step, draft: { ...draft, [id]: value } });
  const move = (nextStep: number) => {
    save({ step: nextStep, draft });
    requestAnimationFrame(() => {
      const root = holder.current;
      const target =
        root?.querySelector<HTMLElement>(".dyn-field .cb-dayc[tabindex='0']") ??
        root?.querySelector<HTMLElement>(
          ".dyn-field input:checked,.dyn-field input:not([type=radio]):not([type=checkbox]),.dyn-field textarea,.dyn-field button",
        ) ??
        root?.querySelector<HTMLElement>(".dyn-field input,.dyn-edit");
      target?.focus({ preventScroll: true });
      const part = root?.querySelector(".dyn-progress");
      part?.scrollIntoView({ block: "nearest" });
    });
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
    <div className="msg card dyn" ref={holder} aria-busy={!!busy}>
      <p className="t">{card.title}</p>
      {page ? (
        <div className="dyn-progress">
          <div>
            <span role="status">
              {page.review ? "Review your answers" : `Question ${page.index + 1} of ${page.total}`}
            </span>
            <span>{page.review ? "Nothing sent yet" : "Saved in this tab"}</span>
          </div>
          <progress value={page.index + (page.review ? 0 : 1)} max={page.total} aria-label="Question progress" />
        </div>
      ) : null}
      {card.blocks.map((block, i) =>
        isField(block) ? (
          answered || (page && page.field?.id !== block.id) ? null : (
            <Field
              key={block.id}
              field={block}
              value={Object.hasOwn(draft, block.id) ? draft[block.id] : undefined}
              groupId={`${item.id}-${block.id}`}
              onChange={(value) => set(block.id, value)}
            />
          )
        ) : reconnect && block.type === "links" ? null : (
          <Display key={`block-${i}`} block={block} botId={item.botId} />
        ),
      )}
      {summary ? (
        <dl className={page?.review ? "dyn-answers dyn-review" : "dyn-answers"}>
          {summary.map((line, i) => (
            <div key={line.id}>
              <dt>{line.label}</dt>
              <dd>
                <span>{line.blank ? "Skipped" : line.text}</span>
                {page?.review ? (
                  <button
                    className="dyn-edit"
                    type="button"
                    aria-label={`Edit ${line.label}`}
                    disabled={Boolean(busy)}
                    onClick={() => move(i)}
                  >
                    Edit
                  </button>
                ) : null}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {shownError ? (
        <p className="err" role="alert">
          {shownError}
        </p>
      ) : null}
      {needsHim(card) && !answered ? (
        <div className="acts">
          {page && page.index > 0 ? (
            <button type="button" className="btn press" disabled={Boolean(busy)} onClick={() => move(page.index - 1)}>
              Back
            </button>
          ) : null}
          {hasFields(card) ? (
            <Bubble type="button" className="btn pri press" disabled={Boolean(busy)} onClick={send}>
              {action}
            </Bubble>
          ) : null}
          {reconnectLinks.map((link) => (
            <a key={link.url} className="btn pri press" href={link.url} target="_blank" rel="noreferrer">
              {link.label}
            </a>
          ))}
          <Bubble
            type="button"
            className="btn press"
            disabled={Boolean(busy)}
            onClick={() => answer("dismiss", { type: "dismissed" })}
          >
            {card.dismiss}
          </Bubble>
        </div>
      ) : null}
    </div>
  );
}

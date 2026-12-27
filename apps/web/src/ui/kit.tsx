import { avatarFace } from "@chitti/core/avatar.logic";
import type { Bot, BotState } from "@chitti/core/protocol";
import { summarize } from "@chitti/core/state.logic";
import { Check, ChevronRight, ChevronsUpDown, type LucideIcon, X } from "lucide-react";
import { type ComponentProps, type FormEvent, type ReactNode, useId, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { Avatar } from "./Avatar";
import { Brand } from "./Brand";
import "./kit.css";

export function Group({
  label,
  aside,
  help,
  children,
}: {
  label?: string;
  aside?: ReactNode;
  help?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className="kgroup" aria-labelledby={label ? id : undefined}>
      {label ? (
        <div className="glabel">
          <h2 id={id}>{label}</h2>
          {aside}
        </div>
      ) : null}
      <div className="gcard">{children}</div>
      {help ? <p className="ghelp">{help}</p> : null}
    </section>
  );
}

export type RowLook = {
  icon?: LucideIcon;
  brand?: string;
  bot?: BotState;
  title: ReactNode;
  sub?: ReactNode;
  bad?: ReactNode;
  value?: ReactNode;
};

const faceOf = (s: BotState) => avatarFace(s, summarize(s));

function RowBody({ icon: Icon, brand, bot, title, sub, bad, value }: RowLook) {
  return (
    <>
      {Icon ? <Icon className="i" aria-hidden /> : null}
      {brand ? <Brand name={brand} /> : null}
      {bot ? <Avatar bot={bot.bot} face={faceOf(bot)} size={32} /> : null}
      <span className="rt">
        <b>{title}</b>
        {sub ? <small>{sub}</small> : null}
        {bad ? <small className="bad">{bad}</small> : null}
      </span>
      {value !== undefined && value !== null ? <span className="rv">{value}</span> : null}
    </>
  );
}

const rowClass = ({ icon, brand, bot }: RowLook, more = "") =>
  `gr${icon ? " ico" : ""}${brand || bot ? " br" : ""}${more}`;

export function Row({ end, ...look }: RowLook & { end?: ReactNode }) {
  return (
    <div className={rowClass(look)}>
      <RowBody {...look} />
      {end}
    </div>
  );
}

export function OpenRow({
  onOpen,
  current,
  part,
  ...look
}: RowLook & { onOpen: () => void; current?: boolean; part?: string }) {
  return (
    <button
      type="button"
      className={rowClass(look)}
      onClick={onOpen}
      data-part={part}
      aria-current={current ? "page" : undefined}
    >
      <RowBody {...look} />
      <ChevronRight className="i go" aria-hidden />
    </button>
  );
}

export function ActRow({
  onAct,
  danger = false,
  disabled,
  pressed,
  expanded,
  ...look
}: RowLook & { onAct: () => void; danger?: boolean; disabled?: boolean; pressed?: boolean; expanded?: boolean }) {
  return (
    <button
      type="button"
      className={rowClass(look, danger ? " danger" : "")}
      onClick={onAct}
      disabled={disabled}
      aria-pressed={pressed}
      aria-expanded={expanded}
    >
      <RowBody {...look} />
      {pressed ? <Check className="i picked" aria-hidden /> : null}
    </button>
  );
}

export function SwitchRow({
  on,
  onChange,
  disabled,
  name,
  ...look
}: RowLook & { on: boolean; onChange: (on: boolean) => void; disabled?: boolean; name?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={name}
      className={rowClass(look)}
      disabled={disabled}
      onClick={() => onChange(!on)}
    >
      <RowBody {...look} />
      <span className="sw" aria-hidden="true">
        <i />
      </span>
    </button>
  );
}

export function OpenSwitchRow({
  onOpen,
  on,
  onChange,
  disabled,
  name,
  ...look
}: RowLook & { onOpen: () => void; on: boolean; onChange: (on: boolean) => void; disabled?: boolean; name: string }) {
  return (
    <div className={rowClass(look, " both")}>
      <button type="button" className="opens" onClick={onOpen}>
        <RowBody {...look} />
      </button>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={name}
        className="switch"
        disabled={disabled}
        onClick={() => onChange(!on)}
      >
        <span className="sw" aria-hidden="true">
          <i />
        </span>
      </button>
    </div>
  );
}

export function PickRow({
  name,
  options,
  picked,
  onPick,
  disabled,
  ...look
}: Omit<RowLook, "value"> & {
  name: string;
  options: readonly { value: string; label: string }[];
  picked: string;
  onPick: (value: string) => void;
  disabled?: boolean;
}) {
  if (options.length < 2) return <Row {...look} value={options[0]?.label} />;
  return (
    <label className={rowClass(look, " pick")}>
      <RowBody
        {...look}
        value={
          <>
            {options.find((o) => o.value === picked)?.label}
            <ChevronsUpDown className="i" aria-hidden />
          </>
        }
      />
      <select aria-label={name} value={picked} disabled={disabled} onChange={(event) => onPick(event.target.value)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Segments<T extends string>({
  label,
  options,
  picked,
  onPick,
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  picked: T;
  onPick: (value: T) => void;
}) {
  const name = useId();
  return (
    <fieldset className="segs">
      <legend className="sr">{label}</legend>
      {options.map((o) => (
        <label key={o.value}>
          <input type="radio" name={name} checked={o.value === picked} onChange={() => onPick(o.value)} />
          <span>{o.label}</span>
        </label>
      ))}
    </fieldset>
  );
}

export const Problem = ({ children }: { children: ReactNode }) =>
  children ? (
    <p className="ghelp bad" role="alert">
      {children}
    </p>
  ) : null;

export const DoneChip = ({ children }: { children: ReactNode }) => (
  <span className="donechip">
    <Check className="i" aria-hidden />
    {children}
  </span>
);

export function Field({ label, ...input }: { label: string } & ComponentProps<"input">) {
  return (
    <label className="fieldrow">
      <span>{label}</span>
      <input className="writein" autoComplete="off" autoCapitalize="none" spellCheck={false} {...input} />
    </label>
  );
}

export const Spinner = () => <span className="kspin" aria-hidden="true" />;

export function Faces({ bots }: { bots: Bot[] }) {
  return (
    <span className="faces">
      {bots.slice(0, 4).map((bot) => (
        <Avatar key={bot.id} bot={bot} face="resting" size={24} />
      ))}
      {bots.length > 4 ? <span>+{bots.length - 4}</span> : null}
    </span>
  );
}

export function EmptyPage({ art, title, children }: { art?: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="emptypage">
      {art}
      <h2>{title}</h2>
      {children}
    </div>
  );
}

function Dialog({
  className,
  role,
  label,
  onClose,
  children,
}: {
  className: string;
  role?: "alertdialog";
  label: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pressedOutside = useRef(false);
  useLayoutEffect(() => {
    const shown = dialog.current;
    shown?.showModal();
    return () => shown?.close();
  }, []);
  return createPortal(
    <dialog
      ref={dialog}
      role={role}
      className={className}
      aria-label={label}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onKeyDown={(event) => event.key === "Escape" && event.stopPropagation()}
      onPointerDown={(event) => {
        pressedOutside.current = event.target === event.currentTarget;
      }}
      onClick={(event) => event.target === event.currentTarget && pressedOutside.current && onClose()}
    >
      {children}
    </dialog>,
    document.querySelector(".cx") ?? document.body,
  );
}

export function Sheet({
  title,
  action,
  onClose,
  onSubmit,
  children,
}: {
  title: string;
  action?: { label: string; ready: boolean };
  onClose: () => void;
  onSubmit?: (form: HTMLFormElement) => void;
  children: ReactNode;
}) {
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!action || action.ready) onSubmit?.(event.currentTarget);
  };
  return (
    <Dialog className="ksheet" label={title} onClose={onClose}>
      <form onSubmit={submit}>
        <header>
          <button type="button" className="kround" aria-label="Close" onClick={onClose}>
            <X className="i" />
          </button>
          <h2>{title}</h2>
          {action ? (
            <button type="submit" className="kround done" aria-label={action.label} disabled={!action.ready}>
              <Check className="i" />
            </button>
          ) : (
            <span />
          )}
        </header>
        <div className="scroll">{children}</div>
      </form>
    </Dialog>
  );
}

export function Alert({
  art,
  title,
  act,
  danger = false,
  busy = false,
  problem,
  onAct,
  onClose,
  children,
}: {
  art?: ReactNode;
  title: string;
  act: string;
  danger?: boolean;
  busy?: boolean;
  problem?: string | null;
  onAct: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <Dialog className="kalert" role="alertdialog" label={title} onClose={onClose}>
      {art}
      <h2>{title}</h2>
      <p>{children}</p>
      <Problem>{problem}</Problem>
      <div className="duo">
        <button type="button" className="kbig quiet" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className={`kbig${danger ? " danger" : ""}`} disabled={busy} onClick={onAct}>
          {act}
        </button>
      </div>
    </Dialog>
  );
}

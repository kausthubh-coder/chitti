import {
  EMAIL_LIMITS,
  type EmailText,
  editableEmail,
  emailAbout,
  emailHead,
  sendEmail,
  textOf,
} from "@chitti/core/emailEdit.logic";
import type { ApprovalCard, CardState } from "@chitti/core/protocol";
import { useEffect, useRef, useState } from "react";
import { client } from "../../lib/store";
import { Clip } from "./CardFacts";

export type EmailEditor = {
  text: EmailText | null;
  begun: boolean;
  problem: string | null;
  start: (() => void) | null;
  change: (text: EmailText) => void;
  cancel: () => void;
  ready: () => ReturnType<typeof sendEmail>["answer"] | null;
};

export function useEmailEditor({ id, botId, card }: CardState): EmailEditor {
  const [text, setText] = useState(() => client.emails.read(id));
  const [checked, setChecked] = useState(false);
  const [begun, setBegun] = useState(false);
  const about = editableEmail(card);
  const { answer, problem } = sendEmail(card, text);
  const save = (next: EmailText | null) => {
    client.emails.save(id, next);
    setText(next);
  };
  const editing = (on: boolean) => void client.send({ type: "card.editing", botId, itemId: id, on });
  return {
    text,
    begun,
    problem: checked ? problem : null,
    start:
      about && !text
        ? () => {
            setBegun(true);
            save(textOf(about.email));
            editing(true);
          }
        : null,
    change: save,
    cancel: () => {
      save(null);
      setChecked(false);
      editing(false);
    },
    ready: () => {
      setChecked(true);
      return problem ? null : answer;
    },
  };
}

function Field({
  name,
  value,
  limit,
  oneLine = false,
  focus = false,
  onChange,
}: {
  name: string;
  value: string;
  limit: number;
  oneLine?: boolean;
  focus?: boolean;
  onChange: (value: string) => void;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!focus) return;
    input.current?.focus({ preventScroll: true });
    input.current?.setSelectionRange(input.current.value.length, input.current.value.length);
  }, [focus]);
  return (
    <span className="cgrow" data-value={value}>
      <textarea
        ref={input}
        rows={1}
        aria-label={name}
        maxLength={limit}
        value={value}
        onKeyDown={(event) => {
          if (oneLine && event.key === "Enter") event.preventDefault();
        }}
        onChange={({ target }) => onChange(oneLine ? target.value.replace(/\s*\n\s*/g, " ") : target.value)}
      />
    </span>
  );
}

export function EmailHead({ card }: { card: ApprovalCard }) {
  const { heading, about } = emailHead(card);
  return (
    <>
      <p className="ct">{heading}</p>
      {about ? <p className="cd">{about}</p> : null}
    </>
  );
}

export function EmailRows({ card, editor }: { card: ApprovalCard; editor?: EmailEditor }) {
  const about = emailAbout(card);
  if (!about) return null;
  const { email, editable = [], before } = about;
  const { subject } = emailHead(card);
  const text = editor?.text;
  const rows = [
    ["To", "to", email.to.join(", ")],
    ["Cc", "cc", email.cc.join(", ")],
    ["Bcc", null, email.bcc?.join(", ") ?? ""],
    ["From", null, email.from ?? ""],
    ["Subject", "subject", subject ?? ""],
  ] as const;
  return (
    <dl className="cmail">
      {before ? <dt>Changed by you</dt> : null}
      {rows.map(([label, field, shown]) => {
        const open = text && field && editable.includes(field);
        return open || shown ? (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              {open ? (
                <Field
                  name={label}
                  value={text[field]}
                  limit={EMAIL_LIMITS[field]}
                  oneLine
                  onChange={(value) => editor.change({ ...text, [field]: value })}
                />
              ) : (
                shown
              )}
            </dd>
          </div>
        ) : null;
      })}
    </dl>
  );
}

export function EmailBody({ card, editor }: { card: ApprovalCard; editor?: EmailEditor }) {
  const about = emailAbout(card);
  if (!about) return null;
  const text = editor?.text;
  return (
    <div className="cletter">
      {text && about.editable?.includes("body") ? (
        <Field
          name="Message"
          value={text.body}
          limit={EMAIL_LIMITS.body}
          focus={editor.begun}
          onChange={(body) => editor.change({ ...text, body })}
        />
      ) : (
        <Clip text={about.email.body}>{about.email.body}</Clip>
      )}
    </div>
  );
}

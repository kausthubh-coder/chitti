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
import { type ReactNode, useState } from "react";
import { Keyboard, View } from "react-native";
import { getClient } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { T } from "../../ui/kit";
import { TypingField, useTypingHere } from "../../ui/TypingBar";
import { Clip } from "./CardFacts";
import { Quiet } from "./cardParts";

const TEXT = { fontSize: 15, lineHeight: 21 };

export function useEmailEditor({ id, botId, card }: CardState) {
  const { emails } = getClient();
  const [text, setText] = useState(() => emails.read(id));
  const [checked, setChecked] = useState(false);
  const [begun, setBegun] = useState(false);
  const { typing, start } = useTypingHere();
  const about = editableEmail(card);
  const { answer, problem } = sendEmail(card, text);
  const save = (next: EmailText | null) => {
    emails.save(id, next);
    setText(next);
  };
  const editing = (on: boolean) => void getClient().send({ type: "card.editing", botId, itemId: id, on });
  return {
    text,
    begun,
    typing: typing && text !== null,
    onTyping: start,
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
      Keyboard.dismiss();
      save(null);
      setChecked(false);
      editing(false);
    },
    ready: () => {
      setChecked(true);
      if (problem) return null;
      Keyboard.dismiss();
      return answer;
    },
  };
}

export type EmailEditor = ReturnType<typeof useEmailEditor>;

export function EmailHead({ card }: { card: ApprovalCard }) {
  const { heading, about } = emailHead(card);
  return (
    <View style={{ gap: 4 }}>
      <T v="sub">{heading}</T>
      {about ? <Quiet>{about}</Quiet> : null}
    </View>
  );
}

function Row({ label, open = false, children }: { label: string; open?: boolean; children: ReactNode }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", gap: 18 }}>
      <T color={c.ink3} style={[TEXT, { minWidth: 54, paddingTop: open ? 5 : 0 }]}>
        {label}
      </T>
      <View style={{ flex: 1 }}>{children}</View>
    </View>
  );
}

export function EmailRows({ card, editor }: { card: ApprovalCard; editor?: EmailEditor }) {
  const { c } = useTheme();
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
    <View style={{ gap: 4 }}>
      {before ? (
        <T color={c.ink3} style={TEXT}>
          Changed by you
        </T>
      ) : null}
      {rows.map(([label, field, shown]) =>
        text && field && editable.includes(field) ? (
          <Row key={label} label={label} open>
            <TypingField
              name={label}
              value={text[field]}
              limit={EMAIL_LIMITS[field]}
              oneLine
              address={field !== "subject"}
              onChange={(value) => editor.change({ ...text, [field]: value })}
              onTyping={editor.onTyping}
            />
          </Row>
        ) : shown ? (
          <Row key={label} label={label}>
            <T style={TEXT}>{shown}</T>
          </Row>
        ) : null,
      )}
    </View>
  );
}

export function EmailBody({ card, editor }: { card: ApprovalCard; editor?: EmailEditor }) {
  const about = emailAbout(card);
  if (!about) return null;
  const text = editor?.text;
  return text && about.editable?.includes("body") ? (
    <TypingField
      name="Message"
      value={text.body}
      limit={EMAIL_LIMITS.body}
      focus={editor.begun}
      onChange={(body) => editor.change({ ...text, body })}
      onTyping={editor.onTyping}
    />
  ) : (
    <Clip text={about.email.body}>
      <T style={TEXT}>{about.email.body}</T>
    </Clip>
  );
}

import type { ConnectionAccount } from "@chitti/core/protocol";
import { useState } from "react";
import { useSave } from "../../lib/useSave";
import { ActRow, Field, Group, Problem } from "../../ui/rows";
import { ModalSheet } from "../../ui/Sheet";

type Named = { app: string; account: ConnectionAccount };

export function useAccountName({ app, account }: Named) {
  const [typed, setTyped] = useState(account.label ?? "");
  const { off, problem, save } = useSave();
  const label = typed.trim() || null;
  const field = (
    <Field
      label="What to call it"
      value={typed}
      onChangeText={setTyped}
      placeholder="School, Personal, Work"
      autoCapitalize="words"
      maxLength={40}
    />
  );
  return {
    field,
    off,
    problem,
    store: async () => label === account.label || save({ type: "account.name", app, account: account.name, label }),
  };
}

export function NameRow(named: Named) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <ActRow title="Name" value={named.account.label ?? "None yet"} onAct={() => setOpen(true)} />
      {open ? <NameSheet {...named} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function NameSheet({ onClose, ...named }: Named & { onClose: () => void }) {
  const { field, off, problem, store } = useAccountName(named);
  return (
    <ModalSheet
      title="Name this account"
      action={{ label: "Save the name", ready: !off, run: async () => void ((await store()) && onClose()) }}
      onClose={onClose}
    >
      <Group help={`You and your bots call it this. It stays ${named.account.identity ?? "the same account"}.`}>
        {field}
      </Group>
      <Problem>{problem}</Problem>
    </ModalSheet>
  );
}

import { addable } from "@chitti/core/connections.logic";
import type { ConnectionApp, ConnectionsView } from "@chitti/core/protocol";
import { useState } from "react";
import { Field, Group, Help, Note, Problem, Row, Small } from "../../ui/rows";
import { SearchBox } from "../../ui/SearchBox";
import { ModalSheet } from "../../ui/Sheet";
import { WhoMayUse } from "./AccountsPage";
import { addAccount } from "./connectionsApi";
import { PageAgain, SIGN_IN_NOTICE, useSignIn } from "./SignIn";

const ACCOUNT_NAME = /^[a-z][a-z0-9-]{0,23}$/;

type Target = { app: ConnectionApp; account: string | null; url?: string };

export function AddAccount({ view, onClose }: { view: ConnectionsView; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [typed, setTyped] = useState("");
  const [target, setTarget] = useState<Target | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const { opening, open, cancel } = useSignIn();
  const app = view.apps.find(({ key }) => key === target?.app.key);
  const connected = app?.accounts.find(({ name, health }) => name === target?.account && health === "working");
  const start = async (picked: ConnectionApp, account: string) => {
    setProblem(null);
    setTarget({ app: picked, account });
    const result = await open(() => addAccount(picked.key, account));
    if (!result) return;
    if (result.url) return setTarget({ app: picked, account, url: result.url });
    setTarget(null);
    setProblem(result.error ?? "That didn't work. Try again.");
  };

  if (target?.account && connected)
    return (
      <ModalSheet
        title={`${target.app.name} is connected`}
        action={{ label: "Done", ready: true, run: onClose }}
        onClose={onClose}
      >
        <WhoMayUse item={`${target.app.key}/${target.account}`} view={view} />
        <Help>Sending, posting, paying and submitting always ask you first.</Help>
      </ModalSheet>
    );

  if (target?.account)
    return (
      <ModalSheet title={target.app.name} onClose={onClose}>
        <Group help={target.url ? SIGN_IN_NOTICE : undefined}>
          <Row
            brand={target.app.key}
            title={opening ? "Opening the sign-in page…" : "Finish signing in"}
            sub={opening ? undefined : `In your browser. This changes by itself when ${target.app.name} says yes.`}
            end={
              <Small
                title="Cancel"
                onPress={() => {
                  cancel();
                  setTarget(null);
                }}
              />
            }
          />
          {target.url ? <PageAgain url={target.url} /> : null}
        </Group>
      </ModalSheet>
    );

  if (target) {
    const submit = () => {
      const account = typed.trim().toLowerCase();
      if (!ACCOUNT_NAME.test(account))
        return setProblem("Use lowercase letters, numbers and dashes, starting with a letter.");
      if (target.app.accounts.some(({ name }) => name === account))
        return setProblem(`You already have a ${target.app.name} called ${account}.`);
      void start(target.app, account);
    };
    return (
      <ModalSheet
        title={`Another ${target.app.name}`}
        action={{ label: `Sign in to ${target.app.name}`, ready: typed.trim().length > 0, run: submit }}
        onClose={() => setTarget(null)}
      >
        <Group help="So you and your bots can tell it from the other one. Then you sign in on its own page.">
          <Field
            label="What to call it"
            value={typed}
            onChangeText={setTyped}
            onSubmitEditing={submit}
            placeholder="work, personal, school"
            maxLength={24}
            autoFocus
          />
        </Group>
        <Problem>{problem}</Problem>
      </ModalSheet>
    );
  }

  const q = query.trim().toLowerCase();
  const found = addable(view.apps).filter(({ name }) => name.toLowerCase().includes(q));
  return (
    <ModalSheet title="Add an app" onClose={onClose}>
      <SearchBox label="Search apps" query={query} onQuery={setQuery} />
      <Problem>{problem}</Problem>
      <Group>
        {found.length ? (
          found.map((one) => (
            <Row
              key={one.key}
              brand={one.key}
              title={one.name}
              sub={one.accounts.length ? `You have ${one.accounts.map(({ name }) => name).join(", ")}` : undefined}
              end={
                <Small
                  title="Add"
                  label={`Add ${one.name}`}
                  onPress={() =>
                    one.accounts.length ? setTarget({ app: one, account: null }) : void start(one, "main")
                  }
                />
              }
            />
          ))
        ) : (
          <Note>{`No app called "${query.trim()}".`}</Note>
        )}
      </Group>
    </ModalSheet>
  );
}

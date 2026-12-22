import { addable } from "@chitti/core/connections.logic";
import type { ConnectionApp, ConnectionsView } from "@chitti/core/protocol";
import { Search } from "lucide-react";
import { useState } from "react";
import { Field, Group, Problem, Row, Sheet } from "../../ui/kit";
import { WhoMayUse } from "./AccountsPage";
import { SIGN_IN_NOTICE } from "./SignIn";
import { addAccount, useSignInTab } from "./useConnections";

const ACCOUNT_NAME = /^[a-z][a-z0-9-]{0,23}$/;

type Target = { app: ConnectionApp; account: string | null; url?: string };

export function AddAccount({ view, onClose }: { view: ConnectionsView; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [target, setTarget] = useState<Target | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const { opening, open, cancel } = useSignInTab();
  const app = view.apps.find(({ key }) => key === target?.app.key);
  const connected = app?.accounts.find(({ name, health }) => name === target?.account && health === "working");
  const start = async (picked: ConnectionApp, account: string) => {
    setProblem(null);
    setTarget({ app: picked, account });
    const result = await open((signal) => addAccount(picked.key, account, signal));
    if (!result) return;
    if (result.url) return setTarget({ app: picked, account, url: result.url });
    setTarget(null);
    setProblem(result.error ?? "That didn't work. Try again.");
  };

  if (target?.account && connected)
    return (
      <Sheet
        title={`${target.app.name} is connected`}
        action={{ label: "Done", ready: true }}
        onClose={onClose}
        onSubmit={onClose}
      >
        <WhoMayUse item={`${target.app.key}/${target.account}`} view={view} />
        <p className="ghelp">Sending, posting, paying and submitting always ask you first.</p>
      </Sheet>
    );

  if (target?.account)
    return (
      <Sheet title={target.app.name} onClose={onClose}>
        <Group help={target.url ? SIGN_IN_NOTICE : undefined}>
          <Row
            brand={target.app.key}
            title={opening ? "Opening the sign-in page…" : "Finish signing in"}
            sub={opening ? undefined : `In the other tab. This changes by itself when ${target.app.name} says yes.`}
            end={
              <button
                type="button"
                className="ksmall"
                onClick={() => {
                  cancel();
                  setTarget(null);
                }}
              >
                Cancel
              </button>
            }
          />
          {target.url ? (
            <div className="signing">
              <a className="textbtn" href={target.url} target="_blank" rel="noopener noreferrer">
                Open the sign-in page again
              </a>
            </div>
          ) : null}
        </Group>
      </Sheet>
    );

  if (target)
    return (
      <Sheet
        title={`Another ${target.app.name}`}
        action={{ label: `Sign in to ${target.app.name}`, ready: true }}
        onClose={() => setTarget(null)}
        onSubmit={(form) => {
          const account = String(new FormData(form).get("account") ?? "")
            .trim()
            .toLowerCase();
          if (!ACCOUNT_NAME.test(account))
            return setProblem("Use lowercase letters, numbers and dashes, starting with a letter.");
          if (target.app.accounts.some(({ name }) => name === account))
            return setProblem(`You already have a ${target.app.name} called ${account}.`);
          void start(target.app, account);
        }}
      >
        <Group help="So you and your bots can tell it from the other one. Then you sign in on its own page.">
          <Field label="What to call it" name="account" placeholder="work, personal, school" maxLength={24} required />
        </Group>
        <Problem>{problem}</Problem>
      </Sheet>
    );

  const q = query.trim().toLowerCase();
  const found = addable(view.apps).filter(({ name }) => name.toLowerCase().includes(q));
  return (
    <Sheet title="Add an app" onClose={onClose}>
      <label className="searchbox">
        <Search className="i s" aria-hidden />
        <input
          className="writein"
          type="search"
          aria-label="Search apps"
          placeholder="Search apps"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => event.key === "Enter" && event.preventDefault()}
        />
      </label>
      <Problem>{problem}</Problem>
      {found.length ? (
        <Group>
          {found.map((one) => (
            <Row
              key={one.key}
              brand={one.key}
              title={one.name}
              sub={one.accounts.length ? `You have ${one.accounts.map(({ name }) => name).join(", ")}` : undefined}
              end={
                <button
                  type="button"
                  className="ksmall"
                  aria-label={`Add ${one.name}`}
                  onClick={() =>
                    one.accounts.length ? setTarget({ app: one, account: null }) : void start(one, "main")
                  }
                >
                  Add
                </button>
              }
            />
          ))}
        </Group>
      ) : (
        <p className="none">No app called "{query.trim()}".</p>
      )}
    </Sheet>
  );
}

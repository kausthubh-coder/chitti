import { andList } from "@chitti/core/chat.logic";
import type { AccountRow } from "@chitti/core/connections.logic";
import { useState } from "react";
import { client, useChitti } from "../../lib/store";
import { Brand } from "../../ui/Brand";
import { DoneChip, Field, Group, Problem, Sheet, Spinner } from "../../ui/kit";
import { addAccount, useConnections, useSignInTab } from "./useConnections";
import { WhoMayUse } from "./WhoMayUse";

export type AppToConnect = { key: string; name: string; about: string | null; another?: boolean };

const NAMES = ["Personal", "Work", "School"];

export function ConnectApp({
  app,
  card,
  onClose,
}: {
  app: AppToConnect;
  card?: string;
  onClose: (tried: boolean) => void;
}) {
  const view = useConnections();
  const { opening, open, cancel } = useSignInTab();
  const [started, setStarted] = useState<{ account: string; url: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const connected = view?.apps
    .find(({ key }) => key === app.key)
    ?.accounts.find(({ name, health }) => name === started?.account && health === "working");
  const already = (view?.apps.find(({ key }) => key === app.key)?.accounts ?? []).map(
    ({ label, identity, name }) => label ?? identity ?? name,
  );
  const about = app.another && already.length ? `You have ${andList(already)}.` : app.about;
  const title = `Connect ${app.another ? "another " : ""}${app.name}`;

  const start = async () => {
    setProblem(null);
    setTried(true);
    const result = await open((signal) => addAccount({ app: app.key, card }, signal));
    if (!result) return;
    if (result.url && result.account) setStarted({ account: result.account, url: result.url });
    else setProblem(result.error ?? "That didn't work. Try again.");
  };

  if (connected)
    return <Connected row={{ app: { ...app, accounts: [connected] }, account: connected }} onClose={onClose} />;

  return (
    <Sheet
      title={title}
      onClose={() => {
        cancel();
        onClose(tried);
      }}
    >
      <div className="connecthead">
        <Brand name={app.key} />
        {about ? <p>{about}</p> : null}
      </div>
      {started ? (
        <>
          <p className="connectwait" role="status">
            <Spinner /> Finish signing in on the {app.name} page
          </p>
          <div className="kbigrow two">
            <button type="button" className="kbig quiet" onClick={() => setStarted(null)}>
              Start again
            </button>
            <a className="kbig" href={started.url} target="_blank" rel="noopener noreferrer">
              Open the page
            </a>
          </div>
        </>
      ) : (
        <button type="button" className="kbig" disabled={opening} onClick={start}>
          {opening ? <Spinner /> : null}
          {opening ? "Opening the page" : problem ? "Try again" : `Sign in to ${app.name}`}
        </button>
      )}
      <Problem>{problem}</Problem>
      <p className="connectnote">
        You sign in on {app.name}'s own page, so Chitti never sees your password. Bots ask before they send or change
        something, unless a rule says otherwise. Payments always ask.
      </p>
    </Sheet>
  );
}

function Connected({ row: { app, account }, onClose }: { row: AccountRow; onClose: (tried: boolean) => void }) {
  const view = useConnections();
  const [label, setLabel] = useState(account.label ?? "");
  const [problem, setProblem] = useState<string | null>(null);
  const done = async () => {
    const failed = await nameAccount(app.key, account.name, label, account.label);
    if (failed) setProblem(failed);
    else onClose(true);
  };
  return (
    <Sheet
      title={`${app.name} is connected`}
      action={{ label: "Done", ready: true }}
      onClose={() => onClose(true)}
      onSubmit={done}
    >
      <div className="connecthead">
        <Brand name={app.key} />
        <p>{account.identity}</p>
        <DoneChip>Connected</DoneChip>
      </div>
      <NameField label={label} onChange={setLabel} />
      <Problem>{problem}</Problem>
      <WhoMayUse item={`${app.key}/${account.name}`} view={view} />
    </Sheet>
  );
}

async function nameAccount(app: string, account: string, typed: string, was: string | null): Promise<string | null> {
  const label = typed.trim() || null;
  if (label === was) return null;
  const receipt = await client.send({ type: "account.name", app, account, label });
  return receipt.ok ? null : receipt.error;
}

function NameField({ label, onChange }: { label: string; onChange: (label: string) => void }) {
  return (
    <div className="kgroup">
      <div className="gcard">
        <Field
          label="What to call it"
          name="label"
          autoCapitalize="words"
          placeholder="Personal, Work, School"
          maxLength={40}
          value={label}
          onChange={(event) => onChange(event.target.value)}
        />
      </div>
      <div className="namepicks">
        {NAMES.map((name) => (
          <button
            key={name}
            type="button"
            className="ksmall"
            aria-pressed={label === name}
            onClick={() => onChange(name)}
          >
            {name}
          </button>
        ))}
      </div>
    </div>
  );
}

export function NameSheet({ row: { app, account }, onClose }: { row: AccountRow; onClose: () => void }) {
  const { status } = useChitti();
  const [label, setLabel] = useState(account.label ?? "");
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <Sheet
      title={`Name this ${app.name}`}
      action={{ label: "Save", ready: status === "online" }}
      onClose={onClose}
      onSubmit={async () => {
        const failed = await nameAccount(app.key, account.name, label, account.label);
        if (failed) setProblem(failed);
        else onClose();
      }}
    >
      <NameField label={label} onChange={setLabel} />
      <Group help="You and your bots see this name. The address stays the same.">
        <Field label="Address" value={account.identity ?? account.name} readOnly />
      </Group>
      <Problem>{problem}</Problem>
    </Sheet>
  );
}

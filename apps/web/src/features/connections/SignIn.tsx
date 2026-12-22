import { type AccountRow, accountTitle, HEALTH_LABEL } from "@chitti/core/connections.logic";
import type { ConnectResult } from "@chitti/core/protocol";
import { useState } from "react";
import { Row, type RowLook } from "../../ui/kit";
import { addAccount, useSignInTab } from "./useConnections";

export const SIGN_IN_NOTICE =
  "Cancel stops waiting here. The other tab can still finish signing in, and any access you gave stays.";

export function SignInRow({
  name,
  start,
  main = false,
  label = "Sign in",
  ...look
}: RowLook & {
  name: string;
  start: (signal: AbortSignal) => Promise<ConnectResult>;
  main?: boolean;
  label?: string;
}) {
  const { opening, open, cancel } = useSignInTab();
  const [result, setResult] = useState<ConnectResult>();
  const waiting = opening || Boolean(result?.url);
  const act = async () => {
    setResult(undefined);
    if (waiting) return cancel();
    const next = await open(start);
    if (next) setResult(next);
  };
  const failed = result && !result.url && !result.connected ? (result.error ?? "That didn't work. Try again.") : null;
  return (
    <>
      <Row
        {...look}
        sub={waiting ? `Finish signing in to ${name} in the other tab.` : look.sub}
        bad={waiting ? undefined : (failed ?? look.bad)}
        end={
          <button type="button" className={`ksmall${main && !waiting ? " main" : ""}`} onClick={act}>
            {waiting ? "Cancel" : label}
          </button>
        }
      />
      {result?.url ? (
        <div className="signing" role="status">
          <a className="textbtn" href={result.url} target="_blank" rel="noopener noreferrer">
            Open the sign-in page again
          </a>
          <p>{SIGN_IN_NOTICE}</p>
        </div>
      ) : null}
    </>
  );
}

export function BrokenAccount({ row, main }: { row: AccountRow; main?: boolean }) {
  const { app, account } = row;
  return (
    <SignInRow
      key={account.health}
      brand={app.key}
      title={accountTitle(row)}
      bad={account.problem ?? HEALTH_LABEL[account.health]}
      name={app.name}
      main={main}
      start={(signal) => addAccount({ app: app.key, reconnect: account.name }, signal)}
    />
  );
}

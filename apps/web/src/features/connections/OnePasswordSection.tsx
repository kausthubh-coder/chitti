import { onePasswordLine, SERVICE_ACCOUNT_SETUP } from "@chitti/core/logins.logic";
import type { OnePasswordStatus } from "@chitti/core/protocol";
import { ExternalLink } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Brand } from "../../ui/Brand";
import { Bubble } from "../../ui/bubbles";
import { FormSheet } from "./FormSheet";
import { connectOnePassword, disconnectOnePassword } from "./useConnections";

function ConnectSheet({ onClose }: { onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const token = String(new FormData(form).get("token") ?? "");
    form.reset();
    setBusy(true);
    setError(null);
    const failed = await connectOnePassword(token);
    setBusy(false);
    if (failed) setError(failed);
    else onClose();
  };
  return (
    <FormSheet title="Connect 1Password" busy={busy} onClose={onClose} onSubmit={submit}>
      <ol className="op-steps">
        {SERVICE_ACCOUNT_SETUP.steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <a className="btn op-open" href={SERVICE_ACCOUNT_SETUP.url} target="_blank" rel="noreferrer">
        Open 1Password
        <ExternalLink className="i s" />
      </a>
      <label className="fl">
        <span>Service account token</span>
        <input
          className="in"
          name="token"
          type="password"
          autoComplete="off"
          placeholder="ops_…"
          required
          maxLength={3500}
        />
      </label>
      {error ? (
        <p className="err" role="alert">
          {error}
        </p>
      ) : null}
      <div className="signin-foot">
        <p>Kept in the Mac's keychain. You do this once.</p>
        <Bubble type="submit" className="btn pri press" disabled={busy}>
          {busy ? "Connecting…" : "Connect"}
        </Bubble>
      </div>
    </FormSheet>
  );
}

function VaultDetail({ status, onNewToken }: { status: OnePasswordStatus; onNewToken: () => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const disconnect = async () => {
    setBusy(true);
    setError(null);
    const failed = await disconnectOnePassword();
    setBusy(false);
    if (failed) setError(failed);
  };
  return (
    <div className="detail">
      {status.vaults.length ? <p className="dlabel">Vaults bots can use</p> : null}
      {status.vaults.map((vault) => (
        <div key={vault.name} className="pol">
          <span>{vault.name}</span>
          <span className="meta">{vault.logins === 1 ? "1 login" : `${vault.logins} logins`}</span>
        </div>
      ))}
      <p className="meta">{SERVICE_ACCOUNT_SETUP.change}</p>
      {asking ? <p>{SERVICE_ACCOUNT_SETUP.disconnect}</p> : null}
      {asking ? (
        <div className="acts">
          <Bubble type="button" className="btn" disabled={busy} onClick={() => setAsking(false)}>
            Keep
          </Bubble>
          <Bubble type="button" className="btn pri" disabled={busy} onClick={disconnect}>
            {busy ? "Disconnecting…" : "Confirm disconnect"}
          </Bubble>
        </div>
      ) : (
        <div className="acts">
          <Bubble type="button" className="btn" onClick={onNewToken}>
            Change vaults
          </Bubble>
          <Bubble type="button" className="btn" onClick={() => setAsking(true)}>
            Disconnect
          </Bubble>
        </div>
      )}
      {error ? (
        <p className="err" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function OnePasswordSection({ status }: { status: OnePasswordStatus }) {
  const [open, setOpen] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const off = status.state === "off";
  return (
    <div className="sec">
      <div className="panel">
        <div className="acct">
          <div className="prrow">
            {off ? (
              <div className="pr">
                <Brand name="op" />
                <span className="grow">
                  <b>1Password</b>
                  <span>{onePasswordLine(status)}</span>
                </span>
              </div>
            ) : (
              <button type="button" className="pr" aria-expanded={open} onClick={() => setOpen(!open)}>
                <Brand name="op" />
                <span className="grow">
                  <b>1Password</b>
                  <span className={status.state === "failing" ? "bad" : undefined}>{onePasswordLine(status)}</span>
                </span>
              </button>
            )}
            {status.state === "connected" ? null : (
              <Bubble type="button" className="btn connect" onClick={() => setConnecting(true)}>
                {off ? "Connect" : "Reconnect"}
              </Bubble>
            )}
          </div>
          {open && !off ? <VaultDetail status={status} onNewToken={() => setConnecting(true)} /> : null}
        </div>
      </div>
      {connecting ? <ConnectSheet onClose={() => setConnecting(false)} /> : null}
    </div>
  );
}

import { KeyRound } from "lucide-react";
import { Brand } from "../../ui/Brand";
import { useConnections } from "./useConnections";

export function PasswordsPage({ phone }: { phone: boolean }) {
  const view = useConnections();
  return (
    <div className="page">
      <div className="ph1">
        <h2 hidden={phone}>Passwords</h2>
        <p>Bots sign in with logins from your 1Password agent vault. They never see a password.</p>
      </div>
      <div className="sec">
        <h3>
          Logins
          <span>
            1Password · {view?.vault.name ?? "agent"} vault · {view?.vault.items ?? 0} items
          </span>
        </h3>
        <div className="panel">
          {(view?.logins ?? []).map((l) => (
            <div key={l.host} className="pr">
              <Brand name={l.host.split(".").at(-2) ?? l.host} />
              <span className="grow">
                <b>{l.host}</b>
                <span>{l.method === "passkey" ? "Chitti's passkey" : "Password from 1Password"}</span>
              </span>
              <span className="meth">
                {l.method === "passkey" ? <KeyRound className="i s" /> : null}
                {l.method === "passkey" ? "Passkey" : "Password"}
              </span>
            </div>
          ))}
          {view && !view.logins.length ? (
            <p className="meta pad side">
              No logins in the agent vault yet. A bot asks you to save one the first time it signs in somewhere.
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

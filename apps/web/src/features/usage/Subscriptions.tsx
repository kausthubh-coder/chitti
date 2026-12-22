import type { SubscriptionAction, SubscriptionsView } from "@chitti/core/protocol";
import { folderName, type LoginView, loginLine, loginStatus, movedLogin } from "@chitti/core/subscriptions.logic";
import { usageWindowPace } from "@chitti/core/usage.logic";
import { ChevronDown } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useNow } from "../../lib/store";
import { useRestView } from "../../lib/useRestView";
import { Brand } from "../../ui/Brand";
import { deviceRequest } from "../devices/request";
import { type PlanWindow, resetLabel } from "./usage.logic";
import "./subscriptions.css";

const PROVIDER = { claude: "Claude", codex: "Codex" } as const;

type Act = (action: SubscriptionAction) => Promise<boolean>;

function Track({ w, now }: { w: PlanWindow; now: number }) {
  const pace = usageWindowPace(w.resetsAt, w.label, now);
  return (
    <div className="goal">
      <div className="top">
        {w.label[0]!.toUpperCase() + w.label.slice(1)}
        <span>
          {Math.round(w.usedPercent)}%{w.resetsAt ? ` · resets ${resetLabel(w.resetsAt, now)}` : ""}
        </span>
      </div>
      <div
        className="track"
        style={{
          ["--p" as string]: `${Math.min(100, w.usedPercent)}%`,
          ["--pace" as string]: `${Math.round((pace ?? 0) * 100)}%`,
        }}
      >
        <i />
        {pace !== null ? <b /> : null}
      </div>
    </div>
  );
}

function SignInSteps({ login, act, busy }: { login: LoginView; act: Act; busy: boolean }) {
  const { url, code } = login.signIn!;
  const provider = PROVIDER[login.harness];
  const finish = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const pasted = String(new FormData(form).get("code") ?? "");
    form.reset();
    void act({ type: "code", id: login.id, code: pasted });
  };
  return (
    <div className="login-steps">
      <p>
        {code
          ? `Open ${provider}'s page and enter this code. This finishes by itself.`
          : `Open ${provider}'s page and sign in. It gives you a code to paste here.`}
      </p>
      {code ? <code className="login-code">{code}</code> : null}
      <div className="login-acts">
        <a className="btn" href={url} target="_blank" rel="noreferrer">
          Open {provider}'s page
        </a>
      </div>
      {code ? null : (
        <form className="login-field" onSubmit={finish}>
          <input
            className="in"
            name="code"
            type="password"
            aria-label={`Code from ${provider}`}
            placeholder="Paste the code"
            autoComplete="off"
            required
            maxLength={4096}
          />
          <button type="submit" className="btn pri" disabled={busy}>
            {busy ? "Checking…" : "Finish"}
          </button>
        </form>
      )}
    </div>
  );
}

function Manage({ login, ids, act, busy }: { login: LoginView; ids: string[]; act: Act; busy: boolean }) {
  const [removing, setRemoving] = useState(false);
  const at = ids.indexOf(login.id);
  const rename = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void act({ type: "rename", id: login.id, name: String(new FormData(event.currentTarget).get("name") ?? "") });
  };
  if (removing)
    return (
      <div className="login-manage">
        <p>Remove {login.name}? Bots stop using it. It stays signed in on the Mac, so you can add it back.</p>
        <div className="login-acts">
          <button type="button" className="btn" disabled={busy} onClick={() => setRemoving(false)}>
            Cancel
          </button>
          <button
            type="button"
            className="btn danger"
            disabled={busy}
            onClick={() => act({ type: "remove", id: login.id }).then((done) => done || setRemoving(false))}
          >
            Remove
          </button>
        </div>
      </div>
    );
  return (
    <div className="login-manage">
      <form className="login-field" onSubmit={rename}>
        <input
          key={login.name}
          className="in"
          name="name"
          defaultValue={login.name}
          aria-label={`Name for ${login.name}`}
          autoComplete="off"
          required
          maxLength={40}
        />
        <button type="submit" className="btn" disabled={busy}>
          Rename
        </button>
      </form>
      <div className="login-acts">
        <button
          type="button"
          className="btn"
          disabled={busy || at === 0}
          onClick={() => act({ type: "order", ids: movedLogin(ids, login.id, -1) })}
        >
          Move up
        </button>
        <button
          type="button"
          className="btn"
          disabled={busy || at === ids.length - 1}
          onClick={() => act({ type: "order", ids: movedLogin(ids, login.id, 1) })}
        >
          Move down
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => act({ type: "sign-in", id: login.id })}>
          Sign in again
        </button>
        {ids.length > 1 ? (
          <button type="button" className="btn ghost" disabled={busy} onClick={() => setRemoving(true)}>
            Remove
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function Subscriptions({
  view,
  retry,
  failed,
}: {
  view: SubscriptionsView | null;
  retry: () => void;
  failed: boolean;
}) {
  const now = useNow();
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const logins = view?.subscriptions ?? [];
  const ids = logins.map(({ id }) => id);
  const act: Act = async (action) => {
    setBusy(true);
    setError(null);
    try {
      await deviceRequest("/api/subscriptions", "POST", action);
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn't reach Chitti. Try again.");
      return false;
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <section className="sec" aria-labelledby="logins-title">
        <h3 id="logins-title">
          Used in this order<span>the line is an even pace</span>
        </h3>
        <div className="panel" aria-busy={!view && !failed}>
          {logins.map((login, i) => {
            const expanded = open === login.id;
            const status = loginStatus(login, (at) => resetLabel(at, now));
            return (
              <div key={login.id} className="acct login">
                <button
                  type="button"
                  className="pr"
                  aria-expanded={expanded}
                  onClick={() => setOpen(expanded ? null : login.id)}
                >
                  <Brand name={login.harness} />
                  <span className="grow">
                    <b>
                      {i + 1}. {login.name}
                    </b>
                    <span>{loginLine(login) || PROVIDER[login.harness]}</span>
                  </span>
                  {status ? <span className="chip need">{status}</span> : null}
                  <ChevronDown className="i s" aria-hidden />
                </button>
                {login.signIn ? <SignInSteps login={login} act={act} busy={busy} /> : null}
                {login.windows.length ? (
                  <div className="login-usage">
                    {login.windows.map((w) => (
                      <Track key={w.id} w={w} now={now} />
                    ))}
                  </div>
                ) : null}
                {login.signedIn === false && !login.signIn && !expanded ? (
                  <div className="login-manage">
                    <div className="login-acts">
                      <button
                        type="button"
                        className="btn pri"
                        disabled={busy}
                        onClick={() => act({ type: "sign-in", id: login.id })}
                      >
                        Sign in
                      </button>
                    </div>
                  </div>
                ) : null}
                {expanded ? <Manage login={login} ids={ids} act={act} busy={busy} /> : null}
              </div>
            );
          })}
          {failed && !view ? (
            <div className="pr">
              <span className="grow">
                <b>Couldn't load your subscriptions</b>
              </span>
              <button type="button" className="btn" onClick={retry}>
                Try again
              </button>
            </div>
          ) : null}
        </div>
        {error ? (
          <p className="err" role="alert">
            {error}
          </p>
        ) : null}
      </section>
      {view ? (
        <section className="sec" aria-labelledby="add-login-title">
          <h3 id="add-login-title">Add another</h3>
          <div className="panel">
            {view.found.map(({ harness, folder }) => (
              <div key={folder} className="pr">
                <Brand name={harness} />
                <span className="grow">
                  <b>{folderName(folder)}</b>
                  <span>Already signed in on this Mac</span>
                </span>
                <button
                  type="button"
                  className="btn"
                  aria-label={`Use ${folderName(folder)}`}
                  disabled={busy}
                  onClick={() => act({ type: "add", harness, folder })}
                >
                  Use it
                </button>
              </div>
            ))}
            {(["claude", "codex"] as const).map((harness) => (
              <div key={harness} className="pr">
                <Brand name={harness} />
                <span className="grow">
                  <b>{PROVIDER[harness]}</b>
                  <span>{harness === "claude" ? "Pro, Max or Team plan" : "A ChatGPT plan"}</span>
                </span>
                <button
                  type="button"
                  className="btn"
                  aria-label={`Sign in to another ${PROVIDER[harness]}`}
                  disabled={busy}
                  onClick={() => act({ type: "add", harness })}
                >
                  Sign in
                </button>
              </div>
            ))}
          </div>
          <p className="meta">Each sign-in stays in its own folder on the Mac. Chitti never shows or logs its token.</p>
        </section>
      ) : null}
    </>
  );
}

export const useSubscriptions = () => useRestView<SubscriptionsView>("subscriptions", "/api/subscriptions");

import { nameOf } from "@chitti/core/bots.logic";
import type { CardAnswer, ChatItemOf, LoginChoices } from "@chitti/core/protocol";
import { Toggle } from "bubli";
import { Eye, EyeOff, KeyRound, X } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useChitti } from "../../lib/store";
import { useRestView } from "../../lib/useRestView";
import { Bubble, Pane } from "../../ui/bubbles";
import { takeOver } from "../screen/screenStore";
import { PermissionChoices, useExpired } from "./ReviewScope";

type SignInItem = ChatItemOf<"card">;

async function sendSecret(body: Record<string, unknown>): Promise<string | null> {
  try {
    const response = await fetch("/api/sign-in/secret", {
      method: "POST",
      headers: { "content-type": "application/json", "x-chitti": "1" },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    const result = (await response.json()) as { ok: boolean; error?: string };
    return result.ok ? null : (result.error ?? "Couldn't sign in. Try again.");
  } catch {
    return "Couldn't reach Chitti. Your form was cleared. Try again.";
  }
}

function LoginSheet({ item, onClose }: { item: SignInItem; onClose: () => void }) {
  const [save, setSave] = useState(false);
  const expired = useExpired(item.card.type === "login" ? item.card.execution?.expiresAt : undefined);
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const previous = document.activeElement;
    first.current?.focus();
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  const c = item.card;
  if (c.type !== "login") return null;
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (expired || busy) return;
    const fields = new FormData(form);
    form.reset();
    setSave(false);
    setShow(false);
    setBusy(true);
    setError(null);
    const failed = await sendSecret({
      type: "login",
      botId: item.botId,
      itemId: item.id,
      username: fields.get("username"),
      password: fields.get("password"),
      authenticator: save ? fields.get("authenticator") : "",
      save,
    });
    setBusy(false);
    if (failed) setError(failed);
    else onClose();
  };
  return createPortal(
    <>
      <div className="scrim" onClick={busy ? undefined : onClose} aria-hidden="true" />
      <Pane
        as="form"
        className="sheet signin-sheet"
        aria-label={`Sign in to ${c.site}`}
        onSubmit={submit}
        onKeyDown={(e) => e.key === "Escape" && !busy && onClose()}
      >
        <div className="signin-head">
          <h3>Sign in to {c.site}</h3>
          <button type="button" className="btn ico" aria-label="Close" onClick={onClose} disabled={busy}>
            <X className="i" />
          </button>
        </div>
        <p className="signin-private">
          Private form for <bdi>{c.host}</bdi>. Your password and setup key stay out of chat.
        </p>
        {c.reason ? <p className="d">{c.reason}</p> : null}
        <label className="fl">
          <span>Email or username</span>
          <input
            ref={first}
            className="in"
            name="username"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            required
            maxLength={1024}
          />
        </label>
        <div className="fl">
          <span id={`pw-${item.id}`}>Password</span>
          <div className="signin-pw">
            <input
              className="in"
              name="password"
              aria-labelledby={`pw-${item.id}`}
              type={show ? "text" : "password"}
              autoComplete="new-password"
              required
              maxLength={4096}
            />
            <button
              type="button"
              className="btn ico"
              aria-label={show ? "Hide password" : "Show password"}
              aria-pressed={show}
              onClick={() => setShow(!show)}
            >
              {show ? <EyeOff className="i" /> : <Eye className="i" />}
            </button>
          </div>
        </div>
        <div className="signin-save">
          <Toggle
            color="oklch(62% 0.15 150)"
            checked={save}
            aria-label="Save to 1Password (agent vault)"
            onCheckedChange={setSave}
          />
          Save to 1Password (agent vault)
        </div>
        {save ? (
          <label className="fl">
            <span>Authenticator setup key (optional)</span>
            <input
              className="in"
              name="authenticator"
              type="password"
              autoComplete="off"
              maxLength={2048}
              placeholder="From the site's 2FA page"
            />
          </label>
        ) : null}
        {error ? (
          <p className="err" role="alert">
            {error}
          </p>
        ) : null}
        <div className="signin-foot">
          <p>
            {expired
              ? "This request expired. Ask for a new sign-in."
              : save
                ? "Save this login. I’ll ask before using it for another sign-in."
                : "Use these details for this sign-in only."}
          </p>
          <Bubble type="submit" className="btn pri press" disabled={busy || expired}>
            {busy ? "Signing in…" : "Sign in"}
          </Bubble>
        </div>
      </Pane>
    </>,
    document.querySelector(".cx") ?? document.body,
  );
}

function CodeCard({ item, busy: pending, error: failed, answer }: Parameters<typeof SignInCard>[0]) {
  const [submitting, setBusy] = useState(false);
  const busy = submitting || !!pending;
  const [error, setError] = useState<string | null>(null);
  const c = item.card;
  const expired = useExpired(c.type === "login-code" ? c.execution?.expiresAt : undefined);
  if (c.type !== "login-code") return null;
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (expired || busy) return;
    const code = new FormData(form).get("code");
    form.reset();
    setBusy(true);
    setError(null);
    const failed = await sendSecret({ type: "code", botId: item.botId, itemId: item.id, code });
    setBusy(false);
    setError(failed);
  };
  return (
    <form className="msg card signin-code" onSubmit={submit} aria-label={`Code for ${c.site}`}>
      <p className="t">{c.sentTo ? `${c.site} sent you a code` : `Enter the code for ${c.site}`}</p>
      {c.reason ? <p className="d">{c.reason}</p> : null}
      <label className="fl">
        <span>{c.sentTo ? `Sent to ${c.sentTo}` : "Code from your phone or authenticator"}</span>
        <input
          className="in"
          type="password"
          autoCapitalize="none"
          spellCheck={false}
          name="code"
          disabled={busy || expired}
          inputMode="numeric"
          autoComplete="one-time-code"
          placeholder="6-digit code"
          required
          maxLength={20}
        />
      </label>
      {error || failed ? (
        <p className="err" role="alert">
          {error ?? failed}
        </p>
      ) : null}
      <p className="d">
        {expired ? "Request expired. Ask for a new code." : `Entered privately on ${c.host}. The bot never sees it.`}
      </p>
      <div className="acts">
        <Bubble
          type="button"
          className="btn press"
          disabled={busy}
          onClick={() => answer("dismiss", { type: "dismissed" })}
        >
          Not now
        </Bubble>
        <Bubble type="submit" className="btn pri press" disabled={busy || expired}>
          {submitting ? "Entering…" : "Enter"}
        </Bubble>
      </div>
    </form>
  );
}

export function SignInCard({
  item,
  busy,
  error,
  answer,
}: {
  item: SignInItem;
  busy: string | null;
  error: string | null;
  answer: (key: string, value: CardAnswer) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const { state } = useChitti();
  const c = item.card;
  const err = error ? (
    <p className="err" role="alert">
      {error}
    </p>
  ) : null;
  const dismiss = (
    <Bubble
      type="button"
      className="btn press"
      disabled={!!busy}
      onClick={() => answer("dismiss", { type: "dismissed" })}
    >
      Not now
    </Bubble>
  );
  if (c.type === "login")
    return (
      <>
        <div className="msg">{c.reason ?? `I need to sign in to ${c.site}.`} Only you can enter your login.</div>
        <div className="msg card signin-row">
          <span className="signin-ico" aria-hidden="true">
            <KeyRound className="i" />
          </span>
          <div className="grow">
            <p className="t">Sign in to {c.site}</p>
            <p className="d">{c.host} · opens a secure form</p>
          </div>
          <div className="acts">
            {dismiss}
            <Bubble type="button" className="btn pri press" disabled={!!busy} onClick={() => setOpen(true)}>
              Open
            </Bubble>
          </div>
          {err}
          {open ? <LoginSheet item={item} onClose={() => setOpen(false)} /> : null}
        </div>
      </>
    );
  if (c.type === "login-code") return <CodeCard item={item} busy={busy} error={error} answer={answer} />;
  if (c.type === "login-phone")
    return (
      <div className="msg card">
        <p className="t">Approve on your phone</p>
        <p className="d">Approve the sign-in for {c.host} on your phone.</p>
        {c.reason ? <p className="d">{c.reason}</p> : null}
        {c.number ? (
          <p className="d">
            If it asks for a number, type this one: <span className="signin-num">{c.number}</span>
          </p>
        ) : null}
        <p className="d">This card closes when the page moves on.</p>
        {err}
        <div className="acts">
          {dismiss}
          <Bubble type="button" className="btn press" disabled={!!busy} onClick={() => takeOver(item.botId, item.id)}>
            Take over
          </Bubble>
        </div>
      </div>
    );
  if (c.type === "login-permission" && c.choices)
    return <LoginPicker key={item.id} item={item} busy={busy} error={error} answer={answer} />;
  if (c.type === "login-permission")
    return (
      <div className="msg card">
        <p className="t">
          Let "{nameOf(state, item.botId)}" use your {c.site} login?
        </p>
        <p className="d">
          <bdi>{c.host}</bdi>
          {c.owner ? ` · Saved by ${nameOf(state, c.owner)}` : ""}
        </p>
        {c.reason ? <p className="d">"{c.reason}"</p> : null}
        <PermissionChoices
          bot={nameOf(state, item.botId)}
          scope={item.fromThread ? "Allow once" : "Once"}
          onceOnly={Boolean(item.fromThread)}
          temporary={
            item.fromThread
              ? "Chitti types this saved login for this sign-in only. Neither the bot nor the thread sees the password."
              : "Use this saved login for this sign-in only. The bot won’t see the password."
          }
          permanent={`Let this bot use this saved login again on ${c.host}. Change this anytime in Passwords.`}
          busy={busy}
          expiresAt={c.execution?.expiresAt}
          onAnswer={(decision) => answer(decision, { type: "login-permission", decision })}
        />
        {err}
      </div>
    );
  return null;
}

function LoginPicker({ item, busy, error, answer }: Parameters<typeof SignInCard>[0]) {
  const { data, failed, retry } = useRestView<LoginChoices>(
    "signIns",
    `/api/sign-in/choices?card=${encodeURIComponent(item.id)}`,
  );
  const [choice, select] = useState("");
  const { state } = useChitti();
  const card = item.card;
  if (card.type !== "login-permission") return null;
  const selected = data?.some((login) => login.ref === choice);
  return (
    <div className="msg card login-picker">
      <p className="t">Choose a login for {card.host}</p>
      {card.reason && <p className="d">{card.reason}</p>}
      {failed ? (
        <button type="button" className="btn" onClick={retry}>
          Retry loading logins
        </button>
      ) : !data ? (
        <p className="d">Loading logins…</p>
      ) : !data.length ? (
        <p className="d">No logins are available for this request.</p>
      ) : (
        <div className="rows">
          {data.map(({ ref, title, account }) => (
            <label className="opt" key={ref}>
              <input
                type="radio"
                name={item.id}
                disabled={!!busy}
                checked={choice === ref}
                onChange={() => select(ref)}
              />
              <span>
                {title}
                {account && account !== title && <small>{account}</small>}
              </span>
            </label>
          ))}
        </div>
      )}
      <p className="d">
        Chitti will use this login once for {nameOf(state, item.botId)}. The password stays out of chat.
      </p>
      <div className="acts">
        <Bubble
          type="button"
          className="btn press"
          disabled={!!busy}
          onClick={() => answer("no", { type: "login-permission", decision: "no" })}
        >
          No
        </Bubble>
        <Bubble
          type="button"
          className="btn pri press"
          disabled={!!busy || failed || !selected}
          onClick={() => answer("once", { type: "login-permission", decision: "once", choice })}
        >
          Use once
        </Bubble>
      </div>
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

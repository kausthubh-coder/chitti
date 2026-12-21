import { nameOf } from "@chitti/core/bots.logic";
import type { CardAnswer, ChatItemOf, LoginChoices } from "@chitti/core/protocol";
import { useState } from "react";
import { useChitti } from "../../lib/store";
import { useRestView } from "../../lib/useRestView";
import { Bubble } from "../../ui/bubbles";
import { PermissionChoices } from "./ReviewScope";

type SignInItem = ChatItemOf<"card">;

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
  const { state } = useChitti();
  const c = item.card;
  const err = error ? (
    <p className="err" role="alert">
      {error}
    </p>
  ) : null;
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

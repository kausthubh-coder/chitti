import { nameOf } from "@chitti/core/bots.logic";
import type { CardAnswer, ChatItemOf, LoginChoices } from "@chitti/core/protocol";
import { useState } from "react";
import { useChitti } from "../../lib/store";
import { useRestView } from "../../lib/useRestView";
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
  const thing = card.saved ?? "login";
  return (
    <div className="msg card login-picker">
      <p className="t">
        Choose a {thing} for {card.host}
      </p>
      {card.reason && <p className="d">{card.reason}</p>}
      {card.frames && <p className="d">The card form on this page is from {card.frames.join(" and ")}.</p>}
      {failed ? (
        <button type="button" className="btn" onClick={retry}>
          Retry loading {thing}s
        </button>
      ) : !data ? (
        <p className="d">Loading {thing}s…</p>
      ) : !data.length ? (
        <p className="d">No {thing}s are available for this request.</p>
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
                {account && account !== title && <small>{card.saved ? `Ends in ${account}` : account}</small>}
              </span>
            </label>
          ))}
        </div>
      )}
      <PermissionChoices
        bot={nameOf(state, item.botId)}
        scope="Once"
        onceOnly={Boolean(item.fromThread || card.saved)}
        needsPick={!selected}
        temporary={
          card.saved
            ? "Fill in the card you pick, this time only. The bot won’t see the number. It asks you again before it pays."
            : "Use the login you pick for this sign-in only. The bot won’t see the password."
        }
        permanent={`Let this bot use the login you picked whenever it signs in on ${card.host}. Change this anytime in Passwords.`}
        busy={busy}
        expiresAt={card.execution?.expiresAt}
        onAnswer={(decision) =>
          answer(decision, { type: "login-permission", decision, ...(decision === "no" ? {} : { choice }) })
        }
      />
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

import { nameOf } from "@chitti/core/bots.logic";
import { phonePlugin } from "@chitti/core/phone.logic";
import type { CardAnswer, ChatItemOf } from "@chitti/core/protocol";
import { Hand, Monitor, Shield, Smartphone } from "lucide-react";
import { useState } from "react";
import { client, useChitti } from "../../lib/store";
import { Markdown } from "../../ui/Markdown";
import { takeOver, useScreenView, watch } from "../screen/screenStore";
import { useBrowserStream } from "../screen/useBrowserStream";
import { useSnapshot } from "../screen/useSnapshot";

import { SignInCard } from "./SignInCard";

type CardItem = ChatItemOf<"card">;

function useAnswer(item: CardItem) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const answer = async (key: string, value: CardAnswer) => {
    setBusy(key);
    setError(null);
    const receipt = await client.send({ type: "card.answer", botId: item.botId, itemId: item.id, answer: value });
    setBusy(null);
    if (!receipt.ok) setError(receipt.error);
  };
  return { busy, error, answer };
}

export function LiveScreen({
  target,
  label,
  onOpen,
  botId,
  screen = "tab",
}: {
  target: string | null;
  label: string;
  onOpen?: () => void;
  botId?: string;
  screen?: "tab" | "desktop";
}) {
  const view = useScreenView();
  const streaming = screen === "tab" && Boolean(botId);
  const browser = useBrowserStream(botId ?? "", 640, streaming && !view);
  const snap = useSnapshot(1500, !streaming && !view);
  const src = streaming ? (browser.frame ? `data:image/jpeg;base64,${browser.frame.data}` : null) : snap.src;
  return (
    <button
      type="button"
      className="screen"
      onClick={onOpen}
      aria-label={`Live screen: ${label.toLowerCase()}`}
      disabled={!onOpen}
      ref={(el) => {
        snap.ref.current = el;
        browser.ref.current = el;
      }}
    >
      {src ? (
        <img className="shot" src={src} alt={streaming ? `${botId} live browser` : "The Mac screen"} />
      ) : (
        <div className="noscreen">
          <Monitor className="i" />
          <span>
            {streaming ? browser.message : snap.failed ? "The screen isn't available" : (target ?? "The Mac's screen")}
          </span>
        </div>
      )}
      {src ? (
        <span className="live">
          <i />
          Live
        </span>
      ) : null}
      {onOpen ? (
        <span className="go">
          <Hand className="i s" />
          {label}
        </span>
      ) : null}
    </button>
  );
}

export function Card({ item, working }: { item: CardItem; working: boolean }) {
  const { busy, error, answer } = useAnswer(item);
  const { state } = useChitti();
  const onTakeOver = () => takeOver(item.botId, item.id, item.card.type === "blocked" ? item.card.screen : "tab");
  const onWatch = () => watch(item.botId, item.card.type === "watch" ? item.card.screen : "tab");
  const c = item.card;
  if (c.type === "watch") {
    if (!working) return null;
    return (
      <div className="msg card">
        <LiveScreen botId={item.botId} screen={c.screen} target={c.target} label="Watch" onOpen={onWatch} />
        <p className="d">{c.note}</p>
      </div>
    );
  }
  if (item.answer) return null;
  if (c.type === "login" || c.type === "login-code" || c.type === "login-phone" || c.type === "login-permission")
    return <SignInCard item={item} busy={busy} error={error} answer={answer} />;
  const err = error ? <p className="err">{error}</p> : null;
  if (c.type === "question")
    return (
      <div className="msg card">
        <p className="t">{c.prompt}</p>
        <div className="rows">
          {c.options.map((o) => (
            <button
              key={o.key}
              type="button"
              className="opt"
              disabled={Boolean(busy)}
              onClick={() => answer(o.key, { type: "option", key: o.key })}
            >
              <span className="k">{o.key}</span>
              {o.label}
            </button>
          ))}
        </div>
        {err}
      </div>
    );
  if (c.type === "approval")
    return (
      <div className="msg card">
        <span className="flag">
          <Shield className="i s" />
          {c.action === "pay"
            ? "Approve to pay"
            : c.action === "submit"
              ? "Approve to submit"
              : c.action === "send"
                ? "Approve to send"
                : "Approve"}
        </span>
        <p className="t">{c.title}</p>
        {c.rows.length ? (
          <div className="rows">
            <dl className="kv">
              {c.rows.map(([k, v]) => (
                <div key={k} className="kvr">
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          </div>
        ) : null}
        {c.preview ? (
          <div className="preview">
            <span className="cap">{c.action === "send" ? "What will be sent" : "What will be submitted"}</span>
            {c.action === "send" ? <p className="plain">{c.preview}</p> : <Markdown text={c.preview} />}
          </div>
        ) : null}
        <div className="acts">
          <button
            type="button"
            className="btn pri press"
            disabled={Boolean(busy)}
            onClick={() => answer("yes", { type: "approve" })}
          >
            {busy === "yes" ? "Approving…" : c.confirm}
          </button>
          <button
            type="button"
            className="btn press"
            disabled={Boolean(busy)}
            onClick={() => answer("no", { type: "decline" })}
          >
            {c.decline}
          </button>
        </div>
        {err}
      </div>
    );
  if (c.type === "phone-access")
    return (
      <div className="msg card">
        <span className="flag">
          <Smartphone className="i s" />
          On your phone
        </span>
        <p className="t">
          Let "{nameOf(state, item.botId)}" use {phonePlugin(c.plugin)?.name ?? c.plugin}?
        </p>
        <p className="d">It wants to {c.action}.</p>
        {c.reason ? <p className="d">"{c.reason}"</p> : null}
        <div className="acts">
          {(["no", "once", "always"] as const).map((decision) => (
            <button
              key={decision}
              type="button"
              className={`btn press${decision === "always" ? " pri" : ""}`}
              disabled={Boolean(busy)}
              onClick={() => answer(decision, { type: "access", decision })}
            >
              {decision === "no" ? "No" : decision === "once" ? "10 min" : "Always"}
            </button>
          ))}
        </div>
        {err}
      </div>
    );
  return (
    <div className="msg card">
      <span className="flag">
        <Hand className="i s" />
        Needs you
      </span>
      <LiveScreen botId={item.botId} screen={c.screen} target={c.target} label="Take over" onOpen={onTakeOver} />
      <p className="d">{c.reason}</p>
      <div className="acts">
        <button type="button" className="btn pri press" onClick={onTakeOver}>
          Take over
        </button>
        {c.link ? (
          <a className="btn press" href={c.link.url} target="_blank" rel="noreferrer">
            {c.link.label}
          </a>
        ) : null}
        <button
          type="button"
          className="btn press"
          disabled={Boolean(busy)}
          onClick={() => answer("ok", { type: "handled", how: "approved-elsewhere", heldMs: 0 })}
        >
          I approved it
        </button>
      </div>
      {err}
    </div>
  );
}

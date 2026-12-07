import {
  approvalFlag,
  checksSummary,
  isMeetingApproval,
  meetLink,
  previewCaption,
  shortLink,
} from "@chitti/core/approval.logic";
import { nameOf } from "@chitti/core/bots.logic";
import { phonePlugin } from "@chitti/core/phone.logic";
import {
  type ApprovalCard,
  type CardAnswer,
  type ChatItemOf,
  type PullRequestFacts,
  WebhookSecret,
} from "@chitti/core/protocol";
import { ExternalLink, GitMerge, Hand, Mail, Maximize2, Monitor, Shield, Smartphone, Video } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { afterPaint, useVisibleTiming } from "../../lib/paint";
import { client, useChitti } from "../../lib/store";
import { Bubble } from "../../ui/bubbles";
import { Markdown } from "../../ui/Markdown";
import "./cards.css";
import { takeOver, useScreenView, watch } from "../screen/screenStore";
import { useBrowserStream } from "../screen/useBrowserStream";
import { useSnapshot } from "../screen/useSnapshot";

import { DynamicCardView } from "./DynamicCard";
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
          <Maximize2 className="i s" />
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
  const onOpenBlocked = () => watch(item.botId, item.card.type === "blocked" ? item.card.screen : "tab", item.id);
  const c = item.card;
  const approvalRef = useVisibleTiming(c.type === "approval" && !item.answer, () => client.approvalShown(item.id));
  useEffect(() => {
    if (c.type !== "approval" || item.answer) return;
    const openedWith = client;
    return () => {
      const closed = openedWith.getSnapshot().state.bots[item.botId]?.items.find((entry) => entry.id === item.id);
      if (closed?.kind === "card" && closed.answer) afterPaint(() => openedWith.approvalClosed(item.id));
    };
  }, [c.type, item.answer, item.botId, item.id]);
  if (c.type === "webhook-secret") return <WebhookSetupCard id={item.id} url={c.url} claimed={!!item.answer} />;
  if (c.type === "watch") {
    if (!working) return null;
    return (
      <div className="msg card">
        <LiveScreen botId={item.botId} screen={c.screen} target={c.target} label="Watch" onOpen={onWatch} />
        <p className="d">{c.note}</p>
      </div>
    );
  }
  if (c.type === "dynamic") return <DynamicCardView item={item} card={c} busy={busy} error={error} answer={answer} />;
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
    return <Approval card={c} busy={busy} answer={answer} err={err} approvalRef={approvalRef} />;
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
            <Bubble
              key={decision}
              type="button"
              className={`btn press${decision === "always" ? " pri" : ""}`}
              disabled={Boolean(busy)}
              onClick={() => answer(decision, { type: "access", decision })}
            >
              {decision === "no" ? "No" : decision === "once" ? "10 min" : "Always"}
            </Bubble>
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
      <LiveScreen botId={item.botId} screen={c.screen} target={c.target} label="Open" onOpen={onOpenBlocked} />
      <p className="d">{c.reason}</p>
      <div className="acts">
        <Bubble type="button" className="btn pri press" onClick={onTakeOver}>
          Take over
        </Bubble>
        {c.link ? (
          <a className="btn press" href={c.link.url} target="_blank" rel="noreferrer">
            {c.link.label}
          </a>
        ) : null}
        <Bubble
          type="button"
          className="btn press"
          disabled={Boolean(busy)}
          onClick={() =>
            c.approvalId
              ? answer("cancel", { type: "dismissed" })
              : answer("ok", { type: "handled", how: "approved-elsewhere", heldMs: 0 })
          }
        >
          {c.approvalId ? "Cancel review" : "I approved it"}
        </Bubble>
      </div>
      {err}
    </div>
  );
}

function RowValue({ value }: { value: string }) {
  const meet = meetLink(value);
  const link = meet ? { href: meet.href, text: `Google Meet · ${meet.code}` } : shortLink(value);
  if (!link) return value;
  return (
    <a className="rowlink" href={link.href} target="_blank" rel="noreferrer" title={value}>
      {meet ? <Video className="i s" /> : <ExternalLink className="i s" />}
      <span>{link.text}</span>
    </a>
  );
}

function Approval({
  card,
  busy,
  answer,
  err,
  approvalRef,
}: {
  card: ApprovalCard;
  busy: string | null;
  answer: (key: string, value: CardAnswer) => void;
  err: ReactNode;
  approvalRef: ReturnType<typeof useVisibleTiming>;
}) {
  const about = card.about;
  const Icon = isMeetingApproval(card)
    ? Video
    : card.action === "merge"
      ? GitMerge
      : about?.kind === "email"
        ? Mail
        : Shield;
  return (
    <div className="msg card" ref={approvalRef}>
      <span className="flag">
        <Icon className="i s" />
        {approvalFlag(card)}
      </span>
      <p className="t">{card.title}</p>
      <ApprovalBody card={card} />
      <div className="acts">
        <Bubble
          type="button"
          className="btn pri press"
          disabled={Boolean(busy)}
          onClick={() => answer("yes", { type: "approve" })}
        >
          {busy === "yes" ? "Approving…" : card.confirm}
        </Bubble>
        <Bubble
          type="button"
          className="btn press"
          disabled={Boolean(busy)}
          onClick={() => answer("no", { type: "decline" })}
        >
          {card.decline}
        </Bubble>
        {about?.kind === "pr" ? (
          <a className="btn ghost press" href={about.pr.url} target="_blank" rel="noreferrer">
            <ExternalLink className="i s" />
            GitHub
          </a>
        ) : null}
      </div>
      {err}
    </div>
  );
}

export function ApprovalBody({ card }: { card: ApprovalCard }) {
  const about = card.about;
  const facts = card.rows;
  return (
    <>
      {about?.kind === "email" ? (
        <div className="rows email">
          <dl className="kv">
            {about.email.from ? (
              <div className="kvr">
                <dt>From</dt>
                <dd>{about.email.from}</dd>
              </div>
            ) : null}
            <div className="kvr">
              <dt>To</dt>
              <dd>{about.email.to.join(", ")}</dd>
            </div>
            {about.email.cc.length ? (
              <div className="kvr">
                <dt>Cc</dt>
                <dd>{about.email.cc.join(", ")}</dd>
              </div>
            ) : null}
            {about.email.bcc?.length ? (
              <div className="kvr">
                <dt>Bcc</dt>
                <dd>{about.email.bcc.join(", ")}</dd>
              </div>
            ) : null}
          </dl>
          <div className="mail">
            <p className="subj">{about.email.subject || "(no subject)"}</p>
            <p className="plain">{about.email.body}</p>
          </div>
        </div>
      ) : null}
      {about?.kind === "pr" ? <PullRequest pr={about.pr} /> : null}
      {facts.length ? (
        <div className="rows">
          <dl className="kv">
            {facts.map(([k, v]) => (
              <div key={k} className="kvr">
                <dt>{k}</dt>
                <dd>
                  <RowValue value={v} />
                </dd>
              </div>
            ))}
          </dl>
        </div>
      ) : null}
      {card.preview ? (
        <div className="preview">
          <span className="cap">{previewCaption(card)}</span>
          {card.action === "send" ? <p className="plain">{card.preview}</p> : <Markdown text={card.preview} />}
        </div>
      ) : null}
    </>
  );
}

function PullRequest({ pr }: { pr: PullRequestFacts }) {
  const checks = checksSummary(pr.checks);
  return (
    <div className="rows pull">
      <div className="prhead">
        <span className="repo">
          {pr.repo} #{pr.number}
        </span>
        <p className="prt">{pr.title}</p>
        <span className="branches">
          <code>{pr.head}</code>
          <span aria-hidden="true">→</span>
          <code>{pr.base}</code>
        </span>
      </div>
      <div className="prstats">
        <span className="add">+{pr.additions.toLocaleString()}</span>
        <span className="del">−{pr.deletions.toLocaleString()}</span>
        <span>
          {pr.files} {pr.files === 1 ? "file" : "files"}
        </span>
        <span className={`checks ${checks.tone}`}>
          <i />
          {checks.text}
        </span>
      </div>
    </div>
  );
}

function WebhookSetupCard({ id, url, claimed }: { id: string; url: string; claimed: boolean }) {
  const [status, setStatus] = useState("");
  const [copying, setCopying] = useState(false);
  const [manual, setManual] = useState("");
  async function copy() {
    setCopying(true);
    setStatus("");
    try {
      const claim = async () => {
        const response = await fetch(`/api/routines/webhook-secret/${encodeURIComponent(id)}`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-chitti": "1" },
          body: "{}",
        });
        if (!response.ok) throw new Error();
        return WebhookSecret.parse(await response.json()).secret;
      };
      let secret: string | undefined;
      if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
        const pending = claim().then((value) => {
          secret = value;
          return new Blob([value], { type: "text/plain" });
        });
        try {
          await navigator.clipboard.write([new ClipboardItem({ "text/plain": pending })]);
        } catch {
          await pending;
          if (secret) setManual(secret);
          return;
        }
      } else {
        secret = await claim();
        try {
          await navigator.clipboard.writeText(secret);
        } catch {
          setManual(secret);
          return;
        }
      }
      setStatus("Secret copied.");
    } catch {
      setStatus("The secret is unavailable.");
    } finally {
      setCopying(false);
    }
  }
  return (
    <div className="msg card">
      <b>Webhook setup</b>
      <p>{url}</p>
      {manual ? (
        <input aria-label="Webhook secret" readOnly value={manual} onFocus={(event) => event.currentTarget.select()} />
      ) : null}
      {manual ? (
        <button type="button" onClick={() => setManual("")}>
          Hide secret
        </button>
      ) : null}
      {claimed ? null : (
        <button type="button" disabled={copying} onClick={copy}>
          Copy signing secret
        </button>
      )}
      {status ? <p role="status">{status}</p> : null}
    </div>
  );
}

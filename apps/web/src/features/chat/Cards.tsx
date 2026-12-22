import {
  approvalFlag,
  approvalOrigin,
  approvalScreen,
  checksSummary,
  grantDetail,
  grantOffered,
  isMeetingApproval,
  meetLink,
  previewCaption,
  shortLink,
  siteLabel,
} from "@chitti/core/approval.logic";
import { nameOf } from "@chitti/core/bots.logic";
import { formatBytes } from "@chitti/core/files.logic";
import { phonePlugin } from "@chitti/core/phone.logic";
import {
  type ApprovalCard,
  type BlockedCard,
  type CardAnswer,
  type ChatItemOf,
  type PullRequestFacts,
  WebhookSecret,
} from "@chitti/core/protocol";
import { holderLine, screenHolder } from "@chitti/core/today.logic";
import {
  ExternalLink,
  FileText,
  GitMerge,
  Hand,
  KeyRound,
  Mail,
  Maximize2,
  Monitor,
  Shield,
  Smartphone,
  Video,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { afterPaint, useVisibleTiming } from "../../lib/paint";
import { client, useChitti } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { Bubble } from "../../ui/bubbles";
import { Markdown } from "../../ui/Markdown";
import "./cards.css";
import { giveBack, takeOver, useScreenView, watch } from "../screen/screenStore";
import { useBrowserStream } from "../screen/useBrowserStream";
import { useSnapshot } from "../screen/useSnapshot";
import { helperName } from "./activity.logic";
import { DynamicCardView } from "./DynamicCard";
import { PermissionChoices, ReviewScope, useExpired } from "./ReviewScope";
import { SignInCard } from "./SignInCard";

type CardItem = ChatItemOf<"card">;

function useAnswer(item: CardItem) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef(false);
  const answer = async (key: string, value: CardAnswer) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(key);
    setError(null);
    const receipt = await client.send({ type: "card.answer", botId: item.botId, itemId: item.id, answer: value });
    pending.current = false;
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
  holder = null,
}: {
  target: string | null;
  label: string;
  onOpen?: () => void;
  botId?: string;
  screen?: "tab" | "desktop";
  holder?: ReactNode;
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
      {holder}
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
  const onWatch = () => watch(item.botId, item.card.type === "watch" ? item.card.screen : "tab");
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
  if (c.type === "login" || c.type === "login-code" || c.type === "login-phone") return null;
  if (c.type === "login-permission") return <SignInCard item={item} busy={busy} error={error} answer={answer} />;
  const err = error ? (
    <p role="alert" className="err">
      {error}
    </p>
  ) : null;
  if (c.type === "question")
    return (
      <div className="msg card">
        {item.waiter?.kind === "message" && item.waiter.worker ? (
          <span className="request-helper">
            {helperName(item.waiter.worker)}
            {item.waiter.revision ? ` · Revision ${item.waiter.revision}` : ""}
          </span>
        ) : null}
        <p className="t">{c.prompt}</p>
        <div className="rows">
          {c.options.map((o) => (
            <button
              key={o.key}
              type="button"
              className="opt"
              disabled={Boolean(busy)}
              aria-busy={busy === o.key}
              onKeyDown={(event) => {
                if (
                  event.altKey ||
                  event.ctrlKey ||
                  event.metaKey ||
                  event.shiftKey ||
                  !["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)
                )
                  return;
                const all = event.currentTarget.parentElement?.querySelectorAll("button");
                if (!all?.length) return;
                const current = Array.from(all).indexOf(event.currentTarget);
                const index =
                  event.key === "Home"
                    ? 0
                    : event.key === "End"
                      ? all.length - 1
                      : (current + (event.key === "ArrowDown" ? 1 : -1) + all.length) % all.length;
                event.preventDefault();
                all[index]?.focus();
              }}
              onClick={() => answer(o.key, { type: "option", key: o.key })}
            >
              <span className="k">{o.key}</span>
              {o.label}
              {busy === o.key ? " · Sending…" : null}
            </button>
          ))}
        </div>
        {err}
      </div>
    );
  if (c.type === "approval")
    return <Approval card={c} item={item} busy={busy} answer={answer} err={err} approvalRef={approvalRef} />;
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
        {c.reason ? <p className="d">Goal · {c.reason}</p> : null}
        {c.reviewBeforeSend ? <p className="d">You’ll review the text before it goes out.</p> : null}
        <PermissionChoices
          bot={nameOf(state, item.botId)}
          scope="10 min"
          temporary="This bot can use this phone feature for 10 minutes, including other requests already waiting for it."
          permanent="This bot can use this feature again until you remove access in the bot’s settings. Separate action approvals still apply."
          busy={busy}
          expiresAt={c.execution?.expiresAt}
          onAnswer={(decision) => answer(decision, { type: "access", decision })}
        />
        {err}
      </div>
    );
  return <TakeOverCard item={item} card={c} />;
}

function HeldActions({ botId, screen, itemId }: { botId: string; screen: "tab" | "desktop"; itemId: string }) {
  return (
    <>
      <Bubble type="button" className="btn pri press" onClick={() => giveBack(false, { botId, screen })}>
        I'm done
      </Bubble>
      <Bubble type="button" className="btn press" onClick={() => watch(botId, screen, itemId)}>
        Open screen
      </Bubble>
    </>
  );
}

export function TakeOverActions({ item, card }: { item: CardItem; card: BlockedCard }) {
  const { busy, error, answer } = useAnswer(item);
  const { state } = useChitti();
  const holder = screenHolder(state, item.botId, card.screen);
  const onOpen = () => watch(item.botId, card.screen, item.id);
  const onTakeOver = () => takeOver(item.botId, item.id, card.screen);
  const handled = card.signIn ? (
    <Bubble
      type="button"
      className="btn press"
      disabled={Boolean(busy)}
      onClick={() => answer("dismiss", { type: "dismissed" })}
    >
      Not now
    </Bubble>
  ) : (
    <Bubble
      type="button"
      className="btn press"
      disabled={Boolean(busy)}
      onClick={() => answer("ok", { type: "handled", how: "approved-elsewhere", heldMs: 0 })}
    >
      I did it
    </Bubble>
  );
  const link = card.link ? (
    <a className="btn press" href={card.link.url} target="_blank" rel="noreferrer">
      {card.link.label}
    </a>
  ) : null;
  const acts =
    holder?.kind === "you" ? (
      <HeldActions botId={item.botId} screen={card.screen} itemId={item.id} />
    ) : holder?.kind === "other" ? (
      <>
        <Bubble type="button" className="btn press" onClick={onOpen}>
          <Monitor className="i s" />
          Watch
        </Bubble>
        <Bubble type="button" className="btn ghost press" onClick={onTakeOver}>
          Take over anyway
        </Bubble>
      </>
    ) : (
      <>
        <Bubble type="button" className="btn pri press" onClick={onTakeOver}>
          <Hand className="i s" />
          Take over
        </Bubble>
        {link}
        {handled}
      </>
    );
  return (
    <>
      <div className="acts">{acts}</div>
      {error ? <p className="err">{error}</p> : null}
    </>
  );
}

function TakeOverCard({ item, card }: { item: CardItem; card: BlockedCard }) {
  const { state } = useChitti();
  const bot = state.bots[item.botId]?.bot;
  const holder = screenHolder(state, item.botId, card.screen);
  const site = card.target ?? (card.screen === "desktop" ? "Mac" : null);
  const onOpen = () => watch(item.botId, card.screen, item.id);
  return (
    <div className="msg card tko">
      <span className="tko-h">
        {bot ? <Avatar bot={bot} face="need" size={22} dot={false} /> : null}
        <b>{nameOf(state, item.botId)}</b>
        {site ? <span>· {site}</span> : null}
      </span>
      <LiveScreen
        botId={item.botId}
        screen={card.screen}
        target={card.target}
        label="Open"
        onOpen={onOpen}
        holder={
          holder ? (
            <span className={`held held-${holder.kind}`}>
              <i />
              {holderLine(state, holder)}
            </span>
          ) : null
        }
      />
      {card.signIn ? <p className="t">Sign in needed</p> : null}
      <p className="d">
        {holder?.kind === "you"
          ? `${nameOf(state, item.botId)} can't use this screen until you give it back.`
          : card.reason}
      </p>
      {card.goal ? <p className="d">{card.goal}</p> : null}
      <TakeOverActions item={item} card={card} />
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
  item,
  busy,
  answer,
  err,
  approvalRef,
}: {
  card: ApprovalCard;
  item: CardItem;
  busy: string | null;
  answer: (key: string, value: CardAnswer) => void;
  err: ReactNode;
  approvalRef: ReturnType<typeof useVisibleTiming>;
}) {
  const about = card.about;
  const expired = useExpired(card.execution?.expiresAt);
  const { state } = useChitti();
  const [lasting, setLasting] = useState(false);
  const lastingActions = useRef<HTMLDivElement>(null);
  const { botId } = item;
  const always = !expired && grantOffered(card) !== null;
  const screen = approvalScreen(card);
  const holding = screen !== null && screenHolder(state, botId, screen)?.kind === "you";
  useEffect(() => {
    if (lasting) lastingActions.current?.scrollIntoView({ block: "nearest" });
  }, [lasting]);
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
        {card.site ? <bdi className="where">{siteLabel(card.site)}</bdi> : null}
      </span>
      <p className="t">{card.title}</p>
      <ApprovalBody card={card} onShot={() => watch(botId, "tab", item.id)} />
      {screen && holding ? (
        <>
          <p className="d">{nameOf(state, botId)} can't use this screen until you give it back.</p>
          <div className="acts">
            <HeldActions botId={botId} screen={screen} itemId={item.id} />
          </div>
        </>
      ) : always && lasting ? (
        <>
          <div className="review-scope">
            <KeyRound size={16} aria-hidden="true" />
            <div>
              <strong>Always allow {nameOf(state, botId)}?</strong>
              <p>{grantDetail(card, nameOf(state, botId))}</p>
            </div>
          </div>
          <div className="acts permission-actions" ref={lastingActions}>
            <Bubble className="btn press" type="button" disabled={Boolean(busy)} onClick={() => setLasting(false)}>
              Back
            </Bubble>
            <Bubble
              className="btn pri press"
              type="button"
              disabled={Boolean(busy)}
              onClick={() => answer("always", { type: "approve", always: true })}
            >
              {busy === "always" ? "Confirming…" : "Always allow"}
            </Bubble>
          </div>
        </>
      ) : (
        <div className="acts">
          <Bubble
            type="button"
            className="btn pri press"
            disabled={Boolean(busy) || expired}
            onClick={() => answer("yes", { type: "approve" })}
          >
            {expired ? "Expired" : busy === "yes" ? "Approving…" : card.confirm}
          </Bubble>
          {always ? (
            <Bubble className="btn press" type="button" disabled={Boolean(busy)} onClick={() => setLasting(true)}>
              Always allow
            </Bubble>
          ) : null}
          <Bubble
            type="button"
            className="btn press"
            disabled={Boolean(busy)}
            onClick={() => answer("no", { type: "decline" })}
          >
            {busy === "no" ? "Declining…" : card.decline}
          </Bubble>
          {screen ? (
            <Bubble
              className="btn ghost press"
              type="button"
              disabled={Boolean(busy)}
              onClick={() => takeOver(botId, item.id, screen)}
            >
              <Hand className="i s" />
              Take over
            </Bubble>
          ) : null}
          {about?.kind === "pr" ? (
            <a className="btn ghost press" href={about.pr.url} target="_blank" rel="noreferrer">
              <ExternalLink className="i s" />
              GitHub
            </a>
          ) : null}
        </div>
      )}
      {err}
    </div>
  );
}

export function ApprovalBody({ card, onShot }: { card: ApprovalCard; onShot?: () => void }) {
  const { state } = useChitti();
  const about = card.about;
  const facts = card.rows;
  const origin = approvalOrigin(card.origin, state);
  return (
    <>
      {origin ? <p className="d small origin">{origin}</p> : null}
      {card.shot ? (
        <button type="button" className="screen" onClick={onShot} disabled={!onShot}>
          <img
            className="shot"
            src={card.shot}
            alt={`${card.site ? siteLabel(card.site) : "The page"} when it asked`}
          />
          {onShot ? (
            <span className="go">
              <Maximize2 className="i s" />
              Open live
            </span>
          ) : null}
        </button>
      ) : null}
      {card.goal ? <p className="d">{card.goal}</p> : null}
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
      {card.file ? (
        <div className="file">
          <span className="fi">
            <FileText className="i s" />
          </span>
          <span>
            <b>{card.file.name}</b>
            <small>{formatBytes(card.file.size)}</small>
          </span>
        </div>
      ) : null}
      {card.site ? null : <ReviewScope card={card} />}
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

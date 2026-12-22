import {
  approvalOrigin,
  approvalScreen,
  approveWith,
  checksSummary,
  hisWording,
  paymentView,
} from "@chitti/core/approval.logic";
import { groupTitle } from "@chitti/core/approvalGroupView.logic";
import { acceptLabel, askTitle, declineLabel } from "@chitti/core/ask.logic";
import { nameOf } from "@chitti/core/bots.logic";
import { foldAbout } from "@chitti/core/cardFacts.logic";
import { cardAsked } from "@chitti/core/chat.logic";
import type { ChatRow, OpenAsk } from "@chitti/core/chatRows.logic";
import { sendEmail } from "@chitti/core/emailEdit.logic";
import { formatBytes } from "@chitti/core/files.logic";
import { mcpAddress, mcpApp } from "@chitti/core/mcp.logic";
import {
  type ApprovalCard,
  type BlockedCard,
  type CardAnswer,
  type CardState,
  type ChatItemOf,
  type ConnectCard,
  type LoginChoices,
  type PrivateBox,
  WebhookSecret,
} from "@chitti/core/protocol";
import { alwaysOffer, thingLine, thingTitle } from "@chitti/core/settled.logic";
import { threadAskLabel } from "@chitti/core/t3Card.logic";
import { holderLine, screenHolder } from "@chitti/core/today.logic";
import { Check, ChevronDown, CreditCard, Smartphone } from "lucide-react";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { afterPaint, useVisibleTiming } from "../../lib/paint";
import { client, useChitti } from "../../lib/store";
import { useRestView } from "../../lib/useRestView";
import { useSave } from "../../lib/useSave";
import { Brand } from "../../ui/Brand";
import { Markdown } from "../../ui/Markdown";
import { ConnectApp } from "../connections/ConnectApp";
import { OwnServer } from "../connections/OwnServer";
import { postPrivate } from "../connections/useConnections";
import { RuleSheet } from "../rules/RuleSheet";
import { LivePicture } from "../screen/LivePicture";
import { giveBack, takeOver, watch } from "../screen/screenStore";
import { Clip, MoreFacts, ShownFacts } from "./CardFacts";
import { DynamicForm } from "./DynamicCard";
import { EmailBody, type EmailEditor, EmailHead, EmailRows, useEmailEditor } from "./EmailCard";
import { ChangeAnswers, WrittenAnswers } from "./WrittenAnswers";
import "./card.css";

type CardItem = ChatItemOf<"card">;

export function useAnswer({ id, botId }: Pick<CardState, "id" | "botId">) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef(false);
  const answer = async (value: CardAnswer, then?: string) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(null);
    let receipt = await client.send({ type: "card.answer", botId, itemId: id, answer: value });
    if (receipt.ok && then) receipt = await client.send({ type: "chat.send", botId, text: then });
    pending.current = false;
    setBusy(false);
    if (!receipt.ok) setError(receipt.error);
  };
  return { busy, error, answer };
}

function useExpired(at = Number.POSITIVE_INFINITY) {
  const [, redraw] = useState(0);
  const expired = at <= Date.now();
  useEffect(() => {
    if (expired || !Number.isFinite(at)) return;
    const timer = setTimeout(() => redraw((n) => n + 1), Math.min(at - Date.now(), 2_147_483_647));
    return () => clearTimeout(timer);
  });
  return expired;
}

export function Buttons({
  no,
  yes,
  busy = false,
  off = false,
  danger = false,
  edit,
  onNo,
  onYes,
}: {
  no?: string;
  yes: string;
  edit?: (() => void) | null;
  busy?: boolean;
  off?: boolean;
  danger?: boolean;
  onNo?: () => void;
  onYes: () => void;
}) {
  const kind = `cbtn yes${danger ? " del" : ""}`;
  if (busy)
    return (
      <div className="cbtns" role="status">
        <span className={`${kind} busy`}>
          <i />
          {yes}
        </span>
      </div>
    );
  return (
    <div className="cbtns">
      {no ? (
        <button type="button" className={edit ? "cbtn quiet" : "cbtn"} onClick={onNo}>
          {no}
        </button>
      ) : null}
      {edit ? (
        <button type="button" className="cbtn" onClick={edit}>
          Edit
        </button>
      ) : null}
      <button type="button" className={kind} disabled={off} onClick={onYes}>
        {yes}
      </button>
    </div>
  );
}

function Problem({ error }: { error: string | null }) {
  return error ? (
    <p className="cwarn" role="alert">
      Your answer didn't go through. {error}
    </p>
  ) : null;
}

function Held({ card, screen }: { card: CardState; screen: "tab" | "desktop" }) {
  const { state } = useChitti();
  return (
    <>
      <p className="cd">You have the screen. {nameOf(state, card.botId)} waits until you hand it back.</p>
      <Buttons
        no="Open screen"
        yes="Hand back"
        onNo={() => watch(card.botId, screen, card.id)}
        onYes={() => giveBack(false, { botId: card.botId, screen })}
      />
    </>
  );
}

function ApprovalButtons({ asked, card, email }: { asked: CardState; card: ApprovalCard; email?: EmailEditor }) {
  const { state } = useChitti();
  const { busy, error, answer } = useAnswer(asked);
  const expired = useExpired(card.execution?.expiresAt);
  const [changing, setChanging] = useState(false);
  const [texts, setTexts] = useState<string[] | null>(null);
  const screen = approvalScreen(card);
  if (screen && screenHolder(state, asked.botId, screen)?.kind === "you") return <Held card={asked} screen={screen} />;
  const { payment, written = [] } = card;
  return (
    <>
      {texts ? (
        <ChangeAnswers answers={written} texts={texts} onChange={setTexts} />
      ) : (
        <WrittenAnswers card={card} botId={asked.botId} />
      )}
      <MoreFacts card={card} open />
      {expired ? (
        <p className="cwarn">
          This waited too long to use. Say no, then ask {nameOf(state, asked.botId)} to try again.
        </p>
      ) : null}
      {email?.problem ? (
        <p className="cwarn" role="alert">
          {email.problem}
        </p>
      ) : null}
      <Buttons
        no={email?.text ? "Cancel" : declineLabel(card)}
        yes={acceptLabel(card)}
        busy={busy}
        off={expired || texts?.some((text) => !text.trim())}
        danger={card.action === "delete" || card.confirm === "Delete"}
        edit={email?.start}
        onNo={() => (email?.text ? email.cancel() : answer({ type: "decline" }))}
        onYes={() => {
          if (payment?.pageTotal)
            return answer(
              { type: "decline" },
              `The page says ${payment.pageTotal}, not ${payment.amount}. Check the total, then ask me again with the right amount.`,
            );
          const yes = email ? email.ready() : approveWith(card, texts);
          if (yes) void answer(yes);
        }}
      />
      {written.length && !texts && !busy ? (
        <button type="button" className="cmore" onClick={() => setTexts(written.map(({ text }) => text))}>
          {written.length === 1 ? "Change the answer" : "Change the answers"}
        </button>
      ) : null}
      {card.ruleChange?.draft && !busy ? (
        <button type="button" className="cmore" onClick={() => setChanging(true)}>
          Change it first
        </button>
      ) : null}
      {changing && card.ruleChange?.draft ? (
        <RuleSheet
          start={card.ruleChange.draft}
          command={(rule) => ({
            type: "card.answer",
            botId: asked.botId,
            itemId: asked.id,
            answer: { type: "approve", rule },
          })}
          onClose={() => setChanging(false)}
        />
      ) : null}
      <Problem error={error} />
    </>
  );
}

function TurnButtons({ asked, card }: { asked: CardState; card: BlockedCard }) {
  const { state } = useChitti();
  const { busy, error, answer } = useAnswer(asked);
  const holder = screenHolder(state, asked.botId, card.screen);
  if (holder?.kind === "you") return <Held card={asked} screen={card.screen} />;
  return (
    <>
      {holder?.kind === "other" ? <p className="cd">{holderLine(state, holder)}</p> : null}
      <Buttons
        no="Skip"
        yes="Take over"
        busy={busy}
        onNo={() => answer({ type: "dismissed" })}
        onYes={() => takeOver(asked.botId, asked.id, card.screen)}
      />
      {busy ? null : (
        <button
          type="button"
          className="cmore"
          onClick={() => answer({ type: "handled", how: "approved-elsewhere", heldMs: 0 })}
        >
          I already did it
        </button>
      )}
      <Problem error={error} />
    </>
  );
}

function BoxButtons({ asked, card }: { asked: CardState; card: BlockedCard & { box: PrivateBox } }) {
  const { busy, error, answer } = useAnswer(asked);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const label = card.box.kind === "password" ? "Password" : "Code";
  const enter = async () => {
    const value = String(new FormData(form.current!).get("value") ?? "");
    if (!value) return;
    form.current!.reset();
    setSending(true);
    setProblem(null);
    setProblem(await postPrivate("/api/sign-in/enter", { card: asked.id, value }, "Couldn't type it. Try again."));
    setSending(false);
  };
  return (
    <form
      ref={form}
      onSubmit={(event) => {
        event.preventDefault();
        void enter();
      }}
    >
      <div className="cfield">
        <label htmlFor={`box-${asked.id}`}>{label}</label>
        <input
          id={`box-${asked.id}`}
          className="in"
          name="value"
          type="password"
          autoComplete={card.box.kind === "code" ? "one-time-code" : "off"}
          maxLength={4096}
          required
          disabled={sending}
        />
      </div>
      {problem ? (
        <p className="cwarn" role="alert">
          {problem}
        </p>
      ) : null}
      <Buttons
        no="Not now"
        yes="Enter"
        busy={busy || sending}
        onNo={() => answer({ type: "dismissed" })}
        onYes={() => form.current?.requestSubmit()}
      />
      <Problem error={error} />
    </form>
  );
}

const hasBox = (card: BlockedCard): card is BlockedCard & { box: PrivateBox } => Boolean(card.box);

function AccessButtons({ asked, choice }: { asked: CardState; choice?: string }) {
  const { busy, error, answer } = useAnswer(asked);
  const { card } = asked;
  const expired = useExpired("execution" in card ? card.execution?.expiresAt : undefined);
  const login = card.type === "login-permission";
  const decide = (decision: "once" | "no") =>
    answer(
      login
        ? { type: "login-permission", decision, ...(choice && decision === "once" ? { choice } : {}) }
        : { type: "access", decision },
    );
  return (
    <>
      {expired ? <p className="cwarn">This waited too long to use.</p> : null}
      <Buttons
        no="Not now"
        yes={login ? "Use it" : "Allow"}
        busy={busy}
        off={expired || choice === ""}
        onNo={() => decide("no")}
        onYes={() => decide("once")}
      />
      <Problem error={error} />
    </>
  );
}

function ConnectButtons({ asked, card: { target } }: { asked: CardState; card: ConnectCard }) {
  const { busy, error, answer } = useAnswer(asked);
  const [open, setOpen] = useState(false);
  const [unfinished, setUnfinished] = useState(false);
  const close = (tried: boolean) => {
    setOpen(false);
    setUnfinished(tried);
  };
  return (
    <>
      {unfinished ? <p className="cwarn">{target.name} didn't finish connecting.</p> : null}
      <Buttons
        no="Not now"
        yes={unfinished ? "Try again" : target.kind === "mcp" ? "Review" : "Connect"}
        busy={busy}
        onNo={() => answer({ type: "dismissed" })}
        onYes={() => setOpen(true)}
      />
      <Problem error={error} />
      {open && target.kind === "app" ? (
        <ConnectApp app={{ ...target, key: target.app }} card={asked.id} onClose={close} />
      ) : null}
      {open && target.kind === "mcp" ? <OwnServer suggested={target} card={asked.id} onClose={close} /> : null}
    </>
  );
}

function EmailAsk({ asked, card }: { asked: CardState; card: ApprovalCard }) {
  const email = useEmailEditor(asked);
  return (
    <>
      <EmailHead card={card} />
      <ApprovalBody card={card} email={email} onShot={() => watch(asked.botId, "tab", asked.id)} />
      <ApprovalButtons asked={asked} card={card} email={email} />
    </>
  );
}

function CardButtons({ card: asked }: { card: CardState }) {
  const { card } = asked;
  switch (card.type) {
    case "approval":
      return <ApprovalButtons asked={asked} card={card} />;
    case "blocked":
      return hasBox(card) ? <BoxButtons asked={asked} card={card} /> : <TurnButtons asked={asked} card={card} />;
    case "connect":
      return <ConnectButtons asked={asked} card={card} />;
    case "phone-access":
      return <AccessButtons asked={asked} />;
    case "login-permission":
      return card.choices ? null : <AccessButtons asked={asked} />;
    default:
      return null;
  }
}

function Question({ asked, card }: { asked: CardState; card: Extract<CardState["card"], { type: "question" }> }) {
  const { busy, error, answer } = useAnswer(asked);
  const [picked, setPicked] = useState<string | null>(null);
  const pick = (key: string) => {
    setPicked(key);
    void answer({ type: "option", key });
  };
  const latest = useRef(pick);
  latest.current = pick;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.target instanceof Element && event.target.closest("input,textarea,select,dialog,[contenteditable]"))
        return;
      const option = card.options.find((o) => o.key === event.key.toUpperCase());
      if (option) latest.current(option.key);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [card.options]);
  return (
    <>
      <p className="ct">{card.prompt}</p>
      {card.body ? (
        <div className="ctext">
          <Clip text={card.body}>
            <Markdown text={card.body} botId={asked.botId} />
          </Clip>
        </div>
      ) : null}
      <div className="cops">
        {card.options.map((option) => (
          <button
            key={option.key}
            type="button"
            className={picked === option.key && !error ? "cop on" : "cop"}
            disabled={busy}
            onClick={() => pick(option.key)}
          >
            <i>{option.key}</i>
            <span>{option.label}</span>
          </button>
        ))}
      </div>
      <Problem error={error} />
    </>
  );
}

function LoginPicker({ asked, saved }: { asked: CardState; saved: boolean }) {
  const { data, failed, retry } = useRestView<LoginChoices>(
    "signIns",
    `/api/sign-in/choices?card=${encodeURIComponent(asked.id)}`,
  );
  const [choice, setChoice] = useState("");
  const things = saved ? "cards" : "logins";
  return (
    <>
      {failed ? (
        <button type="button" className="cmore" onClick={retry}>
          Couldn't load your {things}. Try again
        </button>
      ) : data?.length ? (
        <div className="cops" role="radiogroup" aria-label={`Your ${things}`}>
          {data.map(({ ref, title, account }) => (
            <label key={ref} className={choice === ref ? "cop on" : "cop"}>
              <input type="radio" name={asked.id} checked={choice === ref} onChange={() => setChoice(ref)} />
              <i>{choice === ref ? <Check className="i s" /> : null}</i>
              <span>
                {title}
                {account && account !== title ? <small>{saved ? `Ends in ${account}` : account}</small> : null}
              </span>
            </label>
          ))}
        </div>
      ) : (
        <p className="cd">{data ? `You have no ${things} saved for this.` : `Loading your ${things}`}</p>
      )}
      <AccessButtons asked={asked} choice={data?.some((login) => login.ref === choice) ? choice : ""} />
    </>
  );
}

function IconHead({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="chead">
      <span className="cico">{icon}</span>
      <div>
        <p className="ct">{title}</p>
        {children}
      </div>
    </div>
  );
}

function CardBody({ asked }: { asked: CardState }) {
  const { state } = useChitti();
  const { card, botId, id } = asked;
  const name = nameOf(state, botId);
  switch (card.type) {
    case "question":
      return <Question asked={asked} card={card} />;
    case "approval":
      return (
        <>
          <ApprovalHead card={card} />
          <ApprovalBody card={card} onShot={() => watch(botId, "tab", id)} />
          {card.action === "pay" ? <PaymentWarning card={card} /> : null}
        </>
      );
    case "blocked":
      if (card.box)
        return (
          <IconHead icon={(card.target ?? "").slice(0, 1).toUpperCase()} title={askTitle(card)}>
            {card.goal ? <p className="cd">{card.goal}</p> : null}
            <p className="cd">It goes straight to the page. {name} never sees it.</p>
          </IconHead>
        );
      return (
        <>
          <LivePicture botId={botId} screen={card.screen} itemId={id} name={name} />
          <p className="ct">{card.reason}</p>
          {screenHolder(state, botId, card.screen)?.kind === "you" ? null : (
            <p className="cd">{card.goal ?? `${name} keeps going after that.`}</p>
          )}
          {card.link ? (
            <a className="cmore" href={card.link.url} target="_blank" rel="noreferrer">
              {card.link.label}
            </a>
          ) : null}
        </>
      );
    case "connect": {
      const { target, why } = card;
      return (
        <IconHead
          icon={<Brand name={target.kind === "app" ? target.app : mcpApp(target.name)} />}
          title={askTitle(card)}
        >
          <p className="cd">{why}</p>
          {target.kind === "app" ? (
            target.about ? (
              <p className="cd">{target.about}</p>
            ) : null
          ) : (
            <p className="cd mono">{mcpAddress(target.link)}</p>
          )}
          {target.kind === "mcp" ? (
            <p className="cd">
              {target.link.type === "command" ? "A custom MCP. It runs on your Mac." : "A custom MCP."}
            </p>
          ) : null}
        </IconHead>
      );
    }
    case "phone-access":
      return (
        <IconHead icon={<Smartphone className="i" />} title={askTitle(card)}>
          <p className="cd">
            {name} wants to {card.action}. A yes lasts 10 minutes.
          </p>
          {card.reason ? <p className="cd">{card.reason}</p> : null}
          {card.reviewBeforeSend ? <p className="cd">You see the text before it goes out.</p> : null}
        </IconHead>
      );
    case "login-permission":
      return (
        <IconHead
          icon={card.saved ? <CreditCard className="i" /> : card.site.slice(0, 1).toUpperCase()}
          title={askTitle(card)}
        >
          {card.reason ? <p className="cd">{card.reason}</p> : null}
          {card.host !== card.site && !card.choices ? <p className="cd">It signs in on {card.host}.</p> : null}
          {card.owner ? <p className="cd">Saved by {nameOf(state, card.owner)}.</p> : null}
          {card.frames ? <p className="cd">The card form on this page is from {card.frames.join(" and ")}.</p> : null}
          <p className="cd">
            {card.saved
              ? `It only fills in the card. ${name} never sees the number, and asks again before it pays.`
              : `${name} never sees the password.`}
          </p>
        </IconHead>
      );
    default:
      return null;
  }
}

function WhoAsked({ asked }: { asked: CardState }) {
  const { state } = useChitti();
  const { card, fromThread, botId } = asked;
  const line = fromThread
    ? threadAskLabel(fromThread.title, nameOf(state, botId))
    : "origin" in card
      ? approvalOrigin(card.origin, state)
      : null;
  return line ? <p className="cwho">{line}</p> : null;
}

const shownAsks = new Set<string>();

function useShown(ids: string) {
  useEffect(() => {
    for (const id of ids.split(" ")) shownAsks.add(id);
  }, [ids]);
}

function useApprovalTimings({ card, botId, id }: CardState) {
  const approval = card.type === "approval";
  useEffect(() => {
    if (!approval) return;
    const openedWith = client;
    return () => {
      const item = openedWith.getSnapshot().state.bots[botId]?.items.find((entry) => entry.id === id);
      if (item?.kind === "card" && item.answer) afterPaint(() => openedWith.approvalClosed(id));
    };
  }, [approval, botId, id]);
  return useVisibleTiming(approval, () => client.approvalShown(id));
}

export function OpenCard({ card: asked }: { card: CardState }) {
  const { card, id } = asked;
  useShown(id);
  const ref = useApprovalTimings(asked);
  if (card.type === "dynamic") return <DynamicForm asked={asked} card={card} />;
  return (
    <section className="acard" id={`request-${id}`} aria-label={askTitle(card)} ref={ref}>
      <WhoAsked asked={asked} />
      {card.type === "approval" && card.about?.kind === "email" ? (
        <EmailAsk asked={asked} card={card} />
      ) : (
        <>
          <CardBody asked={asked} />
          {card.type === "login-permission" && card.choices ? (
            <LoginPicker asked={asked} saved={Boolean(card.saved)} />
          ) : (
            <CardButtons card={asked} />
          )}
        </>
      )}
    </section>
  );
}

function ListItem({
  asked,
  card,
  on,
  onToggle,
  onChange,
}: {
  asked: CardState;
  card: ApprovalCard;
  on: boolean;
  onToggle: () => void;
  onChange: () => void;
}) {
  const { botId, id } = asked;
  const email = useEmailEditor(asked);
  return (
    <div id={`request-${id}`} className={on ? "cit" : "cit off"}>
      <button type="button" aria-pressed={on} onClick={onToggle}>
        <b>{card.title}</b>
        <i>
          <Check className="i s" />
        </i>
      </button>
      <WhoAsked asked={asked} />
      <ApprovalBody
        card={card}
        email={{
          ...email,
          change: (text) => {
            email.change(text);
            onChange();
          },
        }}
        onShot={() => watch(botId, "tab", id)}
      />
      <WrittenAnswers card={card} botId={botId} />
      <MoreFacts card={card} open />
      {email.start || email.text ? (
        <button
          type="button"
          className="cshowall"
          onClick={() => {
            onChange();
            (email.start ?? email.cancel)();
          }}
        >
          {email.start ? "Edit" : "Undo my changes"}
        </button>
      ) : null}
    </div>
  );
}

export function ListCard({ ask }: { ask: OpenAsk & { key: string } }) {
  const { state } = useChitti();
  const { cards, key } = ask;
  const [on, setOn] = useState(() => {
    const ids = cards.map((card) => card.id);
    return ids.some((id) => shownAsks.has(id)) ? ids.filter((id) => shownAsks.has(id)) : ids;
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wrong, setWrong] = useState<string | null>(null);
  useShown(cards.map((card) => card.id).join(" "));
  const chosen = cards.filter((card) => on.includes(card.id));
  const soonest = Math.min(
    ...chosen.map(({ card }) => (card.type === "approval" && card.execution?.expiresAt) || Number.POSITIVE_INFINITY),
  );
  const expired = useExpired(soonest);
  const [first] = cards;
  if (!first) return null;
  const { botId } = first;
  const send = async (list: readonly CardState[], answer: "approve" | "decline") => {
    const itemIds = list.map((card) => card.id);
    const yes = list.map(({ card, id }) => ({ id, card, ...sendEmail(card, client.emails.read(id)) }));
    const wrong = answer === "approve" ? yes.find(({ problem }) => problem) : undefined;
    setWrong(wrong ? `${cardAsked(wrong.card)} ${wrong.problem}` : null);
    if (wrong) return;
    setBusy(true);
    setError(null);
    const emails = Object.fromEntries(yes.flatMap(({ id, answer: { email } }) => (email ? [[id, email]] : [])));
    const receipt = await client.send(
      itemIds.length > 1
        ? {
            type: "card.answerGroup",
            botId,
            key,
            itemIds,
            answer,
            ...(answer === "approve" && Object.keys(emails).length ? { emails } : {}),
          }
        : {
            type: "card.answer",
            botId,
            itemId: itemIds[0]!,
            answer: answer === "approve" ? yes[0]!.answer : { type: "decline" },
          },
    );
    setBusy(false);
    if (!receipt.ok) setError(receipt.error);
  };
  const verbs = new Set(cards.map(({ card }) => (card.type === "approval" ? card.confirm : "")));
  const verb = verbs.size === 1 ? [...verbs][0] : "Approve";
  return (
    <section className="acard" aria-label={groupTitle(cards, nameOf(state, botId))}>
      <p className="ct">{groupTitle(cards, nameOf(state, botId))}</p>
      <div className="cits">
        {cards.map((asked) => {
          const { id, card } = asked;
          if (card.type !== "approval") return null;
          const checked = on.includes(id);
          return (
            <ListItem
              key={id}
              asked={asked}
              card={card}
              on={checked}
              onToggle={() => setOn(checked ? on.filter((other) => other !== id) : [...on, id])}
              onChange={() => setWrong(null)}
            />
          );
        })}
      </div>
      {wrong ? (
        <p className="cwarn" role="alert">
          {wrong}
        </p>
      ) : null}
      <Buttons
        no={first.card.type === "approval" ? declineLabel(first.card) : "Not now"}
        yes={`${verb} ${chosen.length}`}
        busy={busy}
        off={!chosen.length || expired}
        danger={cards.some(({ card }) => card.type === "approval" && card.action === "delete")}
        onNo={() => send(cards, "decline")}
        onYes={() => send(chosen, "approve")}
      />
      <Problem error={error} />
    </section>
  );
}

function ApprovalHead({ card }: { card: ApprovalCard }) {
  const pay = card.action === "pay" ? paymentView(card) : null;
  return (
    <>
      {pay?.amount ? <p className="camt">{pay.amount}</p> : null}
      <p className="ct">{pay?.title ?? card.title}</p>
    </>
  );
}

function PaymentWarning({ card }: { card: ApprovalCard }) {
  const { warning } = paymentView(card);
  return warning ? <p className="cwarn">{warning}</p> : null;
}

export function ApprovalBody({
  card,
  email,
  onShot,
}: {
  card: ApprovalCard;
  email?: EmailEditor;
  onShot?: () => void;
}) {
  const { about } = card;
  return (
    <>
      {card.goal ? <p className="cd">{card.goal}</p> : null}
      {card.shot && card.wholeShot ? (
        <section className="cwhole" aria-label="What becomes public">
          <img src={card.shot} alt="The page as anyone with the link will see it" />
        </section>
      ) : card.shot ? (
        <button type="button" className="cshot in" onClick={onShot} disabled={!onShot}>
          <img src={card.shot} alt="The page when it asked" />
        </button>
      ) : null}
      <EmailRows card={card} editor={email} />
      {about?.kind === "pr" ? (
        <p className="cd">
          <a href={about.pr.url} target="_blank" rel="noreferrer">
            {about.pr.repo}, pull request {about.pr.number}
          </a>
          <br />
          {about.pr.title}
          <br />
          {about.pr.head} into {about.pr.base}. {about.pr.files} {about.pr.files === 1 ? "file" : "files"}, +
          {about.pr.additions} −{about.pr.deletions}. {checksSummary(about.pr.checks).text}.
        </p>
      ) : null}
      <ShownFacts card={card} open={Boolean(onShot)} />
      <EmailBody card={card} editor={email} />
      {card.file ? (
        <p className="cfile">
          {card.file.name}
          <small>{formatBytes(card.file.size)}</small>
        </p>
      ) : null}
      {card.preview ? (
        <div className="ctext">
          <Clip text={card.preview} about={foldAbout(card)}>
            {card.action === "send" ? card.preview : <Markdown text={card.preview} />}
          </Clip>
        </div>
      ) : null}
    </>
  );
}

function Always({ item }: { item: CardItem }) {
  const { state } = useChitti();
  const { off, problem, save } = useSave();
  const [changing, setChanging] = useState(false);
  const offer = alwaysOffer(state, state.cards[item.id]);
  if (!offer) return null;
  const command = { type: "card.always", botId: item.botId, itemId: item.id } as const;
  return (
    <>
      <p className="rc">
        <button
          type="button"
          title={offer.label}
          aria-description={offer.label}
          disabled={off}
          onClick={() => (offer.kind === "rule" ? setChanging(true) : save(command))}
        >
          Always allow this
        </button>
      </p>
      {problem ? <p className="rc">{problem}</p> : null}
      {changing && offer.kind === "rule" ? (
        <RuleSheet
          title="Always allow"
          start={offer.rule}
          command={(rule) => ({ ...command, rule })}
          onClose={() => setChanging(false)}
        />
      ) : null}
    </>
  );
}

function Late({ item }: { item: CardItem }) {
  return (
    <p className="rc">
      No answer in time.
      <button
        type="button"
        onClick={() =>
          client.send({ type: "chat.send", botId: item.botId, text: `Ask me again: ${cardAsked(item.card)}` })
        }
      >
        Ask me again
      </button>
    </p>
  );
}

function Folded({ text }: { text: string }) {
  const body = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  useLayoutEffect(() => {
    const el = body.current;
    if (!el || open) return;
    const measure = () => setLong(el.scrollHeight > el.clientHeight + 2);
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [open]);
  return (
    <>
      <span ref={body} className={open ? "fold open" : "fold"}>
        {text}
      </span>
      {long ? (
        <button
          type="button"
          className="unfold-all"
          aria-label={open ? "Show less" : "Show all of it"}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        />
      ) : null}
    </>
  );
}

type RowOf<T extends ChatRow["type"]> = Extract<ChatRow, { type: T }>;
const bubbleRow = ({ first, last }: { first: boolean; last: boolean }) =>
  `mrow${first ? " first" : ""}${last ? " last" : ""}`;

export function AskedBubble({ row }: { row: RowOf<"asked"> }) {
  return (
    <div className={bubbleRow(row)} id={`request-${row.id}`}>
      <div className="mline">
        <div className="msg">
          <Folded text={row.text} />
        </div>
      </div>
      {row.late ? <Late item={row.item} /> : null}
    </div>
  );
}

export function ReplyBubble({ row }: { row: RowOf<"reply"> }) {
  return (
    <div className={`${bubbleRow(row)} me`} id={row.id}>
      <div className="mline">
        <div className="msg me">
          <Folded text={row.text} />
        </div>
      </div>
      {row.newest && row.items.length === 1 ? <Always item={row.items[0]!} /> : null}
    </div>
  );
}

export function ThingCard({ row }: { row: RowOf<"thing"> }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="acard thing" id={`request-${row.id}`}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        {row.items.map(({ id, card }) =>
          card.type === "approval" ? (
            <span key={id}>
              <b>{thingTitle(card)}</b>
              <small className="ell">{thingLine(card)}</small>
            </span>
          ) : null,
        )}
        <ChevronDown className="i s" aria-hidden />
      </button>
      {open
        ? row.items.map(({ id, card, botId, answer }) =>
            card.type === "approval" ? (
              <div key={id}>
                <ApprovalBody card={card} />
                <WrittenAnswers card={card} botId={botId} written={hisWording(answer)} />
                <MoreFacts card={card} />
              </div>
            ) : null,
          )
        : null}
      {row.late ? <Late item={row.items[0]!} /> : null}
    </section>
  );
}

async function copySecret(id: string): Promise<string | null> {
  const claim = async () => {
    const response = await fetch(`/api/routines/webhook-secret/${encodeURIComponent(id)}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-chitti": "1" },
      body: "{}",
    });
    if (!response.ok) throw new Error("The secret is unavailable.");
    return WebhookSecret.parse(await response.json()).secret;
  };
  const secret = claim();
  try {
    if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
      const blob = secret.then((value) => new Blob([value], { type: "text/plain" }));
      await navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]);
    } else await navigator.clipboard.writeText(await secret);
    await secret;
    return null;
  } catch {
    return await secret;
  }
}

export function WebhookCard({ id, url, claimed }: { id: string; url: string; claimed: boolean }) {
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [manual, setManual] = useState("");
  const copy = async () => {
    setBusy(true);
    try {
      const shown = await copySecret(id);
      setManual(shown ?? "");
      setStatus(shown ? "Copy it from here. It won't show again." : "Secret copied.");
    } catch {
      setStatus("The secret is unavailable.");
    }
    setBusy(false);
  };
  return (
    <section className="acard" aria-label="Webhook">
      <p className="ct">Webhook</p>
      <p className="cd">{url}</p>
      {manual ? (
        <input
          className="in"
          aria-label="Webhook secret"
          readOnly
          value={manual}
          onFocus={(event) => event.currentTarget.select()}
        />
      ) : null}
      {status ? (
        <p className="cd" role="status">
          {status}
        </p>
      ) : null}
      {manual ? (
        <Buttons yes="Hide secret" onYes={() => setManual("")} />
      ) : claimed ? null : (
        <Buttons yes="Copy signing secret" busy={busy} onYes={copy} />
      )}
    </section>
  );
}

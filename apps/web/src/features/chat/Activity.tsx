import { workingFace } from "@chitti/core/avatar.logic";
import { botName } from "@chitti/core/bots.logic";
import { timeLabel } from "@chitti/core/chat.logic";
import type { BotState, CardState, WorkState } from "@chitti/core/protocol";
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  CircleDashed,
  CircleStop,
  GitFork,
  Inbox,
  MessageCircleQuestion,
  ShieldCheck,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { client, useChitti, useNow } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { activityFor, decisionLabel, helperName, requestTitle, requestType } from "./activity.logic";
import "./activity.css";

type Assignment = WorkState & { status?: "completed" | "interrupted" | "failed"; report?: string };
const statusOf = (work: Assignment) =>
  work.status === "completed"
    ? "Finished"
    : work.status === "failed"
      ? "Failed"
      : work.status === "interrupted"
        ? "Stopped"
        : work.stopping
          ? "Stopping"
          : "Running";

function Helper({ botId, work, now }: { botId: string; work: Assignment; now: number }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const name = helperName(work.worker);
  const label = work.label || "Assignment";
  const Icon =
    work.status === "completed"
      ? Check
      : work.status === "failed"
        ? CircleAlert
        : work.status === "interrupted"
          ? CircleStop
          : CircleDashed;
  const stop = async () => {
    if (busy || work.status || work.stopping) return;
    setBusy(true);
    const response = await client.send({ type: "work.stop", botId, workId: work.id, revision: work.revision ?? 0 });
    if (!response.ok) setError(response.error);
    setConfirm(false);
    setBusy(false);
  };
  return (
    <details className="helper-row" data-state={work.status ?? "running"}>
      <summary>
        <span className="activity-icon">
          <Icon size={17} />
        </span>
        <span className="activity-main">
          <strong>{label}</strong>
          <small>
            {name} · {statusOf(work)}
            {work.revision ? ` · Revision ${work.revision}` : ""}
          </small>
        </span>
        <ChevronDown size={16} className="activity-arrow" />
      </summary>
      <div className="helper-detail">
        <p className="helper-detail-kind">Assignment · {timeLabel(work.startedAt, now)}</p>
        <p>{work.task}</p>
        {work.report ? (
          <>
            <p className="helper-detail-kind">Helper report</p>
            <p>{work.report}</p>
          </>
        ) : null}
        {!work.status && !work.stopping ? (
          <div className="helper-controls">
            {confirm ? (
              <>
                <p>Stop only {name} on this assignment? Actions already taken will stay in effect.</p>
                <button className="btn press" type="button" disabled={busy} onClick={() => setConfirm(false)}>
                  Keep running
                </button>
                <button className="btn press stop-one" type="button" disabled={busy} onClick={stop}>
                  {busy ? "Stopping…" : "Stop this assignment"}
                </button>
              </>
            ) : (
              <button type="button" className="btn press" onClick={() => setConfirm(true)}>
                <CircleStop size={15} />
                Stop {name}
              </button>
            )}
          </div>
        ) : null}
        {error ? (
          <p className="err" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </details>
  );
}

function Request({ card, review, now }: { card: CardState; review?: (id: string) => void; now: number }) {
  const { waiter } = card;
  const { state } = useChitti();
  const worker = waiter.kind === "message" && waiter.worker ? helperName(waiter.worker) : "";
  const Icon =
    card.type === "approval" || card.type.includes("login") || card.type === "phone-access"
      ? ShieldCheck
      : MessageCircleQuestion;
  const time = card.closedAt ?? card.postedAt;
  const bits = (
    <>
      <span className="activity-icon">
        <Icon size={17} />
      </span>
      <span className="activity-main">
        <strong>{requestTitle(card)}</strong>
        <small>
          {worker ? `${worker} · ` : ""}
          {review ? requestType(card.card) : decisionLabel(card, state)}
          {time ? ` · ${timeLabel(time, now)}` : ""}
        </small>
      </span>
    </>
  );
  return review ? (
    <button className="request-row" type="button" onClick={() => review(card.id)}>
      {bits}
      <ArrowUpRight size={16} />
    </button>
  ) : (
    <div className="request-row">{bits}</div>
  );
}

export function WorkActivity({ bot }: { bot: BotState }) {
  const { state } = useChitti();
  const botId = bot.bot.id;
  const events = useMemo(() => activityFor(state.cards, botId), [state.cards, botId]);
  const running = bot.works ?? [];
  const recent = bot.recentWork ?? [];
  const dialog = useRef<HTMLDialogElement>(null);
  const [opened, setOpened] = useState(false);
  const [error, setError] = useState("");
  const now = useNow();
  const { open, history } = events;
  const waiting = open.length;
  const active = running.length;
  const handoff = (bot.reports?.length ?? 0) + (bot.queue?.filter((m) => m.workerReport && !m.resume).length ?? 0);
  useEffect(() => {
    if (!opened) return;
    const panel = dialog.current!;
    panel.showModal();
    return () => panel.close();
  }, [opened]);
  if (!opened && !waiting && !active && !recent.length && !history.length && !handoff) return null;
  const review = (id: string) => {
    const target = document.getElementById(`request-${id}`);
    const content = target?.dataset.groupPending
      ? target.closest<HTMLElement>(".msg.card.group")
      : target?.classList.contains("request-wrap")
        ? target.querySelector<HTMLElement>(".msg.card,form,.msg")
        : target;
    if (!content) {
      setError("That request changed. Check the latest card in chat.");
      return;
    }
    dialog.current?.close();
    requestAnimationFrame(() => {
      if (!content.isConnected) return;
      content.tabIndex = -1;
      content.focus({ preventScroll: true });
      content.scrollIntoView({ block: "center", behavior: "instant" });
    });
  };
  const counts = [
    waiting ? `${waiting} to review` : "",
    active ? `${active} ${active === 1 ? "helper" : "helpers"} working` : "",
    handoff && !active ? "Report pending" : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const Icon = waiting ? Inbox : GitFork;
  const name = botName(bot.bot);
  return (
    <>
      <button
        type="button"
        className={`work-toggle${waiting ? " waiting" : ""}${counts ? "" : " idle"}`}
        aria-haspopup="dialog"
        aria-label={`Activity for ${name}${counts ? `, ${counts}` : ""}`}
        onClick={() => {
          setError("");
          setOpened(true);
        }}
      >
        <Icon size={15} />
        <span>{counts || "Recent activity"}</span>
        <ChevronRight size={14} />
      </button>
      {opened ? (
        <dialog
          ref={dialog}
          className="activity-sheet"
          aria-label={`Activity for ${name}`}
          onClose={() => setOpened(false)}
          onPointerDown={(e) => {
            if (e.target === e.currentTarget) {
              const box = e.currentTarget.getBoundingClientRect();
              if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom)
                e.currentTarget.close();
            }
          }}
        >
          <header>
            <Avatar
              bot={bot.bot}
              face={waiting ? "need" : active ? workingFace(bot) : "resting"}
              size={38}
              dot={false}
            />
            <div>
              <h2>Activity</h2>
              <p>{name}</p>
            </div>
            <button
              type="button"
              className="activity-close"
              aria-label="Close activity"
              onClick={() => dialog.current?.close()}
            >
              <X size={20} />
            </button>
          </header>
          <div className="activity-body">
            {error ? <p role="alert">{error}</p> : null}
            {waiting ? (
              <section>
                <h3>
                  Needs your answer <span>{waiting}</span>
                </h3>
                {open.map((c) => (
                  <Request key={c.id} card={c} review={review} now={now} />
                ))}
              </section>
            ) : null}
            {active || handoff ? (
              <section>
                <h3>In progress</h3>
                {running.map((w) => (
                  <Helper key={`${w.id}:${w.revision ?? 0}`} work={w} botId={botId} now={now} />
                ))}
                {handoff ? (
                  <p className="handoff-state" role="status">
                    {handoff === 1 ? "One helper report is" : `${handoff} helper reports are`} waiting for {name} to
                    finish reviewing.
                  </p>
                ) : null}
              </section>
            ) : null}
            {recent.length ? (
              <section>
                <h3>Recent assignments</h3>
                {[...recent].reverse().map((w) => (
                  <Helper key={w.id} work={w} botId={botId} now={now} />
                ))}
              </section>
            ) : null}
            {history.length ? (
              <section>
                <h3>Past decisions</h3>
                {history.map((c) => (
                  <Request key={c.id} card={c} now={now} />
                ))}
                <p className="handoff-state">An approval records your decision. Check the chat for the result.</p>
              </section>
            ) : null}
            {!active && !waiting && !recent.length && !history.length && !handoff ? (
              <p>No outstanding requests.</p>
            ) : null}
          </div>
        </dialog>
      ) : null}
    </>
  );
}

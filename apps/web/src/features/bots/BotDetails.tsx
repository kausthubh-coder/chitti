import { avatarFace } from "@chitti/core/avatar.logic";
import { botMemory } from "@chitti/core/botAccess.logic";
import { botName, primaryBot, primaryTarget } from "@chitti/core/bots.logic";
import { BrowserHistory } from "@chitti/core/protocol";
import { summarize } from "@chitti/core/state.logic";
import { Brain, ChevronRight, Pencil, Pin, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { navigate } from "../../lib/router";
import { client, useChitti } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { Bubble } from "../../ui/bubbles";
import { Routines } from "../routines/Routines";
import { SidebarActions } from "../sidebar/SidebarActions";
import { BotAccess } from "./BotAccess";
import { BotVoice } from "./BotVoice";
import { CallHistory } from "./CallHistory";
import { Models } from "./Models";
import { BotScreenAccess } from "./ScreenAccess";
import { Skills } from "./Skills";
import "./newBot.css";

function Rename({ botId, current, onDone }: { botId: string; current: string; onDone: () => void }) {
  const [name, setName] = useState(current);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    if (name.trim() === current) return onDone();
    const receipt = await client.send({ type: "bot.update", botId, patch: { name: name.trim() } });
    if (receipt.ok) onDone();
    else setError(receipt.error);
  };
  return (
    <span className="grow rename">
      <input
        className="in"
        value={name}
        maxLength={40}
        aria-label="Name"
        placeholder={botId}
        ref={(el) => el?.focus()}
        onChange={(e) => {
          setName(e.target.value);
          setError(null);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") save();
          if (e.key === "Escape") onDone();
        }}
        onBlur={save}
      />
      {error ? (
        <span className="err" role="alert">
          {error}
        </span>
      ) : (
        <span>Clear it to go back to {botId}</span>
      )}
    </span>
  );
}

function About({ botId, current }: { botId: string; current: string }) {
  const [editing, setEditing] = useState(false);
  const [about, setAbout] = useState(current);
  const cancelled = useRef(false);
  const save = () => {
    setEditing(false);
    if (cancelled.current) cancelled.current = false;
    else if (about.trim() !== current) client.send({ type: "bot.update", botId, patch: { about: about.trim() } });
  };
  if (!editing)
    return (
      <button
        type="button"
        className={`about${current ? "" : " empty"}`}
        aria-label={current ? `What it's for: ${current}. Edit` : "Add what it's for"}
        onClick={() => {
          setAbout(current);
          setEditing(true);
        }}
      >
        {current || "Add what it's for"}
      </button>
    );
  return (
    <textarea
      className="in ta about"
      value={about}
      maxLength={400}
      rows={2}
      aria-label="What it's for"
      placeholder="What this bot is for"
      ref={(el) => el?.focus()}
      onChange={(e) => setAbout(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          e.currentTarget.blur();
        }
        if (e.key === "Escape") {
          cancelled.current = true;
          e.currentTarget.blur();
        }
      }}
    />
  );
}

function MemorySources({ memory }: { memory: ReturnType<typeof botMemory> }) {
  const { status } = useChitti();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const online = status === "online";
  const save = async (choice: (typeof memory.choices)[number]) => {
    if (!online || busy) return;
    setBusy(true);
    const receipt = await client.send(choice.command);
    setBusy(false);
    setError(receipt.ok ? null : receipt.error);
    setSelected(null);
  };
  const toggle = () => {
    setOpen(!open);
    setSelected(null);
    setError(null);
  };
  return (
    <div>
      <p>{memory.readers}</p>
      {memory.choices.length ? (
        <button type="button" className="access-toggle" aria-expanded={open} onClick={toggle}>
          <span className="grow">
            <b>Memory sources</b>
            {memory.sources}
          </span>
          <ChevronRight className="i s" aria-hidden />
        </button>
      ) : (
        <p>{memory.sources}</p>
      )}
      {open
        ? memory.choices.map((choice) => {
            const active = choice.key === selected;
            return (
              <div key={choice.id} className="access-item">
                <button
                  type="button"
                  className="access-toggle"
                  aria-expanded={active}
                  disabled={busy}
                  onClick={() => {
                    setError(null);
                    setSelected(active ? null : choice.key);
                  }}
                >
                  <b className="grow">{choice.name}</b>
                  {choice.on ? "Reading" : "Off"}
                  <ChevronRight className="i s" aria-hidden />
                </button>
                {active ? (
                  <div className="access-detail">
                    <p>{choice.impact}</p>
                    {online ? (
                      <Bubble
                        type="button"
                        className={`btn ${choice.on ? "remove" : "pri"}`}
                        disabled={busy}
                        onClick={() => save(choice)}
                      >
                        {choice.action}
                      </Bubble>
                    ) : (
                      <p role="alert">Reconnect to change access.</p>
                    )}
                    <button type="button" className="btn ghost" disabled={busy} onClick={() => setSelected(null)}>
                      Cancel
                    </button>
                  </div>
                ) : null}
              </div>
            );
          })
        : null}
      {error ? (
        <p role="alert" className="err">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function ChromeHistory({ botId }: { botId: string }) {
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState<BrowserHistory | "private" | "failed" | null>(null);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setHistory(null);
    fetch(`/api/browsers/${botId}/diagnostics`, { signal: controller.signal })
      .then(async (response) => {
        if (response.status === 403) {
          if (!controller.signal.aborted) setHistory("private");
          return;
        }
        if (!response.ok) throw new Error("Chrome history unavailable");
        const data = BrowserHistory.parse(await response.json());
        if (!controller.signal.aborted) setHistory(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setHistory("failed");
      });
    return () => controller.abort();
  }, [botId, open]);
  return (
    <div>
      <button type="button" className="btn ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
        Chrome recovery history{" "}
        <ChevronRight className="i s" style={{ transform: open ? "rotate(90deg)" : undefined }} />
      </button>
      {open && (
        <div className="chrome-history">
          {!history ? (
            "Checking Chrome history…"
          ) : history === "private" ? (
            "Open Chitti over Tailscale or on the Mac to see Chrome recovery history."
          ) : history === "failed" ? (
            "Couldn’t load Chrome history. Reopen to retry."
          ) : history.length === 0 ? (
            "No Chrome recovery attempts recorded."
          ) : (
            <>
              <p>{history[0]?.guidance}</p>
              {history.map((step, i) => (
                <div key={`${step.at}-${i}`}>
                  <b>
                    {step.phase} · {step.outcome.replaceAll("-", " ")}
                  </b>
                  <small>
                    {new Date(step.at).toLocaleString()} · {step.durationMs} ms
                  </small>
                </div>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function PrimaryChoice({ botId }: { botId: string }) {
  const { state, status } = useChitti();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const bot = state.bots[botId];
  const primary = primaryBot(state);
  const [replace, setReplace] = useState<ReturnType<typeof primaryTarget> | undefined>();
  if (!bot) return null;
  if (primary?.bot.id === botId)
    return (
      <div className="primary-option">
        <b>Primary bot</b>
        <p className="meta">Open this chat from Today to coordinate work. Each bot keeps its own access.</p>
      </div>
    );
  const choose = async () => {
    if (busy) return;
    if (primary && replace === undefined) {
      setReplace(primaryTarget(state));
      setError("");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const receipt = await client.send({
        type: "bot.primary",
        botId,
        createdSeq: bot.createdSeq ?? 0,
        previous: replace ?? null,
      });
      if (!receipt.ok) setError(receipt.error);
      setReplace(undefined);
    } finally {
      setBusy(false);
    }
  };
  const confirming = !!replace;
  const previous = confirming ? state.bots[replace.id] : undefined;
  return (
    <div className="primary-option">
      {confirming ? (
        <p>
          Replace {previous ? botName(previous.bot) : "the current primary bot"} with {botName(bot.bot)}? Both keep
          their chats, memory and access.
        </p>
      ) : null}
      <div className="row">
        <button type="button" className="btn ghost" disabled={busy || status !== "online"} onClick={choose}>
          {confirming ? "Replace primary bot" : "Make primary"}
        </button>
        {confirming ? (
          <button type="button" className="btn ghost" disabled={busy} onClick={() => setReplace(undefined)}>
            Cancel
          </button>
        ) : null}
      </div>
      {error ? (
        <p className="err" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function BotDetails({ botId, onClose }: { botId: string; onClose: () => void }) {
  const { state } = useChitti();
  const s = state.bots[botId];
  const [instructions, setInstructions] = useState(s?.bot.instructions ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [showMemory, setShowMemory] = useState(false);
  const [fact, setFact] = useState("");
  const [memoryError, setMemoryError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  if (!s) return null;
  const name = botName(s.bot);
  const summary = summarize(s);
  const memory = botMemory(state, s.bot);
  const savedInstructions = s.bot.instructions ?? "";
  const remove = async () => {
    const receipt = await client.send({ type: "bot.delete", botId });
    if (receipt.ok) {
      onClose();
      navigate({ name: "home" });
    }
  };
  return (
    <aside className="pane bot-profile" aria-label={`${name} details`}>
      <div className="phead bp-hero">
        <button type="button" className="btn ico bp-close" onClick={onClose} aria-label="Close">
          <X className="i" />
        </button>
        <Avatar bot={s.bot} face={avatarFace(s, summary)} size={72} />
        {renaming ? (
          <Rename botId={botId} current={s.bot.name ?? ""} onDone={() => setRenaming(false)} />
        ) : (
          <span className="grow">
            <b>
              {name}
              <button type="button" className="btn ico" aria-label={`Rename ${name}`} onClick={() => setRenaming(true)}>
                <Pencil className="i s" />
              </button>
            </b>
            {summary.line ? <span className="bp-status">{summary.line}</span> : null}
          </span>
        )}
      </div>
      <section className="bp-group" aria-label="What it's for">
        <h4>What it's for</h4>
        <About key={s.bot.about} botId={botId} current={s.bot.about} />
      </section>
      <SidebarActions bot={s.bot} />
      <PrimaryChoice key={`${botId}-${s.createdSeq}`} botId={botId} />
      <BotAccess bot={s.bot} />
      <BotScreenAccess bot={s.bot} />
      <div className="bp-group">
        <h4>Instructions</h4>
        <textarea
          className="in ta instructions"
          rows={3}
          maxLength={12000}
          aria-label="Instructions"
          value={instructions}
          onChange={(e) => {
            setInstructions(e.target.value);
            setSaved(false);
          }}
          placeholder="How this bot should work, what to check, and when to ask you."
        />
        {instructions !== savedInstructions ? (
          <div className="acts">
            <Bubble
              type="button"
              className="btn pri"
              onClick={async () => {
                const receipt = await client.send({ type: "bot.update", botId, patch: { instructions } });
                setError(receipt.ok ? null : receipt.error);
                setSaved(receipt.ok);
              }}
            >
              Save instructions
            </Bubble>
            <button
              type="button"
              className="btn ghost"
              onClick={() => {
                setInstructions(savedInstructions);
                setError(null);
              }}
            >
              Cancel
            </button>
          </div>
        ) : saved ? (
          <p className="meta" role="status">
            Saved. It uses them from its next message.
          </p>
        ) : null}
        {error ? (
          <p className="err" role="alert">
            {error}
          </p>
        ) : null}
      </div>
      <BotVoice key={`voice-${botId}-${s.createdSeq}`} bot={s.bot} />
      <CallHistory key={`calls-${botId}-${s.createdSeq}`} botId={botId} createdSeq={s.createdSeq} />
      <div className="bp-card">
        <div className="bot-memory">
          <button
            type="button"
            className="access-toggle"
            aria-expanded={showMemory}
            onClick={() => setShowMemory(!showMemory)}
          >
            <Brain className="i" aria-hidden />
            <span className="grow">
              <b>Memory</b>
              {memory.summary}
            </span>
            <ChevronRight className="i s" aria-hidden />
          </button>
          {showMemory ? (
            <div className="facts">
              <MemorySources memory={memory} />
              <input
                className="in"
                value={fact}
                aria-label="New fact"
                maxLength={500}
                placeholder={`Tell ${name} something`}
                onChange={(e) => setFact(e.target.value)}
              />
              {fact.trim() ? (
                <Bubble
                  type="button"
                  className="btn pri"
                  onClick={async () => {
                    const result = await client.send({ type: "fact.add", scope: botId, text: fact.trim() });
                    if (result.ok) setFact("");
                    setMemoryError(result.ok ? null : result.error);
                  }}
                >
                  Add fact
                </Bubble>
              ) : null}
              {memoryError ? (
                <p role="alert" className="err">
                  {memoryError}
                </p>
              ) : null}
              {memory.own.map((f) => (
                <div key={f.id} className="memory-fact">
                  <span className="grow">
                    {f.text}
                    <span className="meta">
                      {f.workLog ? "Work log" : f.source} · {new Date(f.workLog?.at ?? f.at).toLocaleDateString()}
                    </span>
                  </span>
                  <button
                    type="button"
                    className="btn ico"
                    aria-label={`Pin ${f.text}`}
                    aria-pressed={f.pinned}
                    onClick={async () => {
                      const result = await client.send({
                        type: "fact.update",
                        factId: f.id,
                        patch: { pinned: !f.pinned },
                      });
                      setMemoryError(result.ok ? null : result.error);
                    }}
                  >
                    <Pin className="i s" fill={f.pinned ? "currentColor" : "none"} />
                  </button>
                </div>
              ))}
              <button type="button" className="btn ghost" onClick={() => navigate({ name: "memory" })}>
                Manage all memory <ChevronRight className="i s" />
              </button>
            </div>
          ) : null}
        </div>
        <Models key={botId} bot={s.bot} />
      </div>
      <Skills key={`${botId}:${s.bot.createdAt}`} bot={s.bot} />
      <Routines botId={botId} />
      <ChromeHistory key={botId} botId={botId} />
      <div className="danger">
        {confirming ? (
          <div className="acts">
            <Bubble type="button" className="btn pri" onClick={remove}>
              Delete {name} and its chat
            </Bubble>
            <button type="button" className="btn ghost" onClick={() => setConfirming(false)}>
              Keep it
            </button>
          </div>
        ) : (
          <button type="button" className="btn ghost del" onClick={() => setConfirming(true)}>
            <Trash2 className="i s" />
            Delete bot
          </button>
        )}
      </div>
    </aside>
  );
}

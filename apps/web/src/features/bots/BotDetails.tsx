import { avatarFace } from "@chitti/core/avatar.logic";
import { botName, isPinned, primaryBot, primaryTarget } from "@chitti/core/bots.logic";
import { activity } from "@chitti/core/chat.logic";
import { type Bot, type BotState, type Command, INSTRUCTIONS_MAX } from "@chitti/core/protocol";
import { summarize } from "@chitti/core/state.logic";
import { Toggle } from "bubli";
import {
  AudioLines,
  ChevronRight,
  EyeOff,
  FileText,
  ListChecks,
  type LucideIcon,
  Monitor,
  Phone,
  Pin,
  Plug,
  Search,
  SlidersHorizontal,
  Sparkles,
  Star,
  X,
  Zap,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { navigate } from "../../lib/router";
import { client, useChitti } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { Bubble } from "../../ui/bubbles";
import { LargePage } from "../../ui/LargePage";
import { calls } from "../call/callSession";
import { onCall, useCallSession } from "../call/useCall";
import { ActivitySheet, useWorkActivity } from "../chat/Activity";
import { findInChat } from "../chat/FindChat";
import { setHidden, useHidden } from "../chats/hidden";
import { botKey } from "../chats/hidden.logic";
import { Routines } from "../routines/Routines";
import { watch } from "../screen/screenStore";
import { BotAccess, BotPermissions } from "./BotAccess";
import { BotCoding } from "./BotCoding";
import { BotVoice } from "./BotVoice";
import { CallHistory } from "./CallHistory";
import { Models } from "./Models";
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

const ON = "oklch(62% 0.15 150)";

function ChatPlace({ bot }: { bot: Bot }) {
  const hidden = useHidden();
  const [error, setError] = useState("");
  const pinned = isPinned(bot);
  const pin = async (on: boolean) => {
    const receipt = await client.send({ type: "bot.pin", botId: bot.id, pinned: on });
    setError(receipt.ok ? "" : receipt.error);
  };
  return (
    <section className="sec" aria-label="In your chats">
      <div className="panel">
        <div className="prrow setting">
          <div className="pr">
            <Pin className="i" aria-hidden />
            <span className="grow">
              <b>Pin</b>
            </span>
          </div>
          <Toggle checked={pinned} color={ON} aria-label="Pin" onCheckedChange={pin} />
        </div>
        {pinned ? null : (
          <div className="prrow setting">
            <div className="pr">
              <EyeOff className="i" aria-hidden />
              <span className="grow">
                <b>Hide until it needs you</b>
                <span>On this browser</span>
              </span>
            </div>
            <Toggle
              checked={hidden.includes(botKey(bot))}
              color={ON}
              aria-label="Hide until it needs you"
              onCheckedChange={(on) => setHidden(bot, on)}
            />
          </div>
        )}
      </div>
      {error ? (
        <p className="err" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}

function PrimaryBot({ botId }: { botId: string }) {
  const { state, status } = useChitti();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [replace, setReplace] = useState<ReturnType<typeof primaryTarget> | undefined>();
  const s = state.bots[botId];
  const primary = primaryBot(state);
  if (!s) return null;
  const choose = async () => {
    setError("");
    if (primary && replace === undefined) return setReplace(primaryTarget(state));
    setBusy(true);
    const receipt = await client.send({
      type: "bot.primary",
      botId,
      createdSeq: s.createdSeq ?? 0,
      previous: replace ?? null,
    });
    setBusy(false);
    setReplace(undefined);
    if (!receipt.ok) setError(receipt.error);
  };
  const previous = replace ? state.bots[replace.id] : undefined;
  return (
    <>
      <div className="prrow setting">
        <div className="pr">
          <Star className="i" aria-hidden />
          <span className="grow">
            <b>Primary bot</b>
            <span>
              {replace
                ? `Replace ${previous ? botName(previous.bot) : "the current primary bot"} with ${botName(s.bot)}? Both keep their chats and access`
                : "Coordinates work between your bots"}
            </span>
          </span>
        </div>
        {primary?.bot.id === botId ? (
          <span className="value">On</span>
        ) : (
          <span className="row">
            {replace ? (
              <button type="button" className="btn sm ghost" disabled={busy} onClick={() => setReplace(undefined)}>
                Cancel
              </button>
            ) : null}
            <button type="button" className="btn sm" disabled={busy || status !== "online"} onClick={choose}>
              {replace ? "Replace" : "Make primary"}
            </button>
          </span>
        )}
      </div>
      {error ? (
        <p className="err" role="alert">
          {error}
        </p>
      ) : null}
    </>
  );
}

function Instructions({ botId, saved }: { botId: string; saved: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const instructions = draft ?? saved;
  return (
    <section className="sec" aria-labelledby={`instructions-${botId}`}>
      <h3 id={`instructions-${botId}`}>Instructions</h3>
      <textarea
        className="in ta instructions"
        rows={3}
        maxLength={INSTRUCTIONS_MAX}
        aria-labelledby={`instructions-${botId}`}
        value={instructions}
        onChange={(e) => {
          setDraft(e.target.value);
          setDone(false);
        }}
        placeholder="How this bot should work, what to check, and when to ask you."
      />
      {instructions !== saved ? (
        <div className="acts">
          <Bubble
            type="button"
            className="btn pri"
            onClick={async () => {
              const receipt = await client.send({ type: "bot.update", botId, patch: { instructions } });
              setError(receipt.ok ? null : receipt.error);
              setDone(receipt.ok);
              if (receipt.ok) setDraft(null);
            }}
          >
            Save instructions
          </Bubble>
          <button
            type="button"
            className="btn ghost"
            onClick={() => {
              setDraft(null);
              setError(null);
            }}
          >
            Cancel
          </button>
        </div>
      ) : done ? (
        <p className="meta" role="status">
          Saved. It uses them from its next message.
        </p>
      ) : null}
      {error ? (
        <p className="err" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}

type PartName = "access" | "instructions" | "routines" | "skills" | "voice" | "advanced";

const PARTS: { name: PartName; label: string; icon: LucideIcon }[] = [
  { name: "access", label: "Access and plugins", icon: Plug },
  { name: "instructions", label: "Instructions", icon: FileText },
  { name: "routines", label: "Routines", icon: Zap },
  { name: "skills", label: "Skills", icon: Sparkles },
  { name: "voice", label: "Voice and calls", icon: AudioLines },
  { name: "advanced", label: "Advanced", icon: SlidersHorizontal },
];

function Part({ part, s }: { part: PartName; s: BotState }) {
  const { bot, createdSeq } = s;
  switch (part) {
    case "access":
      return (
        <>
          <BotAccess bot={bot} />
          <BotCoding bot={bot} />
          <BotPermissions bot={bot} />
        </>
      );
    case "instructions":
      return <Instructions botId={bot.id} saved={bot.instructions ?? ""} />;
    case "routines":
      return <Routines botId={bot.id} />;
    case "skills":
      return <Skills key={`${bot.id}:${bot.createdAt}`} bot={bot} />;
    case "voice":
      return (
        <>
          <BotVoice key={`voice-${createdSeq}`} bot={bot} />
          <CallHistory key={`calls-${createdSeq}`} botId={bot.id} createdSeq={createdSeq} />
        </>
      );
    case "advanced":
      return (
        <>
          <div className="panel">
            <PrimaryBot key={createdSeq} botId={bot.id} />
          </div>
          <div className="panel">
            <Models bot={bot} />
          </div>
        </>
      );
  }
}

function ConfirmRow({
  label,
  title,
  line,
  act,
  danger = false,
  command,
  onDone,
}: {
  label: string;
  title: string;
  line: string;
  act: string;
  danger?: boolean;
  command: Command;
  onDone: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    const receipt = await client.send(command);
    if (!receipt.ok) return setError(receipt.error);
    setConfirming(false);
    onDone();
  };
  if (!confirming)
    return (
      <button type="button" className={`pr${danger ? " del" : ""}`} onClick={() => setConfirming(true)}>
        <b className="grow">{label}</b>
      </button>
    );
  return (
    <div className="prrow setting wide">
      <div className="pr">
        <span className="grow">
          <b>{title}</b>
          <span>{line}</span>
        </span>
      </div>
      <span className="row">
        <button
          type="button"
          className="btn sm ghost"
          onClick={() => {
            setConfirming(false);
            setError(null);
          }}
        >
          Cancel
        </button>
        <button type="button" className={`btn sm ${danger ? "danger" : "pri"}`} onClick={run}>
          {act}
        </button>
      </span>
      {error ? (
        <p className="err" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function Hero({ s }: { s: BotState }) {
  const [renaming, setRenaming] = useState(false);
  const { bot } = s;
  const name = botName(bot);
  const summary = summarize(s);
  const doing = activity(s, false);
  return (
    <div className="bp-hero">
      <Avatar bot={bot} face={avatarFace(s, summary)} size={96} dot={false} />
      {renaming ? (
        <Rename botId={bot.id} current={bot.name ?? ""} onDone={() => setRenaming(false)} />
      ) : (
        <h1>
          <button type="button" className="bp-name" title="Rename" onClick={() => setRenaming(true)}>
            {name}
            <span className="sr">, rename</span>
          </button>
        </h1>
      )}
      {doing ? <span className="bp-status">{doing}</span> : null}
      <About key={bot.about} botId={bot.id} current={bot.about} />
    </div>
  );
}

export function BotDetails({ botId, phone, onClose }: { botId: string; phone: boolean; onClose: () => void }) {
  const { state } = useChitti();
  const call = useCallSession();
  const s = state.bots[botId];
  const [part, setPart] = useState<PartName | null>(null);
  const [activityOpen, setActivityOpen] = useState(false);
  const opener = useRef<PartName | null>(null);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    if (part) panel.current?.querySelector<HTMLElement>(".lpbar .tap")?.focus({ preventScroll: true });
    else if (opener.current)
      panel.current?.querySelector<HTMLElement>(`[data-part="${opener.current}"]`)?.focus({ preventScroll: true });
  }, [part]);
  if (!s) return null;
  const name = botName(s.bot);
  const current = PARTS.find((p) => p.name === part);
  const inChat = (run: () => void) => () => {
    if (phone) onClose();
    run();
  };
  return (
    <aside
      ref={panel}
      className={`${phone ? "pscreen " : ""}pane bot-profile`}
      aria-label={`${name} details`}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented || activityOpen) return;
        if (part) setPart(null);
        else onClose();
      }}
    >
      {phone ? <div className="sbar-space" /> : null}
      {current ? (
        <LargePage key={current.name} title={current.label} onBack={() => setPart(null)} backLabel={`Back to ${name}`}>
          <div className={`bp-part part-${current.name}`}>
            <Part part={current.name} s={s} />
          </div>
        </LargePage>
      ) : (
        <LargePage
          key="profile"
          title={name}
          onBack={phone ? onClose : undefined}
          backLabel="Back to the chat"
          aside={
            phone ? null : (
              <button type="button" className="tap" onClick={onClose} aria-label="Close">
                <X className="i" />
              </button>
            )
          }
          hero={<Hero s={s} />}
        >
          <div className="bp-body">
            <div className="bp-actions">
              <button
                type="button"
                disabled={onCall(call) && call.botId === botId}
                onClick={inChat(() => calls.start(botId))}
              >
                <Phone className="i" aria-hidden />
                Call
              </button>
              <button type="button" onClick={inChat(() => watch(botId))}>
                <Monitor className="i" aria-hidden />
                Screen
              </button>
              <button type="button" onClick={inChat(findInChat)}>
                <Search className="i" aria-hidden />
                Search
              </button>
              <ActivityAction s={s} onOpen={() => setActivityOpen(true)} />
            </div>
            <nav className="panel" aria-label={`${name}'s settings`}>
              {PARTS.map((p) => (
                <button
                  key={p.name}
                  type="button"
                  className="pr nav-row"
                  data-part={p.name}
                  onClick={() => {
                    opener.current = p.name;
                    setPart(p.name);
                  }}
                >
                  <p.icon className="i" aria-hidden />
                  <span className="grow">
                    <b>{p.label}</b>
                  </span>
                  <ChevronRight className="i s" aria-hidden />
                </button>
              ))}
            </nav>
            <ChatPlace key={s.createdSeq} bot={s.bot} />
            <section className="sec" aria-label="Start over or delete">
              <div className="panel">
                <ConfirmRow
                  label="Start over"
                  title={`Start over with ${name}?`}
                  line="It stops what it's doing and forgets this conversation. The messages and its memory stay"
                  act="Start over"
                  command={{ type: "chat.reset", botId }}
                  onDone={() => phone && onClose()}
                />
                <ConfirmRow
                  label="Delete bot"
                  title={`Delete ${name}?`}
                  line="Its chat, folder and memory go too. This can't be undone"
                  act="Delete"
                  danger
                  command={{ type: "bot.delete", botId }}
                  onDone={() => {
                    onClose();
                    navigate({ name: "home" });
                  }}
                />
              </div>
            </section>
          </div>
        </LargePage>
      )}
      {activityOpen ? (
        <ActivitySheet bot={s} onReview={() => phone && onClose()} onClose={() => setActivityOpen(false)} />
      ) : null}
    </aside>
  );
}

function ActivityAction({ s, onOpen }: { s: BotState; onOpen: () => void }) {
  const { open, summary } = useWorkActivity(s);
  return (
    <button type="button" aria-haspopup="dialog" title={summary || undefined} onClick={onOpen}>
      <ListChecks className="i" aria-hidden />
      Activity
      {open.length ? (
        <span className="count">
          {open.length}
          <span className="sr"> waiting for you</span>
        </span>
      ) : null}
    </button>
  );
}

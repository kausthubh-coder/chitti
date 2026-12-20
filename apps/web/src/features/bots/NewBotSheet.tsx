import { botSetup, newBotDraft, selectPeers, toggleChoice } from "@chitti/core/botSetup.logic";
import { botName, newBotAppearance, primaryBot } from "@chitti/core/bots.logic";
import { BotColor, type ConnectionsView } from "@chitti/core/protocol";
import { Brain, ChevronRight, Layers, MessagesSquare, Plug, Plus } from "lucide-react";
import { type FormEvent, type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { navigate } from "../../lib/router";
import { client, useChitti } from "../../lib/store";
import { useRestView } from "../../lib/useRestView";
import { Avatar, BlobFace } from "../../ui/Avatar";
import { Brand } from "../../ui/Brand";
import { Bubble, Pane } from "../../ui/bubbles";
import { ScreenAccessRows } from "./ScreenAccess";
import "./newBot.css";

const SHAPES = ["Round", "Soft square", "Pebble"] as const;

function Disclosure({
  title,
  summary,
  icon,
  open,
  onToggle,
  children,
}: {
  title: string;
  summary: string;
  icon: ReactNode;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div className="np-disclosure">
      <button type="button" className="pr" aria-expanded={open} onClick={onToggle}>
        <span className="ic">{icon}</span>
        <span className="grow">
          <b>{title}</b>
          <span>{summary}</span>
        </span>
        <ChevronRight className="i s chev" aria-hidden />
      </button>
      {open ? <div className="np-detail">{children}</div> : null}
    </div>
  );
}

function RadioRow<T extends string>({
  className,
  label,
  options,
  value,
  onPick,
  render,
}: {
  className: string;
  label: string;
  options: readonly T[];
  value: T;
  onPick: (value: T) => void;
  render: (value: T) => ReactNode;
}) {
  return (
    <fieldset className={className} aria-label={label}>
      {options.map((option) => (
        <label key={option} title={option}>
          <input
            type="radio"
            name={label}
            aria-label={option}
            checked={option === value}
            onChange={() => onPick(option)}
          />
          {render(option)}
        </label>
      ))}
    </fieldset>
  );
}

function submitOnModEnter(e: KeyboardEvent<HTMLTextAreaElement>) {
  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
    e.preventDefault();
    e.currentTarget.form?.requestSubmit();
  }
}

export function NewBotSheet({ onClose }: { onClose: () => void }) {
  const { state, status } = useChitti();
  const { data, failed, loading, retry } = useRestView<ConnectionsView>("connections", "/api/connections");
  const [draft, setDraft] = useState<typeof newBotDraft>(() => ({
    ...newBotDraft,
    ...newBotAppearance(state),
    primary: Object.keys(state.bots).length === 0,
  }));
  const appearance = newBotAppearance(state);
  const color = draft.color ?? appearance.color;
  const shape = draft.blob ?? appearance.blob;
  const primary = primaryBot(state);
  const conflict = !!(draft.primary && primary);
  const { about, selected, memoryFrom } = draft;
  const setup = botSetup(state, failed ? null : data, draft, loading);
  const { name, id, command } = setup;
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [pending, setPending] = useState<{ id: string; name: string; hasRequest: boolean; confirmed: boolean } | null>(
    null,
  );
  const submitted = useRef(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const requestInput = useRef<HTMLTextAreaElement>(null);
  const version = state.bots[pending?.id ?? ""]?.createdSeq;
  useEffect(() => nameInput.current?.focus(), []);
  useEffect(() => {
    if (asking) requestInput.current?.focus();
  }, [asking]);
  useEffect(() => {
    if (!pending?.confirmed || version === undefined || !submitted.current) return;
    submitted.current = false;
    onClose();
    navigate({ name: "bot", botId: pending.id });
  }, [pending, version, onClose]);
  const change = (patch: Partial<typeof draft>) => {
    setDraft({ ...draft, ...patch });
    setError(null);
  };
  const toggle = (section: string) => setOpen(open === section ? null : section);
  const disabled = !command || conflict || !!pending || status !== "online";
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (disabled || !command || submitted.current) return;
    submitted.current = true;
    const next = { id, name: name.trim(), hasRequest: !!draft.firstRequest.trim(), confirmed: false };
    setPending(next);
    const receipt = await client
      .send(command)
      .catch(() => ({ ok: false as const, error: "Could not confirm setup. Check the bot list before trying again." }));
    if (!receipt.ok) {
      submitted.current = false;
      setPending(null);
      setError(receipt.error);
      return;
    }
    setPending({ ...next, confirmed: true });
  };
  const peers = Object.values(state.bots);
  const allowed = draft.handoffFrom;
  const inboxLabel =
    allowed === null
      ? "All bots with Handoffs"
      : allowed.length
        ? allowed.map((peer) => botName(state.bots[peer]?.bot ?? { id: peer })).join(", ")
        : "No bots";
  const inbox = (state.plugins.handoff || allowed !== null) && peers.length > 0;
  const memoryLabel = memoryFrom.length
    ? `Its own, Everyone's and ${memoryFrom.map((peer) => botName(state.bots[peer]?.bot ?? { id: peer })).join(", ")}`
    : "Its own facts and Everyone's";
  const suggested = draft.name === null && !!name;

  if (pending) {
    const observed = version !== undefined;
    return (
      <>
        <div className="scrim" aria-hidden="true" />
        <Pane className="sheet new-bot creating" aria-label="Bot setup">
          <div className="setup-feedback" role="status">
            <BlobFace color={color} blob={shape} status="work" size={64} delay={0} />
            <h3>{observed ? `${pending.name} is in your bot list` : `Creating ${pending.name}`}</h3>
            <p>
              {status !== "online"
                ? "Waiting to reconnect. Keep this tab open."
                : observed
                  ? "Waiting for the Mac to confirm setup."
                  : pending.confirmed
                    ? "Setup confirmed. Loading your chat…"
                    : "Waiting for the Mac to save this bot."}
            </p>
            {pending.hasRequest ? (
              <p className="meta">Your first request is part of setup. You won’t need to send it again.</p>
            ) : null}
          </div>
          <div className="sheetacts">
            <button type="button" className="btn ghost" onClick={onClose}>
              Hide setup
            </button>
          </div>
        </Pane>
      </>
    );
  }

  return (
    <>
      <div className="scrim" onClick={onClose} aria-hidden="true" />
      <Pane
        as="form"
        className="sheet new-bot"
        onSubmit={submit}
        onKeyDown={(e) => e.key === "Escape" && onClose()}
        aria-label="New bot"
      >
        <h3>New bot</h3>
        <div className="setup-fields">
          <div className="np-hero">
            <BlobFace color={color} blob={shape} status="done" size={76} delay={0} />
            <input
              ref={nameInput}
              className="np-name"
              value={name}
              onChange={(e) => change({ name: e.target.value })}
              placeholder="money"
              maxLength={24}
              autoComplete="off"
              spellCheck={false}
              aria-label="Name"
              aria-invalid={!!setup.error}
              aria-describedby="np-name-note"
            />
            <p className={setup.error ? "err" : "meta"} id="np-name-note" role={setup.error ? "alert" : undefined}>
              {setup.error ??
                (suggested ? "Named from what it's for. Type to change it." : "A short name you'll call it by.")}
            </p>
            <div className="np-look">
              <RadioRow
                className="swatches"
                label="Bot color"
                options={BotColor.options}
                value={color}
                onPick={(value) => change({ color: value })}
                render={(value) => <i style={{ backgroundColor: `var(--${value})` }} />}
              />
              <RadioRow
                className="shape-options"
                label="Bot shape"
                options={SHAPES}
                value={SHAPES[shape] ?? SHAPES[0]!}
                onPick={(label) => change({ blob: SHAPES.indexOf(label) })}
                render={(label) => (
                  <BlobFace color={color} blob={SHAPES.indexOf(label)} status="done" size={26} delay={0} />
                )}
              />
            </div>
          </div>

          <label className="sec">
            <span className="np-cap">What it's for</span>
            <textarea
              className="in ta np-job"
              value={about}
              onChange={(e) => change({ about: e.target.value })}
              onKeyDown={submitOnModEnter}
              placeholder="Track subscriptions and bills. Cancel anything I stop using, after asking."
              maxLength={400}
              rows={2}
            />
          </label>

          {asking ? (
            <label className="sec">
              <span className="np-cap">
                First request <span>Optional</span>
              </span>
              <textarea
                ref={requestInput}
                className="in ta"
                aria-label="First request"
                value={draft.firstRequest}
                onChange={(e) => change({ firstRequest: e.target.value })}
                onKeyDown={submitOnModEnter}
                placeholder="What should I do now?"
                maxLength={20000}
                rows={2}
              />
            </label>
          ) : (
            <button type="button" className="np-add" onClick={() => setAsking(true)}>
              <Plus className="i s" aria-hidden />
              Add a first request
            </button>
          )}

          <section className="sec" aria-label="Access">
            <h3>Access</h3>
            <div className="panel np-access">
              {setup.groups.map(({ title, choices, hint, retry: canRetry }) => {
                const on = choices.filter((row) => selected.includes(row.choice));
                return (
                  <Disclosure
                    key={title}
                    title={title}
                    icon={
                      title === "Accounts" ? <Layers className="i" aria-hidden /> : <Plug className="i" aria-hidden />
                    }
                    summary={
                      on.length
                        ? on
                            .map((row) => (title === "Accounts" ? `${row.title} · ${row.detail}` : row.title))
                            .join(", ")
                        : choices.length
                          ? "None"
                          : (hint ?? "None available")
                    }
                    open={open === title}
                    onToggle={() => toggle(title)}
                  >
                    {choices.map(({ key, choice, brand, title: label, detail }) => {
                      const picked = selected.includes(choice);
                      return (
                        <button
                          key={key}
                          type="button"
                          className="np-choice"
                          aria-label={label}
                          aria-describedby={`setup-${key}`}
                          aria-pressed={picked}
                          onClick={() => change({ selected: toggleChoice(selected, choice) })}
                        >
                          <Brand name={brand} small />
                          <span className="grow">
                            <b>{label}</b>
                            <span id={`setup-${key}`}>{detail}</span>
                          </span>
                          <span className="np-check" aria-hidden />
                        </button>
                      );
                    })}
                    {hint ? <p className="meta">{hint}</p> : null}
                    {canRetry ? (
                      <button className="btn ghost" type="button" onClick={retry}>
                        Retry
                      </button>
                    ) : null}
                    {title === "Accounts" ? (
                      <button
                        type="button"
                        className="btn ghost np-link"
                        onClick={() => {
                          onClose();
                          navigate({ name: "connections" });
                        }}
                      >
                        Connect an account <ChevronRight className="i s" aria-hidden />
                      </button>
                    ) : null}
                  </Disclosure>
                );
              })}
              <ScreenAccessRows access={draft.screenAccess} onPick={(screenAccess) => change({ screenAccess })} />
              <Disclosure
                title="Memory"
                summary={memoryLabel}
                icon={<Brain className="i" aria-hidden />}
                open={open === "Memory"}
                onToggle={() => toggle("Memory")}
              >
                <p className="meta">
                  It always reads its own facts and Everyone's. Choose other bots whose facts it can read. Work logs
                  stay private.
                </p>
                {peers.map(({ bot }) => {
                  const picked = memoryFrom.includes(bot.id);
                  return (
                    <button
                      key={bot.id}
                      type="button"
                      className="np-choice"
                      aria-label={bot.id}
                      aria-pressed={picked}
                      onClick={() =>
                        change(selectPeers(state, draft, { memoryFrom: toggleChoice(memoryFrom, bot.id) }))
                      }
                    >
                      <Avatar bot={bot} size={24} status="done" dot={false} />
                      <span className="grow">
                        <b>{botName(bot)}</b>
                      </span>
                      <span className="np-check" aria-hidden />
                    </button>
                  );
                })}
                {!peers.length ? <p className="meta">No other bots yet.</p> : null}
              </Disclosure>
              {inbox ? (
                <Disclosure
                  title="Inbox"
                  summary={inboxLabel}
                  icon={<MessagesSquare className="i" aria-hidden />}
                  open={open === "Inbox"}
                  onToggle={() => toggle("Inbox")}
                >
                  <p className="meta">Who can send it questions and notes. They get none of its memory or accounts.</p>
                  <div className="inbox-modes">
                    <button
                      type="button"
                      aria-pressed={allowed === null}
                      onClick={() => change(selectPeers(state, draft, { handoffFrom: null }))}
                    >
                      All with Handoffs
                    </button>
                    <button
                      type="button"
                      aria-pressed={allowed !== null}
                      onClick={() => change(selectPeers(state, draft, { handoffFrom: allowed ?? [] }))}
                    >
                      Selected bots
                    </button>
                  </div>
                  {allowed !== null
                    ? peers.map(({ bot }) => {
                        const picked = allowed.includes(bot.id);
                        return (
                          <button
                            key={bot.id}
                            type="button"
                            className="np-choice"
                            aria-label={`Accept from ${bot.id}`}
                            aria-pressed={picked}
                            onClick={() =>
                              change(selectPeers(state, draft, { handoffFrom: toggleChoice(allowed, bot.id) }))
                            }
                          >
                            <Avatar bot={bot} size={24} status="done" dot={false} />
                            <span className="grow">
                              <b>{botName(bot)}</b>
                            </span>
                            <span className="np-check" aria-hidden />
                          </button>
                        );
                      })
                    : null}
                </Disclosure>
              ) : null}
            </div>
            <p className="meta">Payments and submissions always wait for your OK.</p>
          </section>

          {!primary || conflict ? (
            <label className="setup-primary">
              <input type="checkbox" checked={draft.primary} onChange={(e) => change({ primary: e.target.checked })} />
              <span>
                <b>Make this my primary bot</b>
                <span className="meta">Your first stop for coordinating work. This grants no extra access.</span>
              </span>
            </label>
          ) : null}
          {conflict ? (
            <p className="err" role="alert">
              Another bot is now primary. Clear this choice to continue.
            </p>
          ) : null}
        </div>
        {setup.stale ? (
          <button
            className="btn ghost"
            type="button"
            onClick={() =>
              change({ selected: [], memoryFrom: [], handoffFrom: allowed === null ? null : [], peerGuard: [] })
            }
          >
            Access changed. Reset selections
          </button>
        ) : null}
        {error ? (
          <p className="err" role="alert">
            {error}
          </p>
        ) : null}
        {status !== "online" ? (
          <p className="meta" role="status">
            Reconnect to create a bot. Your choices are still here.
          </p>
        ) : null}
        <div className="sheetacts">
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <Bubble type="submit" className="btn pri press" disabled={disabled}>
            {draft.firstRequest.trim() ? "Create and send" : id ? `Create ${name.trim()}` : "Create"}
          </Bubble>
        </div>
      </Pane>
    </>
  );
}

import { botSetup, builtInAccess, newBotDraft, selectPeers, toggleChoice } from "@chitti/core/botSetup.logic";
import { newBotAppearance, primaryBot } from "@chitti/core/bots.logic";
import { BotColor, BotTemplate, type ConnectionsView } from "@chitti/core/protocol";
import { ChevronDown } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { navigate } from "../../lib/router";
import { client, useChitti } from "../../lib/store";
import { useRestView } from "../../lib/useRestView";
import { BlobFace } from "../../ui/Avatar";
import { Brand } from "../../ui/Brand";
import { Bubble, Pane } from "../../ui/bubbles";
import "./newBot.css";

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
  const { template, about, selected, memoryFrom } = draft;
  const setup = botSetup(state, failed ? null : data, draft, loading);
  const { name, id, command } = setup;
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<{ id: string; name: string; hasRequest: boolean; confirmed: boolean } | null>(
    null,
  );
  const submitted = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const version = state.bots[pending?.id ?? ""]?.createdSeq;
  useEffect(() => input.current?.focus(), []);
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
  const chosen = setup.groups.flatMap((group) => group.choices.filter((row) => selected.includes(row.choice)));
  const allowed = draft.handoffFrom;
  const inboxLabel = allowed === null ? "All with Handoffs" : allowed.length ? allowed.join(", ") : "No senders";
  const available = state.plugins.handoff || allowed !== null;
  if (pending) {
    const observed = version !== undefined;
    return (
      <>
        <div className="scrim" aria-hidden="true" />
        <Pane className="sheet new-bot creating" aria-label="Bot setup">
          <div className="setup-feedback" role="status">
            <BlobFace color={color} blob={shape} status="work" size={58} delay={0} />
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
          <div className="identity">
            <BlobFace color={color} blob={shape} status="done" size={72} delay={0} />
            <label className="fl">
              <span>Name</span>
              <input
                ref={input}
                className="in"
                value={name}
                onChange={(e) => change({ name: e.target.value })}
                placeholder="money"
                maxLength={24}
                autoComplete="off"
                aria-invalid={!!setup.error}
              />
            </label>
          </div>
          {setup.error ? (
            <p className="err" role="alert">
              {setup.error}
            </p>
          ) : null}
          <div className="style-choice">
            <b>Color</b>
            <fieldset className="swatches" aria-label="Bot color">
              {BotColor.options.map((value) => (
                <button
                  key={value}
                  type="button"
                  title={value}
                  aria-label={value}
                  aria-pressed={color === value}
                  onClick={() => change({ color: value })}
                >
                  <i style={{ backgroundColor: `var(--${value})` }} />
                </button>
              ))}
            </fieldset>
          </div>
          <div className="style-choice">
            <b>Shape</b>
            <fieldset className="shape-options" aria-label="Bot shape">
              {["Round", "Soft square", "Pebble"].map((label, i) => (
                <button
                  key={label}
                  type="button"
                  title={label}
                  aria-label={label}
                  aria-pressed={shape === i}
                  onClick={() => change({ blob: i })}
                >
                  <BlobFace color={color} blob={i} status="done" size={32} delay={0} />
                </button>
              ))}
            </fieldset>
          </div>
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
          <details className="setup-more">
            <summary>
              First request and access <ChevronDown className="i s" aria-hidden="true" />
            </summary>
            <div className="setup-options">
              <label className="fl">
                <span>What it's for</span>
                <textarea
                  className="in ta"
                  value={about}
                  onChange={(e) => change({ about: e.target.value })}
                  placeholder="Track subscriptions and bills. Cancel anything I stop using, after asking."
                  maxLength={400}
                  rows={2}
                />
              </label>
              <label className="fl">
                <span>First request (optional)</span>
                <textarea
                  className="in ta"
                  value={draft.firstRequest}
                  onChange={(e) => change({ firstRequest: e.target.value })}
                  placeholder="What should I do now?"
                  maxLength={20000}
                  rows={2}
                />
              </label>

              <label className="fl">
                <span>Template</span>
                <select
                  className="in"
                  aria-label="Template"
                  value={template}
                  onChange={(e) => change({ template: BotTemplate.safeParse(e.target.value).data ?? "" })}
                >
                  <option value="">Blank bot</option>
                  {BotTemplate.options.map((name) => (
                    <option key={name} value={name}>
                      {name[0]!.toUpperCase() + name.slice(1)}
                    </option>
                  ))}
                </select>
              </label>

              <p className="meta">{builtInAccess}</p>
              {setup.groups.map(({ title, choices, hint, retry: canRetry }) => (
                <div className="fl" key={title}>
                  <span>{title}</span>
                  {choices.length ? (
                    <div className="setup-choices">
                      {choices.map(({ key, choice, brand, title, detail }) => {
                        const on = selected.includes(choice);
                        return (
                          <button
                            key={key}
                            type="button"
                            className={`pick${on ? " on" : ""}`}
                            aria-label={title}
                            aria-describedby={`setup-${key}`}
                            aria-pressed={on}
                            onClick={() => change({ selected: toggleChoice(selected, choice) })}
                          >
                            <Brand name={brand} />
                            <span>
                              {title}
                              <span className="meta" id={`setup-${key}`}>
                                {detail}
                              </span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                  {hint ? <p className="meta">{hint}</p> : null}
                  {canRetry ? (
                    <button className="btn ghost" type="button" onClick={retry}>
                      Retry
                    </button>
                  ) : null}
                </div>
              ))}
              <details>
                <summary>Read another bot's memory · {memoryFrom.length} selected</summary>
                <p className="meta">
                  Everyone is always included. Choose whose facts this bot can read. Each bot keeps its work log
                  private.
                </p>
                <div className="skills">
                  {Object.keys(state.bots).map((botId) => (
                    <button
                      key={botId}
                      type="button"
                      className={`meth${memoryFrom.includes(botId) ? " on" : ""}`}
                      aria-pressed={memoryFrom.includes(botId)}
                      onClick={() => change(selectPeers(state, draft, { memoryFrom: toggleChoice(memoryFrom, botId) }))}
                    >
                      {botId}
                    </button>
                  ))}
                </div>
              </details>
              {available && peers.length ? (
                <details className="setup-inbox">
                  <summary>Bot inbox · {inboxLabel}</summary>
                  <p className="meta">
                    Choose who can send questions and notes. They won’t get access to this bot’s memory or accounts.
                  </p>
                  <div className="skills">
                    <button
                      type="button"
                      className={`meth${allowed === null ? " on" : ""}`}
                      aria-pressed={allowed === null}
                      onClick={() => change(selectPeers(state, draft, { handoffFrom: null }))}
                    >
                      All with Handoffs
                    </button>
                    <button
                      type="button"
                      className={`meth${allowed !== null ? " on" : ""}`}
                      aria-pressed={allowed !== null}
                      onClick={() => change(selectPeers(state, draft, { handoffFrom: allowed ?? [] }))}
                    >
                      Selected bots
                    </button>
                  </div>
                  {allowed !== null ? (
                    <fieldset className="skills" aria-label="Allowed senders">
                      {peers.map(({ bot }) => (
                        <button
                          key={bot.id}
                          type="button"
                          className={`meth${allowed.includes(bot.id) ? " on" : ""}`}
                          aria-pressed={allowed.includes(bot.id)}
                          onClick={() =>
                            change(selectPeers(state, draft, { handoffFrom: toggleChoice(allowed, bot.id) }))
                          }
                        >
                          {bot.id}
                        </button>
                      ))}
                    </fieldset>
                  ) : null}
                  {allowed?.length === 0 ? (
                    <p className="meta">No bot can start a conversation with this bot.</p>
                  ) : null}
                </details>
              ) : null}
            </div>
          </details>
          {(draft.firstRequest.trim() ||
            chosen.length ||
            memoryFrom.length ||
            draft.handoffFrom !== null ||
            draft.about.trim() ||
            template) &&
          !setup.stale ? (
            <div className="setup-summary">
              <b>{name.trim() || "Your choices"}</b>
              <dl>
                <div>
                  <dt>Tools</dt>
                  <dd>
                    {chosen.length
                      ? chosen
                          .map((row) => (row.key.startsWith("plugin.") ? row.title : `${row.title} · ${row.detail}`))
                          .join(", ")
                      : "No connected accounts or plugins"}
                  </dd>
                </div>
                <div>
                  <dt>Memory</dt>
                  <dd>{["Own facts", "Everyone", ...memoryFrom].join(" · ")}</dd>
                </div>
                {available ? (
                  <div>
                    <dt>Inbox</dt>
                    <dd>{inboxLabel}</dd>
                  </div>
                ) : null}
                <div>
                  <dt>First request</dt>
                  <dd>{draft.firstRequest.trim() ? "Queue once on creation" : "Start with an empty chat"}</dd>
                </div>
              </dl>
            </div>
          ) : setup.stale ? null : (
            <p className="meta">Start with a conversation. No extra accounts or bot memories are selected.</p>
          )}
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

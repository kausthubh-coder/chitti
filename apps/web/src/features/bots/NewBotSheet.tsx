import { botSetup, builtInAccess, newBotDraft, toggleChoice } from "@chitti/core/botSetup.logic";
import { BotTemplate, type ConnectionsView } from "@chitti/core/protocol";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { navigate } from "../../lib/router";
import { client, useChitti } from "../../lib/store";
import { useRestView } from "../../lib/useRestView";
import { Brand } from "../../ui/Brand";
import { Bubble, Pane } from "../../ui/bubbles";
import "./newBot.css";

export function NewBotSheet({ onClose }: { onClose: () => void }) {
  const { state, status } = useChitti();
  const { data, failed, loading, retry } = useRestView<ConnectionsView>("connections", "/api/connections");
  const [draft, setDraft] = useState(newBotDraft);
  const { template, about, selected, memoryFrom } = draft;
  const setup = botSetup(state, failed ? null : data, draft, loading);
  const { name, id, command } = setup;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => input.current?.focus(), []);
  const change = (patch: Partial<typeof draft>) => {
    setDraft({ ...draft, ...patch });
    setError(null);
  };
  const disabled = !command || busy || status !== "online";
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (disabled || !command) return;
    setBusy(true);
    const receipt = await client.send(command);
    setBusy(false);
    if (!receipt.ok) {
      setError(receipt.error);
      return;
    }
    onClose();
    navigate({ name: "bot", botId: id });
  };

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
          <label className="fl">
            <span>What it's for</span>
            <textarea
              ref={input}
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
          <div className="setup-name">
            <label className="fl">
              <span>Name</span>
              <input
                className="in"
                value={name}
                onChange={(e) => change({ name: e.target.value })}
                placeholder="money"
                maxLength={24}
                autoComplete="off"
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
          </div>
          {setup.error ? (
            <p className="err" role="alert">
              {setup.error}
            </p>
          ) : null}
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
            <p className="meta">Everyone is always included. These bots' facts are also available to this bot.</p>
            <div className="skills">
              {Object.keys(state.bots).map((botId) => (
                <button
                  key={botId}
                  type="button"
                  className={`meth${memoryFrom.includes(botId) ? " on" : ""}`}
                  aria-pressed={memoryFrom.includes(botId)}
                  onClick={() => change({ memoryFrom: toggleChoice(memoryFrom, botId) })}
                >
                  {botId}
                </button>
              ))}
            </div>
          </details>
        </div>
        {setup.stale ? (
          <button className="btn ghost" type="button" onClick={() => change({ selected: [], memoryFrom: [] })}>
            Access changed. Reset selections
          </button>
        ) : null}
        {error ? (
          <p className="err" role="alert">
            {error}
          </p>
        ) : null}
        <div className="sheetacts">
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <Bubble type="submit" className="btn pri press" disabled={disabled}>
            {draft.firstRequest.trim() ? "Create and send" : id ? `Create ${id}` : "Create"}
          </Bubble>
        </div>
      </Pane>
    </>
  );
}

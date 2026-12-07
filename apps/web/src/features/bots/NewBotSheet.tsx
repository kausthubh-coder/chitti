import { APP_NAMES } from "@chitti/core/brands";
import { BotId, BotTemplate } from "@chitti/core/protocol";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { navigate } from "../../lib/router";
import { client, useChitti } from "../../lib/store";
import { Brand } from "../../ui/Brand";
import { Bubble, Pane } from "../../ui/bubbles";

const PICKS = ["gmail", "drive", "chrome", "cal", "github", "notion"];

export function NewBotSheet({ onClose }: { onClose: () => void }) {
  const { state } = useChitti();
  const [template, setTemplate] = useState<BotTemplate | "">("");
  const [memoryFrom, setMemoryFrom] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [about, setAbout] = useState("");
  const [apps, setApps] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);

  const id = name.trim().toLowerCase().replace(/\s+/g, "-");
  const valid = BotId.safeParse(id).success;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) {
      setError("Use lowercase letters, digits and dashes, starting with a letter.");
      return;
    }
    setBusy(true);
    const receipt = await client.send({
      type: "bot.create",
      id,
      about,
      apps,
      ...(template ? { template } : {}),
      memoryFrom,
    });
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
        className="sheet"
        onSubmit={submit}
        onKeyDown={(e) => e.key === "Escape" && onClose()}
        aria-label="New bot"
      >
        <h3>New bot</h3>
        <label className="fl">
          <span>Template</span>
          <select
            className="in"
            aria-label="Template"
            value={template}
            onChange={(e) => setTemplate(BotTemplate.safeParse(e.target.value).data ?? "")}
          >
            <option value="">Blank bot</option>
            {BotTemplate.options.map((name) => (
              <option key={name} value={name}>
                {name[0]!.toUpperCase() + name.slice(1)}
              </option>
            ))}
          </select>
        </label>
        <label className="fl">
          <span>Name</span>
          <input
            ref={input}
            className="in"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="money"
            maxLength={24}
            autoComplete="off"
          />
        </label>
        <label className="fl">
          <span>What it's for</span>
          <textarea
            className="in ta"
            value={about}
            onChange={(e) => setAbout(e.target.value)}
            placeholder="Track subscriptions and bills. Cancel anything I stop using, after asking."
            rows={3}
          />
        </label>
        <div className="fl">
          <span>Can use</span>
          <div className="picks">
            {PICKS.map((k) => (
              <button
                key={k}
                type="button"
                className={`pick${apps.includes(k) ? " on" : ""}`}
                aria-pressed={apps.includes(k)}
                onClick={() => setApps((a) => (a.includes(k) ? a.filter((x) => x !== k) : [...a, k]))}
              >
                <Brand name={k} />
                {APP_NAMES[k]}
              </button>
            ))}
          </div>
        </div>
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
                onClick={() =>
                  setMemoryFrom((previous) =>
                    previous.includes(botId) ? previous.filter((b) => b !== botId) : [...previous, botId],
                  )
                }
              >
                {botId}
              </button>
            ))}
          </div>
        </details>
        {error ? <p className="err">{error}</p> : null}
        <div className="sheetacts">
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <Bubble type="submit" className="btn pri press" disabled={!id || busy}>
            {id ? `Create ${id}` : "Create"}
          </Bubble>
        </div>
      </Pane>
    </>
  );
}

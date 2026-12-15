import { modelOptions } from "@chitti/core/modelSettings.logic";
import type { Bot, ModelSettings } from "@chitti/core/protocol";
import { ChevronRight, SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import { client, useChitti } from "../../lib/store";

export function Models({ bot }: { bot: Bot }) {
  const { state, status } = useChitti();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { choices, custom, projectNote } = modelOptions(state, bot);
  const disabled = busy || status !== "online";
  const save = async (models: ModelSettings) => {
    setBusy(true);
    const receipt = await client.send({ type: "bot.update", botId: bot.id, patch: { models } });
    setError(receipt.ok ? null : receipt.error);
    setBusy(false);
  };
  return (
    <div>
      <button type="button" className="access-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <SlidersHorizontal className="i" aria-hidden />
        <span className="grow">
          <b>Models</b>
          {custom ? "Custom preferences" : "Server defaults"}
        </span>
        <ChevronRight className="i s" aria-hidden />
      </button>
      {open && (
        <div className="access-list">
          <p>Changes apply to the next turn in chat and voice. Active work keeps its settings.</p>
          {choices.map((field) => (
            <div key={field.key}>
              {field.key === "computer" && <h4>Workers</h4>}
              <label className="model-choice">
                {field.label}
                <select
                  aria-label={field.label}
                  className="in"
                  disabled={disabled}
                  value={field.value}
                  onChange={(e) => save(field.change(e.target.value))}
                >
                  {field.options.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          ))}
          <p>Auto uses availability and usage. {projectNote}</p>
          {error && (
            <p className="err" role="alert">
              {error}
            </p>
          )}
          <button type="button" className="btn ghost" disabled={disabled || !custom} onClick={() => save({})}>
            Reset to defaults
          </button>
        </div>
      )}
    </div>
  );
}

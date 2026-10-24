import { BotId } from "@chitti/core/protocol";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { navigate } from "../../lib/router";
import { client } from "../../lib/store";
import { APP_NAMES, Brand } from "../../ui/Brand";

const PICKS = ["gmail", "drive", "chrome", "cal", "github", "notion"];

export function NewBotSheet({ onClose }: { onClose: () => void }) {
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
    const receipt = await client.send({ type: "bot.create", id, about, apps });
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
      <form className="sheet" onSubmit={submit} onKeyDown={(e) => e.key === "Escape" && onClose()} aria-label="New bot">
        <h3>New bot</h3>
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
        {error ? <p className="err">{error}</p> : null}
        <div className="sheetacts">
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn pri press" disabled={!id || busy}>
            {id ? `Create ${id}` : "Create"}
          </button>
        </div>
      </form>
    </>
  );
}

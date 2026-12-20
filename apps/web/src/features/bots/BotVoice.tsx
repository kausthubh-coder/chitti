import { botName } from "@chitti/core/bots.logic";
import type { Bot, VoiceSettings } from "@chitti/core/protocol";
import { checkVoiceDraft, PERSONA_MAX, VOICE_CHOICES, voiceSettingsOf } from "@chitti/core/voice.logic";
import { useId, useState } from "react";
import { client, useChitti } from "../../lib/store";
import { Bubble } from "../../ui/bubbles";
import "./voice.css";

export function BotVoice({ bot }: { bot: Bot }) {
  const { status } = useChitti();
  const saved = voiceSettingsOf(bot);
  const [draft, setDraft] = useState<VoiceSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const personaId = useId();
  const helpId = useId();
  const online = status === "online";
  const shown = draft ?? saved;
  const check = checkVoiceDraft(saved, shown);
  const name = botName(bot);
  const edit = (next: VoiceSettings) => {
    setDraft(next);
    setNote(null);
  };
  const save = async () => {
    if (!check.changed || check.error !== null || busy || !online) return;
    setBusy(true);
    try {
      const receipt = await client.send({
        type: "bot.update",
        botId: bot.id,
        patch: { voiceSettings: check.settings },
      });
      if (receipt.ok) {
        setDraft(null);
        setNote({ ok: true, text: "Saved. The next call and assistant session use it." });
      } else setNote({ ok: false, text: receipt.error });
    } catch {
      setNote({ ok: false, text: "Couldn't confirm the save. Check the voice again in a moment." });
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="sec bot-voice" aria-label="Voice">
      <h3>Voice</h3>
      <div className="panel vv-panel">
        <fieldset className="vv-voices">
          <legend>How {name} sounds</legend>
          <div className="vv-chips">
            {VOICE_CHOICES.map((choice) => (
              <label key={choice.value} className="vv-chip">
                <input
                  type="radio"
                  name={`voice-${bot.id}`}
                  value={choice.value}
                  checked={shown.voice === choice.value}
                  disabled={busy}
                  onChange={() => edit({ ...shown, voice: choice.value })}
                />
                <span>{choice.label}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="vv-persona">
          <label htmlFor={personaId}>Persona</label>
          <textarea
            id={personaId}
            className="in ta"
            rows={3}
            maxLength={PERSONA_MAX}
            value={shown.persona}
            disabled={busy}
            aria-describedby={helpId}
            placeholder="Warm and brief. Give the answer first, then one detail."
            onChange={(e) => edit({ ...shown, persona: e.target.value })}
          />
          <p id={helpId} className="vv-help">
            <span className="grow">
              Tone and pace on calls and in the assistant. It changes how {name} speaks, not what it can do.
            </span>
            <span className="vv-count">
              {shown.persona.length}/{PERSONA_MAX}
            </span>
          </p>
        </div>
      </div>
      {check.changed ? (
        <div className="acts">
          <Bubble type="button" className="btn pri" disabled={busy || !online || !!check.error} onClick={save}>
            {busy ? "Saving…" : "Save voice"}
          </Bubble>
          <button
            type="button"
            className="btn ghost"
            disabled={busy}
            onClick={() => {
              setDraft(null);
              setNote(null);
            }}
          >
            Cancel
          </button>
        </div>
      ) : null}
      {check.changed && check.error ? (
        <p className="err" role="alert">
          {check.error}
        </p>
      ) : check.changed && !online ? (
        <p className="meta">Reconnect to save.</p>
      ) : note ? (
        <p className={note.ok ? "meta" : "err"} role={note.ok ? "status" : "alert"}>
          {note.text}
        </p>
      ) : null}
    </section>
  );
}

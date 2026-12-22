import { CALL_SOUND, ELEVENLABS_KEY_SETUP, voiceRows } from "@chitti/core/callRunning.logic";
import type { CallKeyView } from "@chitti/core/protocol";
import { ExternalLink } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useRestView } from "../../lib/useRestView";
import { Bubble } from "../../ui/bubbles";
import { FormSheet } from "../connections/FormSheet";
import { postPrivate } from "../connections/useConnections";
import "./call.css";

function KeySheet({ onClose }: { onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const key = String(new FormData(form).get("key") ?? "");
    form.reset();
    setBusy(true);
    setError(null);
    const failed = await postPrivate("/api/calls/key", { key }, "Couldn't save the key. Try again.");
    setBusy(false);
    if (failed) setError(failed);
    else onClose();
  };
  return (
    <FormSheet title="ElevenLabs key" busy={busy} onClose={onClose} onSubmit={submit}>
      <ol className="op-steps">
        {ELEVENLABS_KEY_SETUP.steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <a className="btn op-open" href={ELEVENLABS_KEY_SETUP.url} target="_blank" rel="noreferrer">
        Open ElevenLabs
        <ExternalLink className="i s" />
      </a>
      <label className="fl">
        <span>API key</span>
        <input className="in" name="key" type="password" autoComplete="off" required maxLength={200} />
      </label>
      {error ? (
        <p className="err" role="alert">
          {error}
        </p>
      ) : null}
      <div className="signin-foot">
        <p>Kept in the Mac's keychain.</p>
        <Bubble type="submit" className="btn pri press" disabled={busy}>
          {busy ? "Checking…" : "Save"}
        </Bubble>
      </div>
    </FormSheet>
  );
}

export function CallKey() {
  const view = useRestView<CallKeyView>("callKey", "/api/calls/key").data;
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!view) return null;
  const forget = async () =>
    setError(await postPrivate("/api/calls/key/forget", {}, "Couldn't remove the key. Try again."));
  return (
    <section className="sec" aria-labelledby="calls-title">
      <h3 id="calls-title">Calls</h3>
      <div className="panel">
        {voiceRows(view).map(({ name, line, key }) => (
          <div className="prrow setting wide" key={name}>
            <div className="pr">
              <span className="grow">
                <b>{name}</b>
                <span>{line}</span>
                {key && error ? <span className="bad">{error}</span> : null}
              </span>
            </div>
            {key && view.saved ? (
              <Bubble type="button" className="btn" onClick={forget}>
                Remove
              </Bubble>
            ) : null}
            {key ? (
              <Bubble type="button" className="btn" onClick={() => setOpen(true)}>
                {view.saved ? "Replace key" : "Add key"}
              </Bubble>
            ) : null}
          </div>
        ))}
      </div>
      <p className="callsoundnote">{CALL_SOUND}</p>
      {open ? <KeySheet onClose={() => setOpen(false)} /> : null}
    </section>
  );
}

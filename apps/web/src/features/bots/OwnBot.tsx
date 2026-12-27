import { JOB_MAX } from "@chitti/core/protocol";
import type { Look } from "@chitti/core/readyBots.logic";
import { type Ref, useState } from "react";
import { BlobFace } from "../../ui/Avatar";
import { LookPicker } from "./LookPicker";

export type Own = { name: string; job: string; look: Look };

export function OwnBot({
  own,
  shown,
  taken,
  field,
  onChange,
}: {
  own: Own;
  shown: boolean;
  taken: string | null;
  field: Ref<HTMLInputElement>;
  onChange: (own: Own) => void;
}) {
  const [picking, setPicking] = useState(false);
  const { name, job, look } = own;
  return (
    <section className={shown ? "own on" : "own"}>
      <BlobFace {...look} face={name.trim() ? "hello" : "thinking"} size={112} playful={shown} />
      <div inert={!shown}>
        <button
          type="button"
          className="quietbtn"
          aria-expanded={picking}
          onClick={() => setPicking((picking) => !picking)}
        >
          {picking ? "Done" : "Change look"}
        </button>
        {picking ? <LookPicker look={look} onPick={(look) => onChange({ ...own, look })} /> : null}
      </div>
      <input
        ref={field}
        className="namein"
        aria-label="Name"
        placeholder="Name your bot"
        value={name}
        maxLength={24}
        autoComplete="off"
        spellCheck={false}
        tabIndex={shown ? 0 : -1}
        onChange={(event) => onChange({ ...own, name: event.target.value })}
      />
      {taken ? <p className="bad">{taken}</p> : null}
      <div inert={!shown}>
        <div className="gcard">
          <label className="fieldrow">
            <span>What should it do?</span>
            <textarea
              className="writein"
              rows={3}
              value={job}
              maxLength={JOB_MAX}
              placeholder="Find cheap flights home for spring break. Ask before you book."
              onChange={(event) => onChange({ ...own, job: event.target.value })}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.metaKey || event.ctrlKey))
                  event.currentTarget.form?.requestSubmit();
              }}
            />
          </label>
        </div>
        <p className="ghelp">
          {job.trim() ? "You can change this later in its profile." : "Leave it empty and it asks you in the chat."}
        </p>
      </div>
    </section>
  );
}

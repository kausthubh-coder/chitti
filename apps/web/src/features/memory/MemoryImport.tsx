import {
  canUndoMemoryImport,
  type ImportGroup,
  type ImportRow,
  importPreview,
  importSummary,
} from "@chitti/core/memory.logic";
import {
  type AppState,
  MEMORY_IMPORT_BYTES,
  type MemoryImportDraft,
  type MemoryImportSaved,
  type MemoryImportSource,
} from "@chitti/core/protocol";
import { ArrowLeft, Check, ClipboardPaste, FileText, Lock, MessageSquareText, Undo2, X } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { navigate } from "../../lib/router";
import { client, useChitti, useNow } from "../../lib/store";
import { Bubble } from "../../ui/bubbles";
import "./memoryImport.css";

type Kind = MemoryImportSource["kind"];

const ASSISTANT_PROMPT = "List everything you remember about me, one fact per line.";
const QUIET = "If something's wrong later, tell the bot.";

const scopeColor = (color: string | null) => (color ? `var(--${color})` : "var(--ink3)");
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const kb = (bytes: number) => (bytes < 1024 ? `${bytes} B` : `${Math.ceil(bytes / 1024)} KB`);

function Top({ title, lead }: { title: string; lead: string }) {
  return (
    <div className="ph1 mi-top">
      <Bubble type="button" className="fab" aria-label="Back to Memory" onClick={() => navigate({ name: "memory" })}>
        <ArrowLeft className="i" />
      </Bubble>
      <h2>{title}</h2>
      <p>{lead}</p>
    </div>
  );
}

function Rows({ rows, color }: { rows: ImportRow[]; color?: string }) {
  return (
    <div>
      {rows.map((row) => (
        <div key={row.key} className={`fact mi-row${color ? "" : " nodot"}`}>
          {color ? <i className="dot" style={{ ["--c" as string]: color }} /> : <span />}
          <div>{row.text}</div>
          {row.notes.length ? <div className="src">{row.notes.join(" · ")}</div> : null}
        </div>
      ))}
    </div>
  );
}

function Group({ group }: { group: ImportGroup }) {
  return (
    <div className="sec">
      <h3 className="mi-gh">
        <b>
          <i className="dot" style={{ ["--c" as string]: scopeColor(group.color) }} />
          {group.name}
          <em>{group.rows.length}</em>
        </b>
      </h3>
      <Rows rows={group.rows} color={scopeColor(group.color)} />
    </div>
  );
}

function Foot({ children }: { children: ReactNode }) {
  return (
    <div className="mi-foot">
      <p className="mi-quiet">{QUIET}</p>
      <div className="mi-acts">{children}</div>
    </div>
  );
}

function PickSource({ phone }: { phone: boolean }) {
  const [kind, setKind] = useState<Kind>("assistant");
  const [text, setText] = useState("");
  const [file, setFile] = useState<{ name: string; size: number; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const body = kind === "file" ? (file?.text ?? "") : text;
  const label =
    kind === "file"
      ? file
        ? `Read ${file.name}`
        : "Read the file"
      : kind === "assistant"
        ? "Read its answer"
        : "Read pasted text";

  const choose = async (picked: File | undefined) => {
    if (!picked) return;
    if (picked.size > MEMORY_IMPORT_BYTES) {
      setError("Choose a file up to 1 MB.");
      return;
    }
    setError(null);
    setFile({ name: picked.name, size: picked.size, text: await picked.text() });
  };

  const read = async () => {
    if (!body.trim() || busy) return;
    setBusy(true);
    setError(null);
    const receipt = await client.send({
      type: "memory.import.read",
      kind,
      text: body,
      ...(kind === "file" && file ? { name: file.name } : {}),
    });
    setBusy(false);
    if (!receipt.ok) {
      setError(receipt.error);
      return;
    }
    if (receipt.memoryImport?.status === "draft")
      navigate({ name: "memory", importId: receipt.memoryImport.importId }, true);
  };

  const option = (value: Kind, icon: ReactNode, title: string, line: string, open: ReactNode) => (
    <div className={`mi-src${kind === value ? " on" : ""}`}>
      <button
        type="button"
        aria-pressed={kind === value}
        className="mi-pick"
        onClick={() => {
          setKind(value);
          setError(null);
        }}
      >
        <span className="mi-ico">{icon}</span>
        <span>
          <b>{title}</b>
          <span>{line}</span>
        </span>
      </button>
      {kind === value ? <div className="mi-open">{open}</div> : null}
    </div>
  );

  return (
    <div className="page mi">
      <Top title="Import facts" lead="Chitti reads it and shows you every fact before anything is saved." />
      <div className="mi-srcs">
        {option(
          "assistant",
          <MessageSquareText className="i s" />,
          "From another assistant",
          "Ask it to list what it remembers about you, then paste its answer here.",
          <>
            <div className="mi-ask">
              <span>"{ASSISTANT_PROMPT}"</span>
              <button
                type="button"
                className="btn ghost"
                onClick={async () => {
                  await navigator.clipboard.writeText(ASSISTANT_PROMPT);
                  setCopied(true);
                }}
              >
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
            <textarea
              className="in"
              rows={phone ? 6 : 8}
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder="Paste its answer"
              aria-label="The other assistant's answer"
            />
          </>,
        )}
        {option(
          "file",
          <FileText className="i s" />,
          "A notes file",
          "Markdown or text, up to 1 MB.",
          file ? (
            <div className="mi-file">
              <FileText className="i s" />
              <span>
                {file.name} · {kb(file.size)}
              </span>
              <button type="button" className="btn ico" aria-label="Remove file" onClick={() => setFile(null)}>
                <X className="i s" />
              </button>
            </div>
          ) : (
            <>
              <input
                ref={picker}
                type="file"
                accept=".md,.markdown,.txt,.text,text/markdown,text/plain"
                hidden
                onChange={(event) => {
                  void choose(event.target.files?.[0]);
                  event.target.value = "";
                }}
              />
              <button type="button" className="btn" onClick={() => picker.current?.click()}>
                Choose a file
              </button>
            </>
          ),
        )}
        {option(
          "text",
          <ClipboardPaste className="i s" />,
          "Paste text",
          "An email, a doc, a list. Anything with facts in it.",
          <textarea
            className="in"
            rows={phone ? 6 : 8}
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder="Paste anything with facts about you"
            aria-label="Text to import"
          />,
        )}
      </div>
      <p className="mi-note">
        <Lock className="i s" />
        Codes, passwords and card numbers are left out. Facts go to Everyone or to the bot they're about.
      </p>
      {error ? (
        <p className="err" role="alert">
          {error}
        </p>
      ) : null}
      <div className="mi-foot">
        <Bubble type="button" className="btn pri mi-main" disabled={!body.trim() || busy} onClick={read}>
          {busy ? "Reading…" : label}
        </Bubble>
      </div>
    </div>
  );
}

function Preview({ state, draft, phone }: { state: AppState; draft: MemoryImportDraft; phone: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const preview = importPreview(state, draft);
  const save = async () => {
    setBusy(true);
    setError(null);
    const receipt = await client.send({ type: "memory.import.commit", importId: draft.id });
    setBusy(false);
    if (!receipt.ok) setError(receipt.error);
  };
  return (
    <div className="page mi">
      <Top
        title={
          preview.saving
            ? `${plural(preview.saving, "fact")} from ${draft.source.name}`
            : `Nothing new in ${draft.source.name}`
        }
        lead={`Nothing is saved yet. Finish here or on ${phone ? "the laptop" : "your phone"}.`}
      />
      {preview.groups.map((group) => (
        <Group key={group.scope} group={group} />
      ))}
      {preview.leftOut.length ? (
        <div className="sec">
          <h3 className="mi-gh">
            <b>
              Left out<em>{preview.leftOut.length}</em>
            </b>
          </h3>
          <Rows rows={preview.leftOut} />
        </div>
      ) : null}
      {error ? (
        <p className="err" role="alert">
          {error}
        </p>
      ) : null}
      <Foot>
        {preview.saving ? (
          <Bubble type="button" className="btn pri mi-main" disabled={busy} onClick={save}>
            {busy ? "Saving…" : `Save ${plural(preview.saving, "fact")}`}
          </Bubble>
        ) : (
          <Bubble type="button" className="btn mi-main" onClick={() => navigate({ name: "memory" })}>
            Back to Memory
          </Bubble>
        )}
      </Foot>
    </div>
  );
}

function Saved({
  state,
  saved,
  onUndone,
}: {
  state: AppState;
  saved: MemoryImportSaved;
  onUndone: (name: string | null) => void;
}) {
  const now = useNow();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const summary = importSummary(state, saved);
  const undo = async () => {
    setBusy(true);
    setError(null);
    onUndone(saved.source.name);
    const receipt = await client.send({ type: "memory.import.undo", importId: saved.id });
    setBusy(false);
    if (receipt.ok) return;
    onUndone(null);
    setError(receipt.error);
  };
  return (
    <div className="page mi">
      <div className="ph1 mi-top">
        <Bubble type="button" className="fab" aria-label="Back to Memory" onClick={() => navigate({ name: "memory" })}>
          <ArrowLeft className="i" />
        </Bubble>
        <span className="mi-done" aria-hidden="true">
          <Check className="i" />
        </span>
        <h2>{summary.saved ? `Saved ${plural(summary.saved, "fact")}` : "Nothing was saved"}</h2>
        <p>
          {summary.saved
            ? `Each one says "imported from ${saved.source.name}". Bots see them on their next message.`
            : "Everything in it was left out."}
        </p>
      </div>
      {summary.scopes.length ? (
        <div className="sec">
          <div className="mi-bar" aria-hidden="true">
            {summary.scopes.map((scope) => (
              <i key={scope.scope} style={{ flexGrow: scope.count, background: scopeColor(scope.color) }} />
            ))}
          </div>
          <div>
            {summary.scopes.map((scope) => (
              <div key={scope.scope} className="mi-count">
                <i className="dot" style={{ ["--c" as string]: scopeColor(scope.color) }} />
                <span>{scope.name}</span>
                <b>{scope.count}</b>
              </div>
            ))}
          </div>
        </div>
      ) : null}
      {summary.replaced.length ? (
        <div className="sec">
          <h3 className="mi-gh">
            <b>
              Replaced<em>{summary.replaced.length}</em>
            </b>
          </h3>
          <Rows rows={summary.replaced} />
        </div>
      ) : null}
      {summary.leftOut.length ? (
        <div className="sec">
          <h3 className="mi-gh">
            <b>
              Not saved<em>{summary.leftOut.length}</em>
            </b>
          </h3>
          <Rows rows={summary.leftOut} />
        </div>
      ) : null}
      {error ? (
        <p className="err" role="alert">
          {error}
        </p>
      ) : null}
      <Foot>
        {canUndoMemoryImport(state, saved, now) ? (
          <Bubble type="button" className="btn" disabled={busy} onClick={undo}>
            <Undo2 className="i s" />
            {busy ? "Undoing…" : "Undo import"}
          </Bubble>
        ) : null}
        <Bubble type="button" className="btn pri mi-main" onClick={() => navigate({ name: "memory" })}>
          Open Memory
        </Bubble>
      </Foot>
    </div>
  );
}

export function MemoryImport({ importId, phone }: { importId: string; phone: boolean }) {
  const { state } = useChitti();
  const [undone, setUndone] = useState<string | null>(null);
  if (importId === "new") return <PickSource phone={phone} />;
  const entry = state.imports?.[importId];
  if (entry?.status === "draft") return <Preview state={state} draft={entry} phone={phone} />;
  if (entry?.status === "saved") return <Saved state={state} saved={entry} onUndone={setUndone} />;
  return (
    <div className="page mi">
      <Top
        title={undone ? "Import undone" : "This import is gone"}
        lead={
          undone
            ? `Nothing from ${undone} is in memory now.`
            : "It was undone, or it sat for three days and expired. Start a new one from Memory."
        }
      />
      <div className="mi-foot">
        <Bubble type="button" className="btn pri mi-main" onClick={() => navigate({ name: "memory" })}>
          Open Memory
        </Bubble>
      </div>
    </div>
  );
}

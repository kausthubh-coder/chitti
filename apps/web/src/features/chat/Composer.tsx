import { quoteOf, type Talk } from "@chitti/core/chat.logic";
import { ArrowUp, Mic, Paperclip, Plus, Square, X } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { client } from "../../lib/store";

type Recognition = {
  start(): void;
  stop(): void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  interimResults: boolean;
  continuous: boolean;
};

const Speech =
  (
    globalThis as unknown as {
      webkitSpeechRecognition?: new () => Recognition;
      SpeechRecognition?: new () => Recognition;
    }
  ).SpeechRecognition ??
  (globalThis as unknown as { webkitSpeechRecognition?: new () => Recognition }).webkitSpeechRecognition;

const drafts = new Map<string, string>();

export function Composer({
  botId,
  working,
  replying,
  onCancelReply,
}: {
  botId: string;
  working: boolean;
  replying: Talk | null;
  onCancelReply: () => void;
}) {
  const [text, setText] = useState(() => drafts.get(botId) ?? "");
  const [listening, setListening] = useState(false);
  const [menu, setMenu] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const recognition = useRef<Recognition | null>(null);

  const resize = () => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  };

  useEffect(() => {
    if (matchMedia("(pointer: fine)").matches) area.current?.focus();
  }, []);

  useEffect(() => {
    if (replying) area.current?.focus();
  }, [replying]);

  const update = (value: string) => {
    setText(value);
    drafts.set(botId, value);
    requestAnimationFrame(resize);
  };

  const send = () => {
    const value = text.trim();
    if (!value) return;
    update("");
    client.send({ type: "chat.send", botId, text: value, ...(replying ? { replyTo: replying.id } : {}) });
    onCancelReply();
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
    if (e.key === "Escape" && replying) onCancelReply();
  };

  const dictate = () => {
    if (!Speech) return;
    if (listening) {
      recognition.current?.stop();
      return;
    }
    const r = new Speech();
    r.interimResults = true;
    r.continuous = false;
    const start = text ? `${text} ` : "";
    r.onresult = (e) => update(start + Array.from(e.results, (res) => res[0]?.transcript ?? "").join(""));
    r.onend = () => setListening(false);
    recognition.current = r;
    setListening(true);
    r.start();
  };

  const upload = async (files: FileList | null) => {
    setMenu(false);
    const f = files?.[0];
    if (!f) return;
    setNote(`Uploading ${f.name}…`);
    const res = await fetch(`/api/bots/${botId}/files?name=${encodeURIComponent(f.name)}`, { method: "POST", body: f });
    if (!res.ok) {
      setNote(`Couldn't upload ${f.name}.`);
      return;
    }
    const { path } = (await res.json()) as { path: string };
    setNote(null);
    update(`${text ? `${text}\n` : ""}I put ${f.name} in your folder at ${path}.`);
    area.current?.focus();
  };

  const showSend = text.trim().length > 0;
  return (
    <div className="comp">
      {note ? <p className="compnote">{note}</p> : null}
      {replying ? (
        <div className="replyrow">
          <div className="replybar">
            <div className="grow">
              <b>Replying to {replying.kind === "user" ? "yourself" : botId}</b>
              <span>{quoteOf(replying).text}</span>
            </div>
            <button type="button" className="x" onClick={onCancelReply} aria-label="Cancel reply">
              <X className="i s" />
            </button>
          </div>
        </div>
      ) : null}
      <div className="row">
        <div className="plus">
          <button
            type="button"
            className="fab"
            aria-label="Add"
            aria-expanded={menu}
            onClick={() => setMenu((m) => !m)}
          >
            <Plus className="i" />
          </button>
          {menu ? (
            <div className="menu plusmenu">
              <button type="button" className="mi" onClick={() => file.current?.click()}>
                <Paperclip className="i s" />
                <span className="grow">
                  Attach a file<span>It goes in {botId}'s folder</span>
                </span>
              </button>
            </div>
          ) : null}
          <input ref={file} type="file" hidden onChange={(e) => upload(e.target.files)} />
        </div>
        <div className="field">
          <textarea
            ref={area}
            rows={1}
            value={text}
            placeholder={`Ask ${botId}`}
            aria-label={`Message ${botId}`}
            onChange={(e) => update(e.target.value)}
            onKeyDown={onKey}
          />
          {showSend ? (
            <button type="button" className="mic send" onClick={send} aria-label="Send">
              <ArrowUp className="i s" />
            </button>
          ) : working ? (
            <button
              type="button"
              className="mic"
              onClick={() => client.send({ type: "turn.stop", botId })}
              aria-label={`Stop ${botId}`}
              title="Stop"
            >
              <Square className="i s" fill="currentColor" />
            </button>
          ) : Speech ? (
            <button
              type="button"
              className={`mic${listening ? " on" : ""}`}
              onClick={dictate}
              aria-label={listening ? "Stop dictation" : "Dictate"}
            >
              <Mic className="i s" />
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

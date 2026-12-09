import { type Talk, talkText } from "@chitti/core/chat.logic";
import type { Attachment } from "@chitti/core/protocol";
import { skillQuery } from "@chitti/core/skillMenu.logic";
import { ArrowUp, FileText, Mic, Paperclip, Plus, Square, X } from "lucide-react";
import { type ClipboardEvent, type KeyboardEvent, type Ref, useEffect, useLayoutEffect, useRef, useState } from "react";
import { client } from "../../lib/store";
import { Bubble, Film, Grow } from "../../ui/bubbles";
import { SkillMenu, useSkillOptions } from "./SkillMenu";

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

type Pending = Attachment & { name: string; preview: string | null };
const pendingDrafts = new Map<string, Pending[]>();

const pastedName = (file: File, index: number) => {
  const ext = file.type.split("/")[1]?.replace("jpeg", "jpg") ?? "png";
  const d = new Date();
  const two = (n: number) => String(n).padStart(2, "0");
  const stamp = `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
  return `screenshot-${stamp}${index ? `-${index + 1}` : ""}.${ext}`;
};

export function Composer({
  ref,
  botId,
  name,
  working,
  replying,
  onCancelReply,
}: {
  ref: Ref<HTMLDivElement>;
  botId: string;
  name: string;
  working: boolean;
  replying: Talk | null;
  onCancelReply: () => void;
}) {
  const [text, setText] = useState(() => drafts.get(botId) ?? "");
  const [listening, setListening] = useState(false);
  const [menu, setMenu] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending[]>(() => pendingDrafts.get(botId) ?? []);
  const [activeSkill, setActiveSkill] = useState(0);
  const [skillsDismissed, setSkillsDismissed] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const plusRef = useRef<HTMLButtonElement>(null);
  const skillPrefix = skillsDismissed === text ? null : skillQuery(text);
  const suggestions = useSkillOptions(botId, skillPrefix);
  const skillMenuOpen = suggestions.length > 0;
  const skillMenuId = `skills-${botId}`;
  const pickSkill = (skill: string) => {
    update(`/${skill} `);
    area.current?.focus();
  };
  useEffect(() => {
    if (!menu) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setMenu(false);
      plusRef.current?.focus();
    };
    const onPointer = (e: PointerEvent) => {
      if (!(e.target as Element).closest(".mpanel, .plus")) setMenu(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [menu]);
  const file = useRef<HTMLInputElement>(null);
  const recognition = useRef<Recognition | null>(null);

  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = text ? `${Math.min(el.scrollHeight, 200)}px` : "";
  }, [text]);

  useEffect(() => {
    if (matchMedia("(pointer: fine)").matches) area.current?.focus();
  }, []);

  useEffect(() => {
    if (replying) area.current?.focus();
  }, [replying]);

  const update = (value: string) => {
    setText(value);
    setActiveSkill(0);
    drafts.set(botId, value);
  };

  const keep = (next: Pending[]) => {
    setPending(next);
    pendingDrafts.set(botId, next);
  };

  const send = () => {
    const value = text.trim();
    if (!value && !pending.length) return;
    update("");
    keep([]);
    client.send({
      type: "chat.send",
      botId,
      text: value,
      ...(pending.length ? { attachments: pending.map(({ path }) => ({ path })) } : {}),
      ...(replying ? { replyTo: replying.id } : {}),
    });
    onCancelReply();
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (skillMenuOpen && !e.nativeEvent.isComposing) {
      const last = suggestions.length - 1;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        setActiveSkill((i) => (e.key === "ArrowDown" ? (i >= last ? 0 : i + 1) : i <= 0 ? last : i - 1));
        return;
      }
      if ((e.key === "Tab" || e.key === "Enter") && !e.shiftKey) {
        const picked = suggestions[Math.min(activeSkill, last)];
        if (picked && (e.key === "Tab" || `/${picked.name}` !== text)) {
          e.preventDefault();
          pickSkill(picked.name);
          return;
        }
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setSkillsDismissed(text);
        return;
      }
    }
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

  const upload = async (files: { file: File; name: string }[]) => {
    setMenu(false);
    if (!files.length) return;
    setNote(files.length === 1 ? `Uploading ${files[0]!.name}…` : `Uploading ${files.length} files…`);
    const added: Pending[] = [];
    for (const { file, name } of files) {
      const res = await fetch(`/api/bots/${botId}/files?name=${encodeURIComponent(name)}`, {
        method: "POST",
        headers: { "x-chitti": "1" },
        body: file,
      }).catch(() => null);
      if (!res?.ok) {
        setNote(`Couldn't upload ${name}.`);
        keep([...(pendingDrafts.get(botId) ?? []), ...added]);
        return;
      }
      const { path } = (await res.json()) as { path: string };
      added.push({ path, name, preview: file.type.startsWith("image/") ? URL.createObjectURL(file) : null });
    }
    setNote(null);
    keep([...(pendingDrafts.get(botId) ?? []), ...added]);
    area.current?.focus();
  };

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const images = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith("image/"));
    if (!images.length) return;
    e.preventDefault();
    upload(
      images.map((file, i) => ({
        file,
        name: file.name && file.name !== "image.png" ? file.name : pastedName(file, i),
      })),
    );
  };

  const showSend = text.trim().length > 0 || pending.length > 0;
  return (
    <div className="comp" ref={ref}>
      {skillMenuOpen ? (
        <SkillMenu
          id={skillMenuId}
          options={suggestions}
          query={skillPrefix ?? ""}
          active={Math.min(activeSkill, suggestions.length - 1)}
          onHover={setActiveSkill}
          onPick={pickSkill}
        />
      ) : null}
      {note ? <p className="compnote">{note}</p> : null}
      {pending.length ? (
        <ul className="tray" aria-label="Attachments">
          {pending.map((a) => (
            <li key={a.path} className={a.preview ? "shot" : "doc"}>
              {a.preview ? <img src={a.preview} alt={a.name} /> : <FileText className="i s" />}
              {a.preview ? null : <span>{a.name}</span>}
              <button
                type="button"
                className="x"
                aria-label={`Remove ${a.name}`}
                onClick={() => keep(pending.filter((p) => p.path !== a.path))}
              >
                <X className="i s" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {replying ? (
        <div className={`replyto${replying.kind === "user" ? " me" : ""}`}>
          <p className={`msg${replying.kind === "user" ? " me" : ""}`}>
            <span>{talkText(replying)}</span>
          </p>
        </div>
      ) : null}
      <div className="row">
        <div className="plus">
          <Bubble
            ref={plusRef}
            type="button"
            className="fab"
            aria-label="Add"
            aria-expanded={menu}
            onClick={() => setMenu((m) => !m)}
          >
            <Plus className="i" />
          </Bubble>
          <Grow open={menu} from={plusRef} placement="top-start" gap={10} radius={22} className="mpanel">
            <button type="button" className="mi" onClick={() => file.current?.click()}>
              <Paperclip className="i s" />
              <span className="grow">
                Attach screenshots or files<span>{name} sees the images</span>
              </span>
            </button>
          </Grow>
          <input
            ref={file}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              upload(Array.from(e.target.files ?? [], (f) => ({ file: f, name: f.name })));
              e.target.value = "";
            }}
          />
        </div>
        <div className="field">
          <Film tone="field" />
          <textarea
            ref={area}
            rows={1}
            value={text}
            placeholder={replying ? "Reply" : `Ask ${name}`}
            aria-label={`Message ${name}`}
            aria-controls={skillMenuOpen ? skillMenuId : undefined}
            aria-autocomplete={skillMenuOpen ? "list" : undefined}
            aria-activedescendant={
              skillMenuOpen ? `${skillMenuId}-${Math.min(activeSkill, suggestions.length - 1)}` : undefined
            }
            onChange={(e) => update(e.target.value)}
            onKeyDown={onKey}
            onPaste={onPaste}
          />
          {showSend ? (
            <Bubble type="button" className="mic send" onClick={send} aria-label="Send">
              <ArrowUp className="i s" strokeWidth={2.5} />
            </Bubble>
          ) : working ? (
            <Bubble
              type="button"
              className="mic halt"
              onClick={() => client.send({ type: "turn.stop", botId })}
              aria-label={`Stop ${name}`}
              title="Stop"
            >
              <Square className="i s" fill="currentColor" />
            </Bubble>
          ) : Speech ? (
            <Bubble
              type="button"
              className={`mic${listening ? " on" : ""}`}
              onClick={dictate}
              aria-label={listening ? "Stop dictation" : "Dictate"}
            >
              <Mic className="i s" />
            </Bubble>
          ) : null}
        </div>
      </div>
    </div>
  );
}

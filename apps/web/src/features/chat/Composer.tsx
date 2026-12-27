import type { Bot } from "@chitti/core/protocol";
import { skillQuery } from "@chitti/core/skillMenu.logic";
import {
  ArrowUp,
  AudioLines,
  CircleAlert,
  LayoutPanelTop,
  Mic,
  Paperclip,
  PencilLine,
  Plus,
  Reply,
  Scan,
  X,
} from "lucide-react";
import {
  type ClipboardEvent,
  type KeyboardEvent,
  type Ref,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { delivery, useChitti, useNow } from "../../lib/store";
import { calls } from "../call/callSession";
import { AttachmentTray, Ring } from "./AttachmentTray";
import { attach } from "./attach";
import { type NamedFile, pastedFiles } from "./attach.logic";
import type { DraftStore } from "./drafts";
import { captureFrame, type ScreenFrame, ScreenPick } from "./ScreenPick";
import { SkillMenu, useSkillOptions } from "./SkillMenu";
import { VoiceRecorder } from "./VoiceRecorder";
import { canRecord, type Take } from "./voiceTake";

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

function Recording({ onStop }: { onStop: () => void }) {
  const [since] = useState(Date.now);
  const seconds = Math.max(0, Math.round((useNow(1000) - since) / 1000));
  return (
    <button type="button" className="rec" onClick={onStop} aria-label="Stop dictation">
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
    </button>
  );
}

export function Composer({
  ref,
  botId,
  skillTitles,
  name,
  draft,
  talking,
}: {
  ref: Ref<HTMLDivElement>;
  botId: string;
  skillTitles: Bot["skillTitles"];
  name: string;
  draft: DraftStore;
  talking: boolean;
}) {
  const {
    current: { text, files: pending, reply, part },
    notice: note,
    saved,
    uploads,
    queued,
  } = useSyncExternalStore(draft.subscribe, draft.read);
  const { status } = useChitti();
  const { sessionError } = useSyncExternalStore(delivery.subscribe, delivery.read);
  const replying = reply?.quote;
  const [frame, setFrame] = useState<ScreenFrame | null>(null);
  const capture = useRef<AbortController | null>(null);
  const [picking, setPicking] = useState(false);
  const [listening, setListening] = useState(false);
  const [recording, setRecording] = useState(false);
  const [menu, setMenu] = useState(false);
  const [activeSkill, setActiveSkill] = useState(0);
  const [skillsDismissed, setSkillsDismissed] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const plusRef = useRef<HTMLButtonElement>(null);
  const skillPrefix = skillsDismissed === text ? null : skillQuery(text);
  const suggestions = useSkillOptions(botId, skillPrefix, skillTitles);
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
      if (!(e.target as Element).closest(".plus")) setMenu(false);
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
    if (replying || part) area.current?.focus();
  }, [replying, part]);

  const update = (value: string) => {
    draft.edit({ text: value });
    setActiveSkill(0);
  };
  const stopDictation = useCallback(() => {
    const current = recognition.current;
    if (!current) return;
    recognition.current = null;
    current.onend = null;
    current.onresult = null;
    current.stop();
  }, []);
  useEffect(
    () => () => {
      capture.current?.abort();
      stopDictation();
    },
    [stopDictation],
  );

  const send = () => {
    if (picking) return;
    stopDictation();
    setListening(false);
    setActiveSkill(0);
    void delivery.send(botId, draft);
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
    if (e.key === "Enter" && e.repeat) {
      e.preventDefault();
      return;
    }
    if (skillMenuOpen) {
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
    if (e.key === "Enter" && !e.shiftKey && !e.altKey) {
      if (!(e.ctrlKey || e.metaKey) && window.matchMedia("(pointer: coarse) and (hover: none)").matches) return;
      e.preventDefault();
      send();
    }
    if (e.key === "Escape" && (replying || part)) {
      e.preventDefault();
      draft.edit({ reply: null, part: undefined });
    }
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
    let last = text;
    r.onresult = (e) => {
      if (recognition.current !== r || draft.read().current.text !== last) return;
      last = start + Array.from(e.results, (res) => res[0]?.transcript ?? "").join("");
      update(last);
    };
    r.onend = () => {
      recognition.current = null;
      setListening(false);
    };
    recognition.current = r;
    setListening(true);
    r.start();
  };

  const add = (files: NamedFile[]) => {
    setMenu(false);
    attach(botId, draft, files);
    area.current?.focus();
  };

  const sendVoice = (take: Take) => {
    setRecording(false);
    draft.notice("");
    delivery.sendVoice(botId, draft, take);
  };

  const pickScreen = async () => {
    setMenu(false);
    if (capture.current) return;
    const controller = new AbortController();
    capture.current = controller;
    setPicking(true);
    try {
      const next = await captureFrame(controller.signal);
      if (!controller.signal.aborted) setFrame(next);
    } catch {
      if (!controller.signal.aborted) draft.notice("Couldn't pick from your screen. Try again or attach a screenshot.");
    } finally {
      if (capture.current === controller) capture.current = null;
      if (!controller.signal.aborted) setPicking(false);
    }
  };

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = pastedFiles(Array.from(e.clipboardData.files), e.clipboardData.getData("text/plain"));
    if (!files.length) return;
    e.preventDefault();
    add(files);
  };
  const hasFiles = pending.length > 0 || uploads.length > 0;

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
      {frame ? (
        <ScreenPick
          frame={frame}
          bot={name}
          onClose={() => setFrame(null)}
          onAdd={(file, source) => {
            setFrame(null);
            add([{ file, name: file.name, source }]);
          }}
        />
      ) : null}
      <div className="crow">
        <div className="plus" hidden={recording}>
          <button
            ref={plusRef}
            type="button"
            className="rb"
            aria-label="Add"
            aria-expanded={menu}
            onClick={() => setMenu((m) => !m)}
          >
            <Plus className="i" />
          </button>
          {menu ? (
            <div className="cmenu">
              <button type="button" className="mi" onClick={() => file.current?.click()}>
                <Paperclip className="i s" />
                Photos and files
              </button>
              {typeof navigator.mediaDevices?.getDisplayMedia === "function" ? (
                <button type="button" className="mi" disabled={picking} onClick={pickScreen}>
                  <Scan className="i s" />
                  Part of your screen
                </button>
              ) : null}
              {Speech && !talking ? (
                <button
                  type="button"
                  className="mi"
                  onClick={() => {
                    setMenu(false);
                    dictate();
                  }}
                >
                  <Mic className="i s" />
                  Dictate
                </button>
              ) : null}
            </div>
          ) : null}
          <input
            ref={file}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              add(Array.from(e.target.files ?? [], (f) => ({ file: f, name: f.name })));
              e.target.value = "";
            }}
          />
        </div>
        {recording ? (
          <VoiceRecorder
            onSend={sendVoice}
            onClose={() => {
              setRecording(false);
              draft.notice("");
            }}
            onFail={(why) => {
              setRecording(false);
              draft.notice(why);
            }}
          />
        ) : null}
        <div className="fld" hidden={recording}>
          {replying ? (
            <p className="rp">
              <Reply className="i s" aria-hidden />
              <span className="ell">{replying.text}</span>
              <button type="button" aria-label="Remove quote" onClick={() => draft.edit({ reply: null })}>
                <X className="i s" />
              </button>
            </p>
          ) : null}
          {part ? (
            <p className="rp">
              <LayoutPanelTop className="i s" aria-hidden />
              <span className="ell">{part.name}</span>
              <button type="button" aria-label={`Remove ${part.name}`} onClick={() => draft.edit({ part: undefined })}>
                <X className="i s" />
              </button>
            </p>
          ) : null}
          {hasFiles ? <AttachmentTray botId={botId} draft={draft} files={pending} uploads={uploads} /> : null}
          {sessionError && status === "online" ? (
            <div className="compnote" role="status">
              <CircleAlert className="i s" aria-hidden />
              <span className="ell">Can't check saved messages on this device.</span>
              <button type="button" onClick={() => void delivery.connect()}>
                Check again
              </button>
            </div>
          ) : null}
          {note ? (
            <div className="compnote" role="status">
              <CircleAlert className="i s bad" aria-hidden />
              <span>{note}</span>
              <button type="button" aria-label="Dismiss notice" onClick={() => draft.notice("")}>
                <X className="i s" />
              </button>
            </div>
          ) : null}
          {saved.length ? (
            <div className="compnote">
              <PencilLine className="i s" aria-hidden />
              <span className="ell">
                {saved.length === 1 ? "Saved draft" : `${saved.length} saved drafts`}:{" "}
                {saved[0]!.text || saved[0]!.files[0]?.name || "Reply"}
              </span>
              <button
                type="button"
                disabled={uploads.length > 0}
                onClick={() => {
                  draft.review();
                  area.current?.focus();
                }}
              >
                Review
              </button>
              <button type="button" aria-label="Discard saved draft" onClick={() => draft.discard()}>
                <X className="i s" />
              </button>
            </div>
          ) : null}
          <textarea
            ref={area}
            rows={1}
            value={text}
            placeholder={`Message ${name}`}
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
          {listening ? (
            <Recording onStop={dictate} />
          ) : (
            <span className="cend">
              {canRecord() && !talking && !text.trim() && !hasFiles ? (
                <button
                  type="button"
                  className="mic"
                  onClick={() => {
                    setMenu(false);
                    setRecording(true);
                  }}
                  aria-label="Record a voice message"
                  title="Voice message"
                >
                  <Mic className="i" />
                </button>
              ) : null}
              {queued ? (
                <button
                  type="button"
                  className="snd"
                  onClick={draft.dontSendYet}
                  aria-label="Don't send yet"
                  title="Sends as soon as your files are attached. Press to hold it."
                >
                  <Ring part={null} />
                  <X className="i s" strokeWidth={2.5} />
                </button>
              ) : text.trim() || hasFiles ? (
                <button type="button" className="snd" disabled={picking} onClick={send} aria-label="Send">
                  <ArrowUp className="i s" strokeWidth={2.5} />
                </button>
              ) : talking ? null : (
                <button
                  type="button"
                  className="snd"
                  onClick={() => calls.start(botId)}
                  aria-label={`Call ${name}`}
                  title={`Talk to ${name}`}
                >
                  <AudioLines className="i s" strokeWidth={2.25} />
                </button>
              )}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

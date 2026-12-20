import { type Bot, HUMAN } from "@chitti/core/protocol";
import { skillQuery } from "@chitti/core/skillMenu.logic";
import { AppWindow, ArrowUp, FileText, Mic, Paperclip, Plus, Scan, Search, Square, X } from "lucide-react";
import {
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { client, delivery, useChitti } from "../../lib/store";
import { Bubble, Film, Grow } from "../../ui/bubbles";
import type { DraftStore, Pending } from "./drafts";
import { captureFrame, type ScreenFrame, ScreenPick } from "./ScreenPick";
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

const pastedName = (file: File, index: number) => {
  const ext = file.type.split("/")[1]?.replace("jpeg", "jpg") ?? "png";
  const d = new Date();
  const two = (n: number) => String(n).padStart(2, "0");
  const stamp = `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
  return `screenshot-${stamp}${index ? `-${index + 1}` : ""}.${ext}`;
};

const deliveryLabel = {
  sending: "Sending",
  checking: "Checking delivery",
  rejected: "Send failed",
  missing: "Unconfirmed",
  unknown: "Delivery unknown",
};

export function Composer({
  ref,
  botId,
  skillTitles,
  name,
  working,
  draft,
  callBar,
  activityBar,
  onFind,
}: {
  ref: Ref<HTMLDivElement>;
  botId: string;
  skillTitles: Bot["skillTitles"];
  name: string;
  working: boolean;
  draft: DraftStore;
  callBar: ReactNode;
  activityBar?: ReactNode;
  onFind?: (() => void) | undefined;
}) {
  const {
    current: { text, files: pending, reply },
    notice: note,
    saved,
    uploading,
    sending,
    waiting,
  } = useSyncExternalStore(draft.subscribe, draft.read);
  const { status, state } = useChitti();
  const { rows, sessionError } = useSyncExternalStore(delivery.subscribe, delivery.read);
  const recoveries = rows.filter(
    (row) =>
      row.message.botId === botId &&
      row.message.createdAt === state.bots[botId]?.bot.createdAt &&
      row.message.createdSeq === state.bots[botId]?.createdSeq,
  );
  const recovered = recoveries[0];
  const count = status === "online" ? waiting : sending;
  const replying = reply?.quote;
  const [frame, setFrame] = useState<ScreenFrame | null>(null);
  const capture = useRef<AbortController | null>(null);
  const [picking, setPicking] = useState(false);
  const [listening, setListening] = useState(false);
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
    if (uploading || picking) return;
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
    if (e.key === "Escape" && replying) draft.edit({ reply: null });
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

  const upload = async (files: { file: File; name: string; source?: string }[]) => {
    setMenu(false);
    if (!files.length || draft.read().uploading) return;
    if (draft.read().current.files.length + files.length > 10) {
      draft.notice("A message can have up to 10 attachments.");
      return;
    }
    await draft.upload(
      files.length === 1 ? `Attaching ${files[0]!.name}…` : `Attaching ${files.length} files…`,
      async () => {
        const added: Pending[] = [];
        for (const { file, name, source } of files) {
          try {
            const res = await fetch(`/api/bots/${botId}/files?name=${encodeURIComponent(name)}`, {
              method: "POST",
              headers: { "x-chitti": "1" },
              body: file,
            });
            if (!res.ok) throw Error();
            const { path } = (await res.json()) as { path: string };
            added.push({
              path,
              name,
              source,
              preview: file.type.startsWith("image/") ? URL.createObjectURL(file) : null,
            });
          } catch {
            if (added.length) draft.edit({ files: [...draft.read().current.files, ...added] });
            throw new Error(`Couldn’t attach ${name}. Try again.`);
          }
        }
        return added;
      },
    );
    area.current?.focus();
  };

  const pickScreen = async () => {
    setMenu(false);
    if (capture.current || uploading) return;
    const controller = new AbortController();
    capture.current = controller;
    setPicking(true);
    try {
      const next = await captureFrame(controller.signal);
      if (!controller.signal.aborted) setFrame(next);
    } catch {
      if (!controller.signal.aborted) draft.notice("Couldn’t pick from your screen. Try again or attach a screenshot.");
    } finally {
      if (capture.current === controller) capture.current = null;
      if (!controller.signal.aborted) setPicking(false);
    }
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
      {callBar}
      {activityBar}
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
      {count > 0 ? (
        <div className="compnote delivery-feedback" role="status">
          {status === "online" ? "Waiting for confirmation" : "Waiting to reconnect"} · {count}{" "}
          {count === 1 ? "message" : "messages"}.
        </div>
      ) : null}
      {sessionError && !recovered && status === "online" ? (
        <div className="compnote saved-draft" role="status">
          Can’t check saved messages on this device.
          <button type="button" onClick={() => void delivery.connect()}>
            Check again
          </button>
        </div>
      ) : null}
      {recovered ? (
        <div className="compnote saved-draft recovery" role="status">
          <span title={recovered.error || recovered.message.draft.text}>
            {recoveries.length > 1 ? `1 of ${recoveries.length} · ` : ""}
            {deliveryLabel[recovered.status]} · {recovered.message.draft.text || recovered.message.draft.files[0]?.name}
          </span>
          {recovered.status === "rejected" ? (
            <button
              type="button"
              disabled={uploading}
              onClick={() => {
                delivery.review(recovered, draft);
                area.current?.focus();
              }}
            >
              Review
            </button>
          ) : (
            <button
              type="button"
              disabled={status !== "online" || recovered.status === "checking" || recovered.status === "sending"}
              onClick={() => void delivery.check(recovered)}
            >
              {recovered.status === "missing" ? "Retry" : "Check"}
            </button>
          )}
          <button type="button" aria-label="Discard recovery" onClick={() => delivery.discard(recovered)}>
            <X className="i s" />
          </button>
        </div>
      ) : null}
      {note ? (
        <div className="compnote" role="status">
          {note}
          {!uploading ? (
            <button type="button" aria-label="Dismiss notice" onClick={() => draft.notice("")}>
              <X className="i s" />
            </button>
          ) : null}
        </div>
      ) : null}
      {saved.length ? (
        <div className="compnote saved-draft">
          <span>
            {saved.length === 1 ? "Saved draft" : `${saved.length} saved drafts`} ·{" "}
            {saved[0]!.text || saved[0]!.files[0]?.name || "Reply"}
          </span>
          <button
            type="button"
            disabled={uploading}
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
      {frame ? (
        <ScreenPick
          frame={frame}
          bot={name}
          onClose={() => setFrame(null)}
          onAdd={(file, source) => {
            setFrame(null);
            void upload([{ file, name: file.name, source }]);
          }}
        />
      ) : null}
      {pending.length ? (
        <ul className="tray" aria-label="Attachments">
          {pending.map((a) => (
            <li key={a.path} className={a.source ? "shot screen-shot" : a.preview ? "shot" : "doc"}>
              {a.preview ? <img src={a.preview} alt={a.name} /> : <FileText className="i s" />}
              {a.source ? (
                <span className="pick-source" title={a.source}>
                  <AppWindow className="i s" />
                  {a.source}
                </span>
              ) : a.preview ? null : (
                <span>{a.name}</span>
              )}
              <button type="button" className="x" aria-label={`Remove ${a.name}`} onClick={() => draft.remove(a)}>
                <X className="i s" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {replying ? (
        <div className={`replyto${replying.from === HUMAN ? " me" : ""}`}>
          <p className={`msg${replying.from === HUMAN ? " me" : ""}`}>
            <span>{replying.text}</span>
            <button type="button" aria-label="Remove quote" onClick={() => draft.edit({ reply: null })}>
              <X className="i s" />
            </button>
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
            {typeof navigator.mediaDevices?.getDisplayMedia === "function" ? (
              <button type="button" className="mi" disabled={picking || uploading} onClick={pickScreen}>
                <Scan className="i s" />
                <span className="grow">
                  Point and chat<span>Pick part of a window for {name}</span>
                </span>
              </button>
            ) : null}
            <button type="button" className="mi" disabled={uploading} onClick={() => file.current?.click()}>
              <Paperclip className="i s" />
              <span className="grow">
                Attach screenshots or files<span>{name} sees the images</span>
              </span>
            </button>
            {onFind ? (
              <button
                className="mi"
                type="button"
                onClick={() => {
                  setMenu(false);
                  onFind();
                }}
              >
                <Search className="i s" />
                <span className="grow">Find in chat</span>
              </button>
            ) : null}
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
            <Bubble type="button" className="mic send" disabled={uploading || picking} onClick={send} aria-label="Send">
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

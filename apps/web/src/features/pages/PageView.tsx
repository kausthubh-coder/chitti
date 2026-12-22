import { avatarFace } from "@chitti/core/avatar.logic";
import { botName } from "@chitti/core/bots.logic";
import { doingSince, pageStatus } from "@chitti/core/livePages.logic";
import type { BotState, LivePageState, PagePart } from "@chitti/core/protocol";
import { ChevronLeft, Ellipsis, Globe, GlobeLock, Link, RefreshCw, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { navigate } from "../../lib/router";
import { useChitti, useNow } from "../../lib/store";
import { useSave } from "../../lib/useSave";
import { Avatar } from "../../ui/Avatar";
import { Alert } from "../../ui/kit";
import { onCall, useCallSession } from "../call/useCall";
import { Composer } from "../chat/Composer";
import { draftFor } from "../chat/drafts";
import { LiveFrame } from "./LiveFrame";
import "./pages.css";

export function PageView({ botId, pageId, phone }: { botId: string; pageId: string; phone: boolean }) {
  const { state } = useChitti();
  const s = state.bots[botId];
  const page = state.pages?.[pageId];
  const close = () => navigate({ name: "bot", botId });
  return (
    <section
      className={`${phone ? "pscreen " : ""}liveview`}
      aria-label={page?.title ?? "Page"}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented) close();
      }}
    >
      {phone ? <div className="sbar-space" /> : null}
      {s && page?.botId === botId ? (
        <OpenPage s={s} page={page} phone={phone} onClose={close} />
      ) : (
        <>
          <Bar phone={phone} onClose={close} />
          <p className="ev">This page was removed.</p>
        </>
      )}
    </section>
  );
}

function Bar({ phone, onClose, children }: { phone: boolean; onClose: () => void; children?: React.ReactNode }) {
  return (
    <header className="livebar">
      {phone ? (
        <button type="button" className="rb" onClick={onClose} aria-label="Back to the chat">
          <ChevronLeft className="i" />
        </button>
      ) : null}
      <span className="grow" />
      {children}
      {phone ? null : (
        <button type="button" className="rb" onClick={onClose} aria-label="Close the page" title="Close">
          <X className="i" />
        </button>
      )}
    </header>
  );
}

function OpenPage({
  s,
  page,
  phone,
  onClose,
}: {
  s: BotState;
  page: LivePageState;
  phone: boolean;
  onClose: () => void;
}) {
  const draft = draftFor(s.bot);
  const call = useCallSession();
  const { current } = useSyncExternalStore(draft.subscribe, draft.read);
  const status = pageStatus(page, useNow(60_000));
  const [shown, setShown] = useState(page.version);
  const top = useRef(0);
  const scroll = useCallback(() => top.current, []);
  const onScroll = useCallback((y: number) => {
    top.current = y;
  }, []);
  const onPick = useCallback(
    (part: Omit<PagePart, "pageId"> | null) => draft.edit({ part: part ? { ...part, pageId: page.id } : undefined }),
    [draft, page.id],
  );
  useEffect(
    () => () => {
      if (draft.read().current.part?.pageId === page.id) draft.edit({ part: undefined });
    },
    [draft, page.id],
  );
  const versions = shown === page.version ? [shown] : [shown, page.version];
  return (
    <>
      <Bar phone={phone} onClose={onClose}>
        {page.share ? (
          <span className="livepublic">
            <Globe className="i s" aria-hidden />
            Public
          </span>
        ) : null}
        <PageMenu page={page} onGone={onClose} onAsked={() => phone && onClose()} />
      </Bar>
      <div className="liveframes">
        {versions.map((version) => (
          <LiveFrame
            key={version}
            pageId={page.id}
            version={version}
            title={page.title}
            status={status}
            shown={version === shown}
            picked={current.part?.pageId === page.id}
            scroll={scroll}
            onScroll={onScroll}
            onReady={() => setShown(version)}
            onPick={onPick}
          />
        ))}
      </div>
      {phone ? (
        <div className="liveask">
          <Doing s={s} />
          <Composer
            ref={null}
            botId={s.bot.id}
            skillTitles={s.bot.skillTitles}
            name={botName(s.bot)}
            draft={draft}
            talking={onCall(call) && call.botId === s.bot.id}
          />
        </div>
      ) : null}
    </>
  );
}

function Doing({ s }: { s: BotState }) {
  const [since] = useState(Date.now);
  const line = doingSince(s, since);
  return line ? (
    <p className="livedoing" role="status">
      <Avatar bot={s.bot} face={avatarFace(s)} size={24} />
      <span className="ell">{line}</span>
    </p>
  ) : null;
}

async function askToShare(pageId: string): Promise<string | null> {
  try {
    const response = await fetch(`/api/pages/${pageId}/share`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-chitti": "1" },
      body: "{}",
    });
    const { error } = (await response.json()) as { error?: string };
    return error ?? null;
  } catch {
    return "Couldn't reach Chitti. Try again.";
  }
}

function PageMenu({ page, onGone, onAsked }: { page: LivePageState; onGone: () => void; onAsked: () => void }) {
  const { state } = useChitti();
  const { off, busy, problem, setProblem, save } = useSave();
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [unshared, setUnshared] = useState<string | null>(null);
  const menu = useRef<HTMLDivElement>(null);
  const routine = page.routineId ? state.routines[page.routineId] : undefined;
  const { share } = page;
  const askForShare = async () => {
    setOpen(false);
    setSharing(true);
    const error = await askToShare(page.id);
    setSharing(false);
    if (error) setUnshared(error);
    else onAsked();
  };
  useEffect(() => {
    if (!open) return;
    const away = (event: Event) => {
      if (!(event.target instanceof Node) || !menu.current?.contains(event.target)) setOpen(false);
    };
    const inPage = () => setOpen(false);
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    addEventListener("blur", inPage);
    document.addEventListener("keydown", closeOnEscape, true);
    return () => {
      document.removeEventListener("pointerdown", away);
      removeEventListener("blur", inPage);
      document.removeEventListener("keydown", closeOnEscape, true);
    };
  }, [open]);
  return (
    <div className="livemenu" ref={menu}>
      <button
        type="button"
        className="rb"
        disabled={sharing}
        aria-label={sharing ? "Making the copy to share" : "Page options"}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {sharing ? <RefreshCw className="i spin" /> : <Ellipsis className="i" />}
      </button>
      {open ? (
        <div className="cmenu">
          {routine ? (
            <button
              type="button"
              className="mi"
              disabled={off || Boolean(page.updating)}
              onClick={() => {
                setOpen(false);
                void save({ type: "routine.run", routineId: routine.id });
              }}
            >
              <RefreshCw className="i s" />
              Update now
            </button>
          ) : null}
          {share ? (
            <button
              type="button"
              className="mi"
              onClick={() => {
                setOpen(false);
                navigator.clipboard.writeText(share.url).catch(() => window.open(share.url, "_blank", "noreferrer"));
              }}
            >
              <Link className="i s" />
              Copy public link
            </button>
          ) : null}
          <button type="button" className="mi" disabled={off} onClick={askForShare}>
            <Globe className="i s" />
            {share ? "Share a new copy" : "Share publicly"}
          </button>
          {share ? (
            <button
              type="button"
              className="mi"
              disabled={off}
              onClick={() => {
                setOpen(false);
                void save({ type: "page.unshare", pageId: page.id });
              }}
            >
              <GlobeLock className="i s" />
              Stop sharing
            </button>
          ) : null}
          <button
            type="button"
            className="mi"
            onClick={() => {
              setOpen(false);
              setRemoving(true);
            }}
          >
            <Trash2 className="i s" />
            Remove page
          </button>
        </div>
      ) : null}
      {unshared ? (
        <Alert
          title="This page wasn't shared"
          act="Try again"
          onClose={() => setUnshared(null)}
          onAct={() => {
            setUnshared(null);
            void askForShare();
          }}
        >
          {unshared}
        </Alert>
      ) : null}
      {removing ? (
        <Alert
          title={`Remove “${page.title}”?`}
          act="Remove"
          danger
          busy={busy}
          problem={problem}
          onClose={() => {
            setRemoving(false);
            setProblem(null);
          }}
          onAct={async () => {
            if (await save({ type: "page.remove", pageId: page.id })) onGone();
          }}
        >
          {routine ? "It stops updating too. " : ""}
          {share ? "Its public link stops working. " : ""}The files stay in the bot's folder, so you can ask for it
          again.
        </Alert>
      ) : null}
    </div>
  );
}

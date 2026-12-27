import {
  nameProblem,
  needsLine,
  newBotCommand,
  ownLook,
  type ReadyBot,
  readyBots,
  swipedBots,
} from "@chitti/core/readyBots.logic";
import { ChevronLeft, X } from "lucide-react";
import { type FormEvent, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { navigate } from "../../lib/router";
import { useChitti } from "../../lib/store";
import { useSave } from "../../lib/useSave";
import { BlobFace } from "../../ui/Avatar";
import { Problem, Spinner } from "../../ui/kit";
import { type Own, OwnBot } from "./OwnBot";
import { ReadyList } from "./ReadyList";
import "./newBot.css";

export function NewBot({ phone, first, onClose }: { phone: boolean; first: boolean; onClose: () => void }) {
  const { state } = useChitti();
  const { off, problem, setProblem, save } = useSave();
  const [all] = useState(() => readyBots(state));
  const [swiped] = useState(() => swipedBots(state));
  const [own, setOwn] = useState<Own>(() => ({ name: "", job: "", look: ownLook(state) }));
  const [at, setAt] = useState(0);
  const [seeAll, setSeeAll] = useState(false);
  const [made, setMade] = useState<string | null>(null);
  const reel = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const picked = swiped[at];
  const writing = !picked;
  const listing = phone ? seeAll : !writing;
  const taken = own.name.trim() ? nameProblem(state, own.name) : null;
  const waiting = made !== null;
  const unready = writing && (!own.name.trim() || taken !== null);
  const arrived = made !== null && state.bots[made] !== undefined;
  useLayoutEffect(() => {
    if (!arrived || made === null) return;
    onClose();
    navigate({ name: "bot", botId: made });
  }, [arrived, made, onClose]);
  useLayoutEffect(() => {
    if (!phone || listing) return;
    const page = reel.current?.querySelector<HTMLElement>(".on");
    if (page) reel.current?.scrollTo({ left: page.offsetLeft });
  }, [phone, listing]);
  const show = (index: number, still = matchMedia("(prefers-reduced-motion: reduce)").matches) => {
    if (!reel.current) return;
    reel.current.scrollTo({ left: index * reel.current.clientWidth, behavior: still ? "auto" : "smooth" });
    if (index === swiped.length) field.current?.focus({ preventScroll: true });
  };
  const open = (index: number) => {
    if (phone && !listing) return show(index);
    flushSync(() => {
      setSeeAll(false);
      setAt(index);
      setProblem(null);
    });
    if (index === swiped.length) field.current?.focus({ preventScroll: true });
  };
  const settle = () => {
    if (!reel.current) return;
    const near = Math.round(reel.current.scrollLeft / reel.current.clientWidth);
    if (near === at) return;
    setAt(near);
    setProblem(null);
  };
  const create = async (bot: ReadyBot | null) => {
    if (waiting || off) return;
    const command = newBotCommand(state, bot ? { name: bot.id, job: bot.job, look: bot.look } : own);
    setMade(command.id);
    if (!(await save(command))) setMade(null);
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (listing) event.currentTarget.querySelector<HTMLElement>(".readybots button, .noready button")?.focus();
    else if (!unready) void create(picked ?? null);
  };
  const ownBot = (
    <OwnBot
      own={own}
      shown={writing}
      taken={taken}
      field={field}
      onChange={(next) => {
        setOwn(next);
        if (!writing) show(swiped.length, true);
        setProblem(null);
      }}
    />
  );
  return (
    <>
      {phone && !first ? <div className="scrim" onClick={onClose} aria-hidden="true" /> : null}
      <form
        className={`newbot kpage${phone ? (first ? " pscreen" : " pulled") : " col"}`}
        aria-label="New bot"
        onSubmit={submit}
        onKeyDown={(event) => {
          if (event.key === "Escape" && !first) onClose();
          if (!phone || listing || (event.target as HTMLElement).closest("input,textarea")) return;
          if (event.key === "ArrowRight") show(Math.min(at + 1, swiped.length));
          if (event.key === "ArrowLeft") show(Math.max(at - 1, 0));
        }}
      >
        <header>
          {phone && listing ? (
            <button type="button" className="kround" aria-label="Back" onClick={() => open(at)}>
              <ChevronLeft className="i" />
            </button>
          ) : first ? null : (
            <button type="button" className="kround" aria-label="Close" onClick={onClose}>
              <X className="i" />
            </button>
          )}
          <h1 className={first ? undefined : "small"}>{first ? "Who do you want first?" : "New bot"}</h1>
        </header>
        {listing ? (
          <ReadyList
            bots={all}
            making={made}
            off={off}
            typeFirst={!phone}
            onPick={create}
            onOwn={(job) => {
              if (job) setOwn({ ...own, job });
              open(swiped.length);
            }}
          />
        ) : phone ? (
          <div className="reel" ref={reel} onScroll={settle}>
            {swiped.map((bot, index) => (
              <section key={bot.id} className={index === at ? "on" : undefined}>
                <BlobFace {...bot.look} face={index === at ? "hello" : "resting"} size={188} playful={index === at} />
                <h2>{bot.id}</h2>
                <p>{bot.line}</p>
                <small>{needsLine(bot)}</small>
              </section>
            ))}
            {ownBot}
          </div>
        ) : (
          <div className="scroll">{ownBot}</div>
        )}
        <footer>
          <Problem>{problem}</Problem>
          {phone && !listing ? (
            <div className="dots" aria-hidden="true">
              {[...swiped, null].map((bot, index) => (
                <i key={bot?.id ?? "own"} className={index === at ? "on" : undefined} />
              ))}
            </div>
          ) : null}
          {listing ? (
            <button type="button" className="kbig quiet" disabled={waiting} onClick={() => open(swiped.length)}>
              Make your own
            </button>
          ) : (
            <button type="submit" className="kbig" disabled={waiting || off || unready}>
              {waiting ? (
                <>
                  <Spinner />
                  Creating
                </>
              ) : writing ? (
                "Create"
              ) : (
                "Start chat"
              )}
            </button>
          )}
          {listing || !swiped.length ? null : writing ? (
            <button type="button" className="quietbtn" disabled={waiting} onClick={() => open(0)}>
              See the ready-made ones
            </button>
          ) : (
            <div className="duo">
              <button type="button" className="quietbtn" disabled={waiting} onClick={() => setSeeAll(true)}>
                See all
              </button>
              <button type="button" className="quietbtn" disabled={waiting} onClick={() => open(swiped.length)}>
                Make your own
              </button>
            </div>
          )}
        </footer>
      </form>
    </>
  );
}

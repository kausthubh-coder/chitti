import { nameProblem, newBotCommand, ownLook, readyBots } from "@chitti/core/readyBots.logic";
import { X } from "lucide-react";
import { type FormEvent, useLayoutEffect, useRef, useState } from "react";
import { navigate } from "../../lib/router";
import { useChitti } from "../../lib/store";
import { useSave } from "../../lib/useSave";
import { BlobFace } from "../../ui/Avatar";
import { Problem, Spinner } from "../../ui/kit";
import { LookPicker } from "./LookPicker";
import "./newBot.css";

export function NewBot({ phone, first, onClose }: { phone: boolean; first: boolean; onClose: () => void }) {
  const { state } = useChitti();
  const { off, busy, problem, setProblem, save } = useSave();
  const [ready] = useState(() => readyBots(state));
  const [look, setLook] = useState(() => ownLook(state));
  const [name, setName] = useState("");
  const [at, setAt] = useState(0);
  const [made, setMade] = useState<string | null>(null);
  const reel = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const picked = ready[at];
  const own = !picked;
  const taken = own && name.trim() ? nameProblem(state, name) : null;
  const waiting = busy || made !== null;
  const arrived = made !== null && state.bots[made] !== undefined;
  useLayoutEffect(() => {
    if (!arrived || made === null) return;
    onClose();
    navigate({ name: "bot", botId: made });
  }, [arrived, made, onClose]);
  const pages = () => [...(reel.current?.children ?? [])] as HTMLElement[];
  const middle = (page: HTMLElement) => page.offsetLeft + page.offsetWidth / 2;
  const show = (index: number, still = matchMedia("(prefers-reduced-motion: reduce)").matches) => {
    const page = pages()[index];
    if (!page || !reel.current) return;
    reel.current.scrollTo({ left: middle(page) - reel.current.clientWidth / 2, behavior: still ? "auto" : "smooth" });
    if (index === ready.length) field.current?.focus({ preventScroll: true });
  };
  const settle = () => {
    if (!reel.current) return;
    const centre = reel.current.scrollLeft + reel.current.clientWidth / 2;
    const all = pages();
    const near = all.reduce(
      (best, page, index) => (Math.abs(middle(page) - centre) < Math.abs(middle(all[best]!) - centre) ? index : best),
      0,
    );
    if (near === at) return;
    setAt(near);
    setProblem(null);
  };
  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (waiting || off || (own && (!name.trim() || taken))) return;
    const command = newBotCommand(
      state,
      picked ? { name: picked.id, job: picked.job, look: picked.look } : { name, job: "", look },
    );
    if (await save(command)) setMade(command.id);
  };
  return (
    <>
      {phone && !first ? <div className="scrim" onClick={onClose} aria-hidden="true" /> : null}
      <form
        className={`newbot kpage${phone ? (first ? " pscreen" : " pulled") : " col"}`}
        aria-label="New bot"
        onSubmit={create}
        onKeyDown={(event) => {
          if (event.key === "Escape" && !first) onClose();
          if (event.target === field.current) return;
          if (event.key === "ArrowRight") show(Math.min(at + 1, ready.length));
          if (event.key === "ArrowLeft") show(Math.max(at - 1, 0));
        }}
      >
        <header>
          {first ? (
            <h1>Who do you want first?</h1>
          ) : (
            <>
              <button type="button" className="kround" aria-label="Close" onClick={onClose}>
                <X className="i" />
              </button>
              <h1 className="small">New bot</h1>
            </>
          )}
        </header>
        <div className="reel" ref={reel} onScroll={settle}>
          {ready.map((bot, index) => (
            <section key={bot.id} className={index === at ? "on" : undefined}>
              <BlobFace {...bot.look} face={index === at ? "hello" : "resting"} size={188} playful={index === at} />
              <h2>{bot.id}</h2>
              <p>{bot.line}</p>
              {index === at ? null : <Peek name={bot.id} onShow={() => show(index)} />}
            </section>
          ))}
          <section className={own ? "own on" : "own"}>
            <BlobFace {...look} face={name.trim() ? "hello" : "thinking"} size={132} playful={own} />
            <input
              ref={field}
              className="namein"
              aria-label="Name"
              placeholder="Name your bot"
              value={name}
              maxLength={24}
              autoComplete="off"
              spellCheck={false}
              tabIndex={own ? 0 : -1}
              onChange={(event) => {
                setName(event.target.value);
                if (!own) show(ready.length, true);
                setProblem(null);
              }}
            />
            <p>{taken ? <span className="bad">{taken}</span> : "Give it a name. It asks you the rest."}</p>
            <div inert={!own}>
              <LookPicker look={look} onPick={setLook} />
            </div>
            {own ? null : <Peek name="your own" onShow={() => show(ready.length)} />}
          </section>
        </div>
        <footer>
          <Problem>{problem}</Problem>
          <div className="dots" aria-hidden="true">
            {[...ready, null].map((bot, index) => (
              <i key={bot?.id ?? "own"} className={index === at ? "on" : undefined} />
            ))}
          </div>
          <button type="submit" className="kbig" disabled={waiting || off || (own && (!name.trim() || Boolean(taken)))}>
            {waiting ? (
              <>
                <Spinner />
                Creating
              </>
            ) : own ? (
              "Create"
            ) : (
              "Start chat"
            )}
          </button>
          {ready.length ? (
            <button type="button" className="quietbtn" disabled={waiting} onClick={() => show(own ? 0 : ready.length)}>
              {own ? "See the ready-made ones" : "Make your own"}
            </button>
          ) : null}
        </footer>
      </form>
    </>
  );
}

const Peek = ({ name, onShow }: { name: string; onShow: () => void }) => (
  <button type="button" className="sidepage" tabIndex={-1} aria-label={`Show ${name}`} onClick={onShow} />
);

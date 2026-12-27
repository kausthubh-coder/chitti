import { avatarFace } from "@chitti/core/avatar.logic";
import { botName, chatList, jobLine } from "@chitti/core/bots.logic";
import { timeLabel } from "@chitti/core/chat.logic";
import { type ChatHits, SearchResults as Found, type Routine, type SearchHit } from "@chitti/core/protocol";
import { scheduleOf } from "@chitti/core/routineView.logic";
import { describeTrigger } from "@chitti/core/schedule.logic";
import {
  bestAndRest,
  findRoutines,
  HIT_KINDS,
  hitLead,
  kindsFound,
  type Named,
  splitByName,
} from "@chitti/core/search.logic";
import type { BotRow } from "@chitti/core/state.logic";
import { CircleHelp, Clock, FileText, type LucideIcon, MessageCircle, Pause, Phone, Play, Plus } from "lucide-react";
import { Fragment, type MouseEvent, type ReactNode, useEffect, useMemo, useState } from "react";
import { flushSync } from "react-dom";
import { revealMessage } from "../../lib/reveal";
import { navigate } from "../../lib/router";
import { client, useChitti, useNow } from "../../lib/store";
import { useSave } from "../../lib/useSave";
import { Avatar } from "../../ui/Avatar";
import { Problem } from "../../ui/kit";
import { draftFor } from "../chat/drafts";
import { useDevices } from "../devices/DevicesPage";
import { triggerIcon } from "../routines/RoutinePage";
import { PLACES } from "../settings/pages";
import { rememberSearch, useSearches } from "./saved";

const TYPING_PAUSE_MS = 120;
const HITS_AT_FIRST = 3;
const FACES = 8;
const KIND_ICONS: Record<SearchHit["kind"], LucideIcon> = {
  message: MessageCircle,
  card: CircleHelp,
  file: FileText,
  call: Phone,
};

function useMessageMatches(query: string, scope: string | null) {
  const text = query.trimStart();
  const asked = new URLSearchParams({ q: text, ...(scope ? { bot: scope } : {}) }).toString();
  const [found, setFound] = useState<{ asked: string; matches: ChatHits[]; failed: boolean } | null>(null);
  const short = text.trim().length < 2;
  useEffect(() => {
    if (short) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/search?${asked}`, { signal: controller.signal })
        .then(async (response) => {
          if (!response.ok) throw new Error("search failed");
          setFound({ asked, matches: Found.parse(await response.json()), failed: false });
        })
        .catch(() => {
          if (!controller.signal.aborted) setFound({ asked, matches: [], failed: true });
        });
    }, TYPING_PAUSE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [asked, short]);
  if (short) return { matches: [], failed: false, pending: false };
  return {
    matches: found?.matches ?? [],
    failed: found?.asked === asked && found.failed,
    pending: found?.asked !== asked,
  };
}

function useRoutineMatches(query: string) {
  const { routines } = useChitti().state;
  const entries = useMemo(
    () =>
      Object.values(routines).map((routine) => ({
        key: routine.id,
        label: routine.title,
        words: `routine schedule ${routine.prompt}`,
        routine,
      })),
    [routines],
  );
  return useMemo(() => findRoutines(entries, query), [entries, query]);
}

const NEW_BOT: Named = { key: "new-bot", label: "New bot", words: "add create make another" };

const Words = ({ hit }: { hit: SearchHit }) =>
  hit.parts.map((part, at) => (part.hit ? <mark key={at}>{part.text}</mark> : part.text));

function Faces({ title, bots, onPick }: { title: string; bots: BotRow[]; onPick: (row: BotRow) => void }) {
  const { spot, pins, rest } = chatList(bots);
  return (
    <section aria-label={title}>
      <h2>{title}</h2>
      <div className="people">
        {[...(spot ? [spot] : []), ...pins, ...rest].slice(0, FACES).map((b) => (
          <button key={b.id} type="button" className="person" onClick={() => onPick(b)}>
            <Avatar bot={b.state.bot} face={avatarFace(b.state, b)} size={56} />
            <span className="ell">{botName(b.state.bot)}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

function RoutineActs({ routine, onRun }: { routine: Routine; onRun: () => void }) {
  const { problem, save } = useSave();
  return (
    <>
      {scheduleOf(routine) ? (
        <button
          type="button"
          className="hit"
          onClick={async () => {
            if (await save({ type: "routine.run", routineId: routine.id })) onRun();
          }}
        >
          <Play className="i s" />
          <span className="grow">Run {routine.title} now</span>
        </button>
      ) : null}
      <button
        type="button"
        className="hit"
        onClick={() => save({ type: "routine.update", routineId: routine.id, patch: { enabled: !routine.enabled } })}
      >
        {routine.enabled ? <Pause className="i s" /> : <Play className="i s" />}
        <span className="grow">
          {routine.enabled ? "Pause" : "Turn on"} {routine.title}
        </span>
      </button>
      <Problem>{problem}</Problem>
    </>
  );
}

export function SearchResults({
  query,
  scope,
  bots,
  onQuery,
  onScope,
  onNewBot,
  onRoutine,
  onDone,
}: {
  query: string;
  scope: string | null;
  bots: BotRow[];
  onQuery: (query: string) => void;
  onScope: (botId: string | null) => void;
  onNewBot: () => void;
  onRoutine: (routine: Routine) => void;
  onDone: () => void;
}) {
  const now = useNow();
  const recent = useSearches();
  const { matches, failed, pending } = useMessageMatches(query, scope);
  const routines = useRoutineMatches(query);
  const host = useDevices().data?.host ?? "";
  const [picked, setPicked] = useState<SearchHit["kind"] | null>(null);
  const [wide, setWide] = useState<string | null>(null);
  const text = query.trim();
  if (!text)
    return (
      <div className="results">
        {scope ? null : <Faces title="Look in one chat" bots={bots} onPick={(b) => onScope(b.id)} />}
        {recent.length ? (
          <section aria-label="Recent searches">
            <h2>Recent</h2>
            {recent.map((words) => (
              <button key={words} type="button" className="hit again" onClick={() => onQuery(words)}>
                <Clock className="i s" />
                <span className="ell">{words}</span>
              </button>
            ))}
          </section>
        ) : null}
      </div>
    );

  const bot = (id: string) => bots.find((b) => b.id === id)?.state.bot;
  const kinds = kindsFound(matches);
  const kind = picked && kinds.some(([found]) => found === picked) ? picked : null;
  const { best, groups } = bestAndRest(matches, kind);
  const chats: (Named & { row: BotRow })[] = bots.map((b) => ({
    key: b.id,
    label: botName(b.state.bot),
    words: `${b.id} ${botName(b.state.bot)} ${jobLine(b.state.bot.job)}`,
    row: b,
  }));
  const places = PLACES.map((place) => ({
    ...place,
    key: place.label,
    words: place.name === "devices" ? `${place.words} ${host}` : place.words,
  }));
  const none = { named: [], rest: [] };
  const everywhere = !scope && !kind;
  const foundChats = everywhere ? splitByName(chats, query) : none;
  const foundPlaces = everywhere ? splitByName(places, query) : none;
  const foundRoutines = everywhere ? routines : none;
  const foundNew = everywhere ? splitByName([NEW_BOT], query) : none;
  const named = scope ? undefined : bots.find((b) => text.toLowerCase().startsWith(`${b.id} `));
  const empty =
    [foundChats, foundPlaces, foundRoutines, foundNew].every((found) => !found.named.length && !found.rest.length) &&
    !matches.length &&
    !pending;
  const open = (botId: string, hit: SearchHit) => {
    rememberSearch(text);
    if (hit.kind === "file") return navigate({ name: "bot", botId, page: hit.path });
    revealMessage(botId, hit.itemId);
    navigate({ name: "bot", botId });
  };
  const askInstead = ({ id, state }: BotRow) => {
    const draft = draftFor(state.bot);
    draft.edit({ text: [draft.read().current.text, text].filter(Boolean).join("\n") });
    onDone();
    navigate({ name: "bot", botId: id });
  };
  const bestBot = best && bot(best.botId);
  const row = (key: string, icon: ReactNode, title: string, line: string, run: () => void) => (
    <button key={key} type="button" className="hit named" onClick={run}>
      {icon}
      <span className="grow">
        <b className="ell">{title}</b>
        <span className="ell">{line}</span>
      </span>
    </button>
  );
  const chatRow = ({ row: b, label }: (typeof chats)[number]) =>
    row(b.id, <Avatar bot={b.state.bot} face={avatarFace(b.state, b)} size={44} />, label, b.line, () =>
      navigate({ name: "bot", botId: b.id }),
    );
  const placeRow = ({ key, label, name, icon: Icon, line }: (typeof places)[number]) => (
    <button key={key} type="button" className="hit" onClick={() => navigate({ name })}>
      <Icon className="i s" />
      <span className="grow">{label}</span>
      {line ? <small>{line}</small> : null}
    </button>
  );
  const newBotRow = ({ key, label }: Named) => (
    <button key={key} type="button" className="hit" onClick={onNewBot}>
      <Plus className="i s" />
      <span className="grow">{label}</span>
    </button>
  );
  const routineRow = ({ routine }: { routine: Routine }) => {
    const Icon = triggerIcon(routine.schedule);
    const owner = bots.find((b) => b.id === routine.botId);
    const line = [
      owner ? botName(owner.state.bot) : null,
      routine.enabled ? null : "Paused",
      describeTrigger(routine.schedule),
    ];
    return row(routine.id, <Icon className="i s" />, routine.title, line.filter(Boolean).join(" · "), () =>
      onRoutine(routine),
    );
  };
  const [routine, ...otherRoutines] = foundRoutines.named;
  const showAll = (botId: string) => (event: MouseEvent<HTMLButtonElement>) => {
    const last = event.currentTarget.previousElementSibling;
    flushSync(() => setWide(botId));
    (last?.nextElementSibling as HTMLElement | null)?.focus();
  };
  return (
    <div className="results">
      {kinds.length > 1 ? (
        <div className="chips">
          {[["All", null, null] as const, ...kinds.map(([k, count]) => [HIT_KINDS[k], k, count] as const)].map(
            ([label, value, count]) => (
              <button key={label} type="button" aria-pressed={kind === value} onClick={() => setPicked(value)}>
                {label} {count === null ? null : <i>{count}</i>}
              </button>
            ),
          )}
        </div>
      ) : null}
      {foundChats.named.map(chatRow)}
      {foundNew.named.map(newBotRow)}
      {foundPlaces.named.map(placeRow)}
      {routine ? (
        <Fragment key={routine.key}>
          {routineRow(routine)}
          <RoutineActs routine={routine.routine} onRun={() => onRoutine(routine.routine)} />
        </Fragment>
      ) : null}
      {otherRoutines.map(routineRow)}
      {foundChats.rest.map(chatRow)}
      {best && bestBot ? (
        <button type="button" className="hit best" onClick={() => open(best.botId, best.hit)}>
          <Avatar bot={bestBot} face="resting" size={44} />
          <span className="grow">
            <span className="hitline">
              <b className="ell">{botName(bestBot)}</b>
              <time>{timeLabel(best.hit.at, now)}</time>
            </span>
            <span className={`say${best.hit.mine ? " mine" : ""}`}>
              {best.hit.kind === "file" ? hitLead(best.hit) : null}
              <Words hit={best.hit} />
            </span>
          </span>
        </button>
      ) : null}
      {groups.map(({ botId, hits }) => {
        const from = bot(botId);
        if (!from) return null;
        const shown = wide === botId || scope ? hits : hits.slice(0, HITS_AT_FIRST);
        const name = botName(from);
        const title = best?.botId === botId ? `More in ${name}` : name;
        return (
          <section key={botId} className="found" aria-label={title}>
            <h2>
              <Avatar bot={from} face="resting" size={24} />
              {title}
            </h2>
            {shown.map((hit) => {
              const Icon = KIND_ICONS[hit.kind];
              return (
                <button
                  key={hit.kind === "file" ? hit.path : hit.itemId}
                  type="button"
                  className="hit"
                  onClick={() => open(botId, hit)}
                >
                  <Icon className="i s" aria-label={HIT_KINDS[hit.kind]} />
                  <span className="snip">
                    {hitLead(hit)}
                    <Words hit={hit} />
                  </span>
                  <time>{timeLabel(hit.at, now)}</time>
                </button>
              );
            })}
            {hits.length > shown.length ? (
              <button type="button" className="hit more" onClick={showAll(botId)}>
                {hits.length - shown.length} more in {name}
              </button>
            ) : null}
          </section>
        );
      })}
      {foundPlaces.rest.map(placeRow)}
      {foundRoutines.rest.map(routineRow)}
      {foundNew.rest.map(newBotRow)}
      {named
        ? row(
            "send",
            <Avatar bot={named.state.bot} face="resting" size={44} />,
            `Send to ${botName(named.state.bot)}`,
            text.slice(named.id.length + 1),
            () => {
              onDone();
              client.send({ type: "chat.send", botId: named.id, text: text.slice(named.id.length + 1) });
              navigate({ name: "bot", botId: named.id });
            },
          )
        : null}
      {failed ? (
        <p className="none" role="alert">
          Couldn’t search messages. Is the Mac reachable?
        </p>
      ) : empty ? (
        <>
          <p className="none" role="status">
            <b>Nothing about “{text}”</b>
          </p>
          <Faces title="Ask a bot instead" bots={bots} onPick={askInstead} />
        </>
      ) : null}
    </div>
  );
}

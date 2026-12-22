import { avatarFace } from "@chitti/core/avatar.logic";
import { botName, jobLine } from "@chitti/core/bots.logic";
import { timeLabel } from "@chitti/core/chat.logic";
import { type Bot, type ChatHits, SearchResults as Found, type SearchHit } from "@chitti/core/protocol";
import { findNamed, hitLead, type Named } from "@chitti/core/search.logic";
import { Settings } from "lucide-react";
import { Fragment, type ReactNode, useEffect, useState } from "react";
import type { useOrderedBots } from "../../lib/bots";
import { revealMessage } from "../../lib/reveal";
import { navigate } from "../../lib/router";
import { client, useChitti, useNow } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { PAGES } from "../settings/pages";

const TYPING_PAUSE_MS = 120;
const HITS_AT_FIRST = 3;

function useMessageMatches(query: string) {
  const [found, setFound] = useState<{ query: string; matches: ChatHits[]; failed: boolean } | null>(null);
  const text = query.trimStart();
  const short = text.trim().length < 2;
  useEffect(() => {
    if (short) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/search?q=${encodeURIComponent(text)}`, { signal: controller.signal })
        .then(async (response) => {
          if (!response.ok) throw new Error("search failed");
          setFound({ query: text, matches: Found.parse(await response.json()), failed: false });
        })
        .catch(() => {
          if (!controller.signal.aborted) setFound({ query: text, matches: [], failed: true });
        });
    }, TYPING_PAUSE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [text, short]);
  if (short) return { matches: [], failed: false, pending: false };
  return {
    matches: found?.matches ?? [],
    failed: found?.query === text && found.failed,
    pending: found?.query !== text,
  };
}

type Result = Named & { meta: string; icon: ReactNode; run: () => void };

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="found" aria-label={title}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}

function openHit(botId: string, hit: SearchHit) {
  if (hit.kind === "file") return navigate({ name: "bot", botId, page: hit.path });
  revealMessage(botId, hit.itemId);
  navigate({ name: "bot", botId });
}

function ChatHitRows({ bot, hits, now }: { bot: Bot; hits: SearchHit[]; now: number }) {
  const [all, setAll] = useState(false);
  const shown = all ? hits : hits.slice(0, HITS_AT_FIRST);
  return (
    <Fragment>
      {shown.map((hit, index) => {
        const time = <time>{timeLabel(hit.at, now)}</time>;
        const words = (
          <span className="snip">
            {hitLead(hit)}
            {hit.parts.map((part, at) => (part.hit ? <mark key={at}>{part.text}</mark> : part.text))}
          </span>
        );
        return (
          <button
            key={hit.kind === "file" ? hit.path : hit.itemId}
            type="button"
            className="hit"
            onClick={() => openHit(bot.id, hit)}
          >
            {index ? <i className="same" /> : <Avatar bot={bot} face="resting" size={40} dot={false} />}
            <span className="grow">
              {index ? null : (
                <span className="hitline">
                  <b>{botName(bot)}</b>
                  {time}
                </span>
              )}
              {words}
            </span>
            {index ? time : null}
          </button>
        );
      })}
      {hits.length > shown.length ? (
        <button type="button" className="hit" onClick={() => setAll(true)}>
          <i className="same" />
          <span className="snip">
            {hits.length - shown.length} more in {botName(bot)}
          </span>
        </button>
      ) : null}
    </Fragment>
  );
}

export function SearchResults({
  query,
  bots,
  onDone,
}: {
  query: string;
  bots: ReturnType<typeof useOrderedBots>;
  onDone: () => void;
}) {
  const { state } = useChitti();
  const now = useNow();
  const { matches, failed, pending } = useMessageMatches(query);
  const chats: Result[] = bots.map((b) => ({
    key: b.id,
    label: botName(b.state.bot),
    meta: b.line,
    words: `${b.id} ${botName(b.state.bot)} ${jobLine(b.state.bot.job)} ${b.line}`,
    icon: <Avatar bot={b.state.bot} face={avatarFace(b.state, b)} size={40} dot={false} />,
    run: () => navigate({ name: "bot", botId: b.id }),
  }));
  const places: Result[] = [
    {
      name: "settings",
      label: "Settings",
      words: "plugins accounts phone theme appearance dashboard t3",
      icon: Settings,
    } as const,
    ...PAGES,
  ].map((page) => ({
    key: page.name,
    label: page.label,
    meta: "",
    words: page.words,
    icon: <page.icon className="i" />,
    run: () => navigate({ name: page.name }),
  }));
  const foundChats = findNamed(chats, query);
  const foundPlaces = findNamed(places, query);
  const text = query.trim();
  const named = bots.find((b) => text.toLowerCase().startsWith(`${b.id} `));
  const empty = !foundChats.length && !foundPlaces.length && !matches.length && !pending;
  return (
    <div className="results">
      {foundChats.length ? (
        <Section title="Chats">
          {foundChats.map((result) => (
            <button key={result.key} type="button" className="hit" onClick={result.run}>
              {result.icon}
              <span className="grow">
                <b>{result.label}</b>
                <span className="ell">{result.meta}</span>
              </span>
            </button>
          ))}
        </Section>
      ) : null}
      {matches.length ? (
        <Section title="Messages">
          {matches.map(({ botId, hits }) => {
            const bot = state.bots[botId]?.bot;
            return bot ? <ChatHitRows key={`${botId} ${query}`} bot={bot} hits={hits} now={now} /> : null;
          })}
        </Section>
      ) : null}
      {foundPlaces.length ? (
        <Section title="Settings">
          {foundPlaces.map((result) => (
            <button key={result.key} type="button" className="hit place" onClick={result.run}>
              {result.icon}
              <b className="grow">{result.label}</b>
            </button>
          ))}
        </Section>
      ) : null}
      {named ? (
        <button
          type="button"
          className="hit"
          onClick={() => {
            onDone();
            client.send({ type: "chat.send", botId: named.id, text: text.slice(named.id.length + 1) });
            navigate({ name: "bot", botId: named.id });
          }}
        >
          <Avatar bot={named.state.bot} face="resting" size={40} dot={false} />
          <span className="grow">
            <b>Send to {botName(named.state.bot)}</b>
            <span className="ell">{text.slice(named.id.length + 1)}</span>
          </span>
        </button>
      ) : null}
      {failed ? (
        <p className="meta none" role="alert">
          Couldn’t search messages. Is the Mac reachable?
        </p>
      ) : empty ? (
        <p className="meta none" role="status">
          No results for “{text}”
        </p>
      ) : null}
    </div>
  );
}

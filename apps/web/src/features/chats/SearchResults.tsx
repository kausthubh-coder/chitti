import { avatarFace } from "@chitti/core/avatar.logic";
import { botName, jobLine } from "@chitti/core/bots.logic";
import { timeLabel } from "@chitti/core/chat.logic";
import { type MessageMatch, MessageMatches } from "@chitti/core/protocol";
import { type Rankable, rank } from "@chitti/core/rank.logic";
import { Settings } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import type { useOrderedBots } from "../../lib/bots";
import { revealMessage } from "../../lib/reveal";
import { navigate } from "../../lib/router";
import { client, useChitti, useNow } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { PAGES } from "../pages";

const TYPING_PAUSE_MS = 120;

function useMessageMatches(query: string) {
  const [found, setFound] = useState<{ query: string; matches: MessageMatch[]; failed: boolean } | null>(null);
  const text = query.trim();
  useEffect(() => {
    if (text.length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/search?q=${encodeURIComponent(text)}`, { signal: controller.signal })
        .then(async (response) => {
          if (!response.ok) throw new Error("search failed");
          setFound({ query: text, matches: MessageMatches.parse(await response.json()), failed: false });
        })
        .catch(() => {
          if (!controller.signal.aborted) setFound({ query: text, matches: [], failed: true });
        });
    }, TYPING_PAUSE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [text]);
  if (text.length < 2) return { matches: [], failed: false, pending: false };
  return {
    matches: found?.matches ?? [],
    failed: found?.query === text && found.failed,
    pending: found?.query !== text,
  };
}

type Result = Rankable & { icon: ReactNode; run: () => void };

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="found" aria-label={title}>
      <h2>{title}</h2>
      {children}
    </section>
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
    haystack: `${b.id} ${botName(b.state.bot)} ${jobLine(b.state.bot.job)} ${b.line}`,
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
    haystack: `${page.label} ${page.words}`,
    icon: <page.icon className="i" />,
    run: () => navigate({ name: page.name }),
  }));
  const foundChats = rank(chats, query);
  const foundPlaces = rank(places, query);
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
          {matches.map((match) => {
            const bot = state.bots[match.botId]?.bot;
            if (!bot) return null;
            return (
              <button
                key={match.itemId}
                type="button"
                className="hit"
                onClick={() => {
                  revealMessage(match.botId, match.itemId);
                  navigate({ name: "bot", botId: match.botId });
                }}
              >
                <Avatar bot={bot} face="resting" size={40} dot={false} />
                <span className="grow">
                  <span className="hitline">
                    <b>{botName(bot)}</b>
                    <time>{timeLabel(match.at, now)}</time>
                  </span>
                  <span className="snip">
                    {match.mine ? "You: " : ""}
                    {match.before}
                    <mark>{match.hit}</mark>
                    {match.after}
                  </span>
                </span>
              </button>
            );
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

import { useCallback, useEffect, useRef, useState } from "react";
import { BotProfile } from "./features/bots/BotProfile";
import { NewBot } from "./features/bots/NewBot";
import { CallLayer } from "./features/call/CallLayer";
import { ChatView } from "./features/chat/ChatView";
import { ChatList } from "./features/chats/ChatList";
import { FileView } from "./features/files/FileView";
import { ScreenBoundary } from "./features/screen/ScreenBoundary";
import { ScreenOnly } from "./features/screen/ScreenOnly";
import { ScreenOverlay } from "./features/screen/Viewer";
import { isSettings, Settings } from "./features/settings/SettingsPage";
import { ThreadView } from "./features/threads/ThreadView";
import { useOrderedBots } from "./lib/bots";
import { useChatBadge } from "./lib/read";
import { navigate, useRoute } from "./lib/router";
import { useChitti, useMedia } from "./lib/store";
import { AvatarOnline } from "./ui/Avatar";

export function App() {
  const route = useRoute();
  const { status } = useChitti();
  return (
    <AvatarOnline.Provider value={status !== "offline"}>
      {route.name === "screen" ? <ScreenOnly botId={route.botId} /> : <Main />}
    </AvatarOnline.Provider>
  );
}

function Main() {
  const route = useRoute();
  const phone = useMedia("(max-width: 700px)");
  const { state, status, hasState } = useChitti();
  const bots = useOrderedBots(state);
  useChatBadge(bots, hasState && status === "online");
  const [making, setMaking] = useState<"first" | "new" | null>(null);
  const [info, setInfo] = useState(false);
  const search = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "k") return;
      e.preventDefault();
      if (phone) navigate({ name: "home" });
      requestAnimationFrame(() => {
        search.current?.focus();
        search.current?.select();
      });
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [phone]);

  const firstBot = bots[0]?.id;
  useEffect(() => {
    if (!phone && route.name === "home" && firstBot) navigate({ name: "bot", botId: firstBot }, true);
  }, [phone, route.name, firstBot]);

  const openNew = useCallback(() => setMaking("new"), []);
  const closeNew = useCallback(() => setMaking(null), []);
  const toggleInfo = useCallback(() => setInfo((open) => !open), []);
  const closeInfo = useCallback(() => setInfo(false), []);
  const botId = route.name === "bot" ? route.botId : null;
  const waiting = bots.filter((b) => b.status === "need" && b.id !== botId).length;
  const lesson = route.name === "bot" && route.page ? <FileView botId={route.botId} path={route.page} /> : null;
  const thread =
    route.name === "bot" && route.thread ? (
      <ThreadView botId={route.botId} threadId={route.thread} phone={phone} />
    ) : null;
  const home = route.name === "home";
  if (home && hasState && !bots.length && !making) setMaking("first");
  if (!home && making === "first") setMaking(null);
  const away = botId !== null || isSettings(route);

  const main = botId ? (
    <div className="chat-under" inert={thread !== null || (phone && (info || making !== null))}>
      <ChatView key={botId} botId={botId} phone={phone} waiting={waiting} infoOpen={info} onInfo={toggleInfo} />
    </div>
  ) : isSettings(route) ? (
    <Settings route={route} phone={phone} />
  ) : null;
  const maker = making ? <NewBot phone={phone} first={making === "first"} onClose={closeNew} /> : null;

  return (
    <div className={`cx ${phone ? "phone" : `desk${botId && info && !making ? "" : " wide"}`}`}>
      <div className="list-under" inert={phone && (away || making !== null)}>
        <ChatList
          route={route}
          phone={phone}
          search={search}
          onNewBot={openNew}
          onDetails={(id) => {
            navigate({ name: "bot", botId: id });
            setInfo(true);
          }}
        />
      </div>
      {making && !phone ? maker : main}
      {botId && info && !(making && !phone) ? (
        <BotProfile key={`profile-${botId}`} botId={botId} phone={phone} onClose={closeInfo} />
      ) : null}
      {thread}
      {lesson}
      {phone ? maker : null}
      <ScreenBoundary>
        <ScreenOverlay phone={phone} />
      </ScreenBoundary>
      <CallLayer phone={phone} />
    </div>
  );
}

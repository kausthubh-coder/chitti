import type { Routine } from "@chitti/core/protocol";
import { useCallback, useEffect, useState } from "react";
import { BotProfile } from "./features/bots/BotProfile";
import { NewBot } from "./features/bots/NewBot";
import { CallLayer } from "./features/call/CallLayer";
import { ChatView } from "./features/chat/ChatView";
import { ChatList } from "./features/chats/ChatList";
import { FileView } from "./features/files/FileView";
import { NeedsYou } from "./features/pages/NeedsYou";
import { PageView } from "./features/pages/PageView";
import { ScreenBoundary } from "./features/screen/ScreenBoundary";
import { ScreenOnly } from "./features/screen/ScreenOnly";
import { ScreenOverlay } from "./features/screen/Viewer";
import { isSettings, Settings } from "./features/settings/SettingsPage";
import { ThreadView } from "./features/threads/ThreadView";
import { useOrderedBots } from "./lib/bots";
import { useChatBadge } from "./lib/read";
import { navigate, parse, useRoute } from "./lib/router";
import { useChitti, useMedia } from "./lib/store";
import { AvatarOnline } from "./ui/Avatar";
import { Offline } from "./ui/Offline";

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
  const [routine, setRoutine] = useState<string | null>(null);

  const firstBot = bots[0]?.id;
  useEffect(() => {
    if (!phone && route.name === "home" && firstBot) navigate({ name: "bot", botId: firstBot }, true);
  }, [phone, route.name, firstBot]);

  const openNew = useCallback(() => setMaking("new"), []);
  const closeNew = useCallback(() => setMaking(null), []);
  const toggleInfo = useCallback(() => {
    const at = parse(location.pathname);
    if (at.name !== "bot" || !at.live) return setInfo((open) => !open);
    navigate({ name: "bot", botId: at.botId });
    setInfo(true);
  }, []);
  const openRoutine = useCallback(({ id, botId }: Routine) => {
    setMaking(null);
    setInfo(true);
    setRoutine(id);
    navigate({ name: "bot", botId });
  }, []);
  const routineShown = useCallback(() => setRoutine(null), []);
  const closeInfo = useCallback(() => setInfo(false), []);
  const botId = route.name === "bot" ? route.botId : null;
  const waiting = bots.filter((b) => b.status === "need" && b.id !== botId).length;
  const lesson = route.name === "bot" && route.page ? <FileView botId={route.botId} path={route.page} /> : null;
  const thread =
    route.name === "bot" && route.thread ? (
      <ThreadView botId={route.botId} threadId={route.thread} phone={phone} />
    ) : null;
  const live =
    route.name === "bot" && route.live ? (
      <PageView key={route.live} botId={route.botId} pageId={route.live} phone={phone} />
    ) : null;
  const home = route.name === "home";
  if (home && hasState && !bots.length && !making) setMaking("first");
  if (!home && making === "first") setMaking(null);
  const away = botId !== null || route.name === "needs" || isSettings(route);
  const profile = botId !== null && info && (phone || !live) && !(making && !phone);

  const main = botId ? (
    !hasState && !state.bots[botId] ? (
      <div className={phone ? "pscreen" : "col"}>
        <header className="hd">{phone ? <Offline /> : null}</header>
      </div>
    ) : (
      <div
        className="chat-under"
        inert={thread !== null || (phone && live !== null) || (phone && (info || making !== null))}
      >
        <ChatView key={botId} botId={botId} phone={phone} waiting={waiting} infoOpen={profile} onInfo={toggleInfo} />
      </div>
    )
  ) : route.name === "needs" ? (
    <NeedsYou phone={phone} />
  ) : isSettings(route) ? (
    <Settings route={route} phone={phone} />
  ) : null;
  const maker = making ? <NewBot phone={phone} first={making === "first"} onClose={closeNew} /> : null;

  return (
    <div className={`cx ${phone ? "phone" : `desk${live && !making ? " paged" : profile ? "" : " wide"}`}`}>
      <div className="list-under" inert={phone && (away || making !== null)}>
        <ChatList route={route} phone={phone} onNewBot={openNew} onRoutine={openRoutine} />
      </div>
      {making && !phone ? maker : main}
      {botId && profile ? (
        <BotProfile
          key={`profile-${botId}`}
          botId={botId}
          phone={phone}
          routine={routine}
          onRoutineShown={routineShown}
          onClose={closeInfo}
        />
      ) : null}
      {making && !phone ? null : live}
      {thread}
      {lesson}
      {phone ? maker : null}
      <ScreenBoundary>
        <ScreenOverlay phone={phone} />
      </ScreenBoundary>
      <CallLayer phone={phone} covered={phone && (info || live !== null)} onUncover={closeInfo} />
    </div>
  );
}

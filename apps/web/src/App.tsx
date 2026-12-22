import { useCallback, useEffect, useRef, useState } from "react";
import { BotDetails } from "./features/bots/BotDetails";
import { NewBotSheet } from "./features/bots/NewBotSheet";
import { CallLayer } from "./features/call/CallLayer";
import { ChatView } from "./features/chat/ChatView";
import { ChatList } from "./features/chats/ChatList";
import { FileView } from "./features/files/FileView";
import { PAGES } from "./features/pages";
import { ScreenBoundary } from "./features/screen/ScreenBoundary";
import { ScreenOnly } from "./features/screen/ScreenOnly";
import { ScreenOverlay } from "./features/screen/Viewer";
import { SettingsPage } from "./features/settings/SettingsPage";
import { ThreadView } from "./features/threads/ThreadView";
import { useOrderedBots } from "./lib/bots";
import { useChatBadge } from "./lib/read";
import { navigate, useRoute } from "./lib/router";
import { useChitti, useMedia } from "./lib/store";
import { AvatarOnline, followPointer } from "./ui/Avatar";
import { Bubble } from "./ui/bubbles";
import { LargePage } from "./ui/LargePage";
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
  const [creating, setCreating] = useState(false);
  const [info, setInfo] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);

  useEffect(() => (root.current ? followPointer(root.current) : undefined), []);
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

  const openNew = useCallback(() => setCreating(true), []);
  const closeNew = useCallback(() => setCreating(false), []);
  const toggleInfo = useCallback(() => setInfo((open) => !open), []);
  const closeInfo = useCallback(() => setInfo(false), []);
  const botId = route.name === "bot" ? route.botId : null;
  const waiting = bots.filter((b) => b.status === "need" && b.id !== botId).length;
  const lesson = route.name === "bot" && route.page ? <FileView botId={route.botId} path={route.page} /> : null;
  const thread =
    route.name === "bot" && route.thread ? (
      <ThreadView botId={route.botId} threadId={route.thread} phone={phone} />
    ) : null;
  const page = PAGES.find((p) => p.name === route.name);
  const away = botId !== null || route.name === "settings" || page !== undefined;

  const main = botId ? (
    <div className="chat-under" inert={thread !== null || (phone && info)}>
      <ChatView key={botId} botId={botId} phone={phone} waiting={waiting} infoOpen={info} onInfo={toggleInfo} />
    </div>
  ) : route.name === "settings" || page ? (
    <div className={phone ? "pscreen" : "col"} key={route.name}>
      {phone ? (
        <>
          <div className="sbar-space" />
          <Offline />
        </>
      ) : null}
      <LargePage
        title={page?.label ?? "Settings"}
        onBack={page ? () => navigate({ name: "settings" }) : phone ? () => navigate({ name: "home" }) : undefined}
        backLabel={page ? "Back to Settings" : "Back to chats"}
      >
        {page ? <page.Page phone={phone} /> : <SettingsPage />}
      </LargePage>
    </div>
  ) : phone ? null : (
    <div className="col">
      <div className="hello">
        <b>Make your first bot</b>
        <span>Each bot has its own chat, folder and memory, and gets chores done on your Mac.</span>
        <Bubble type="button" className="btn pri" onClick={openNew}>
          New bot
        </Bubble>
      </div>
    </div>
  );

  return (
    <div ref={root} className={`cx ${phone ? "phone" : `desk${botId && info ? "" : " wide"}`}`}>
      <div className="list-under" inert={phone && away}>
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
      {main}
      {botId && info ? <BotDetails key={`details-${botId}`} botId={botId} phone={phone} onClose={closeInfo} /> : null}
      {thread}
      {lesson}
      {creating ? <NewBotSheet onClose={closeNew} /> : null}
      <ScreenBoundary>
        <ScreenOverlay phone={phone} />
      </ScreenBoundary>
      <CallLayer phone={phone} />
    </div>
  );
}

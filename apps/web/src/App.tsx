import { todayOf } from "@chitti/core/today.logic";
import { ChevronLeft } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { BotDetails } from "./features/bots/BotDetails";
import { NewBotSheet } from "./features/bots/NewBotSheet";
import { CallLayer } from "./features/call/CallLayer";
import { ChatView } from "./features/chat/ChatView";
import { FileView } from "./features/files/FileView";
import { MemoryImport } from "./features/memory/MemoryImport";
import { PAGES } from "./features/pages";
import { Palette } from "./features/palette/Palette";
import { Dock, isTab } from "./features/phone/Dock";
import { PhoneHome } from "./features/phone/PhoneHome";
import { ScreenBoundary } from "./features/screen/ScreenBoundary";
import { ScreenOnly } from "./features/screen/ScreenOnly";
import { ScreenOverlay } from "./features/screen/Viewer";
import { SettingsPage, SettingsShell } from "./features/settings/SettingsPage";
import { Sidebar } from "./features/sidebar/Sidebar";
import { ThreadView } from "./features/threads/ThreadView";
import { useOrderedBots } from "./lib/bots";
import { useChatBadge } from "./lib/read";
import { navigate, useRoute } from "./lib/router";
import { useChitti, useMedia } from "./lib/store";
import { AvatarOnline, followPointer } from "./ui/Avatar";
import { Bubble } from "./ui/bubbles";

function useUser() {
  const [user, setUser] = useState("local");
  useEffect(() => {
    fetch("/api/me")
      .then((r) => r.json())
      .then((me: { user: string }) => setUser(me.user))
      .catch(() => {});
  }, []);
  return user;
}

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
  const user = useUser();
  const [sheet, setSheet] = useState<"new" | "search" | null>(null);
  const [info, setInfo] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => (root.current ? followPointer(root.current) : undefined), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSheet((s) => (s === "search" ? null : "search"));
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  const firstBot = bots[0]?.id;
  useEffect(() => {
    if (!phone && route.name === "home" && firstBot) navigate({ name: "bot", botId: firstBot }, true);
  }, [phone, route.name, firstBot]);

  const openNew = useCallback(() => setSheet("new"), []);
  const closeSheet = useCallback(() => setSheet(null), []);
  const overlay =
    sheet === "new" ? (
      <NewBotSheet onClose={closeSheet} />
    ) : sheet === "search" ? (
      <Palette onClose={closeSheet} onNewBot={openNew} />
    ) : null;
  const offline = status === "offline" ? <div className="offline">Can't reach the Mac. Retrying…</div> : null;
  const botId = route.name === "bot" ? route.botId : null;
  const lesson = route.name === "bot" && route.page ? <FileView botId={route.botId} path={route.page} /> : null;
  const thread =
    route.name === "bot" && route.thread ? (
      <ThreadView botId={route.botId} threadId={route.thread} phone={phone} />
    ) : null;
  const page =
    route.name === "settings"
      ? { label: "Settings", Page: SettingsPage, back: { name: "home" } as const }
      : PAGES.map((p) => ({ ...p, back: { name: "settings" } as const })).find((p) => p.name === route.name);

  if (phone)
    return (
      <div ref={root} className="cx phone">
        {botId ? (
          <div className="chat-under" inert={thread !== null}>
            <ChatView key={botId} botId={botId} phone infoOpen={info} onInfo={() => setInfo((v) => !v)} />
          </div>
        ) : route.name === "memory" && route.importId ? (
          <div className="pscreen">
            <div className="sbar-space" />
            <div className="scroll">
              <MemoryImport importId={route.importId} phone />
            </div>
          </div>
        ) : page ? (
          <div className={`pscreen${isTab(route.name) ? " tabbed" : ""}`}>
            <div className="sbar-space" />
            <div className="ptop">
              {isTab(route.name) ? null : (
                <Bubble type="button" className="fab" onClick={() => navigate(page.back)} aria-label="Back">
                  <ChevronLeft className="i" />
                </Bubble>
              )}
              <h2>{page.label}</h2>
            </div>
            <div className="scroll">
              <page.Page phone />
            </div>
          </div>
        ) : (
          <PhoneHome onNewBot={openNew} />
        )}
        {isTab(route.name) && !(route.name === "memory" && route.importId) ? (
          <Dock active={route.name} count={todayOf(state).count} onSearch={() => setSheet("search")} />
        ) : null}
        {botId && info ? (
          <div className="psheet">
            <BotDetails key={`details-${botId}`} botId={botId} onClose={() => setInfo(false)} />
          </div>
        ) : null}
        {thread}
        {lesson}
        {overlay}
        <ScreenBoundary>
          <ScreenOverlay phone />
        </ScreenBoundary>
        <CallLayer phone />
        {offline}
      </div>
    );

  return (
    <div ref={root} className={`cx desk${botId && info ? "" : " wide"}`}>
      <Sidebar route={route} user={user} onSearch={() => setSheet("search")} onNewBot={openNew} />
      {botId ? (
        <div className="chat-under" inert={thread !== null}>
          <ChatView key={botId} botId={botId} phone={false} infoOpen={info} onInfo={() => setInfo((v) => !v)} />
        </div>
      ) : route.name === "memory" && route.importId ? (
        <div className="col">
          <div className="scroll">
            <MemoryImport importId={route.importId} phone={false} />
          </div>
        </div>
      ) : page ? (
        <div className="col">
          <div className="scroll">
            <SettingsShell active={route.name}>
              <page.Page phone={false} />
            </SettingsShell>
          </div>
        </div>
      ) : (
        <div className="col">
          <div className="hello">
            <b>Make your first bot</b>
            <span>Each bot has its own chat, folder and memory, and gets chores done on your Mac.</span>
            <Bubble type="button" className="btn pri" onClick={openNew}>
              New bot
            </Bubble>
          </div>
        </div>
      )}
      {botId && info ? <BotDetails key={`details-${botId}`} botId={botId} onClose={() => setInfo(false)} /> : null}
      {thread}
      {lesson}
      {overlay}
      <ScreenBoundary>
        <ScreenOverlay phone={false} />
      </ScreenBoundary>
      <CallLayer phone={false} />
      {offline}
    </div>
  );
}

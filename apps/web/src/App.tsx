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
import { SettingsPage } from "./features/settings/SettingsPage";
import { Sidebar } from "./features/sidebar/Sidebar";
import { TodayPage } from "./features/today/TodayPage";
import { useOrderedBots } from "./lib/bots";
import { useChatBadge } from "./lib/read";
import { navigate, parse, useRoute } from "./lib/router";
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
  const waiting = todayOf(state).count;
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

  const hasBots = bots.length > 0;
  useEffect(() => {
    if (!phone && route.name === "home" && hasBots) navigate({ name: "today" }, true);
  }, [phone, route.name, hasBots]);
  useEffect(() => {
    if (phone && parse(location.pathname).name === "home") navigate({ name: "today" }, true);
  }, [phone]);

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
  const page =
    route.name === "settings"
      ? { label: "Settings", Page: SettingsPage, back: { name: "home" } as const }
      : PAGES.map((p) => ({ ...p, back: { name: "settings" } as const })).find((p) => p.name === route.name);

  if (phone)
    return (
      <div ref={root} className="cx phone">
        {botId ? (
          <ChatView key={botId} botId={botId} phone infoOpen={info} onInfo={() => setInfo((v) => !v)} />
        ) : route.name === "today" ? (
          <TodayPage phone />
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
          <Dock active={route.name} count={waiting} onSearch={() => setSheet("search")} />
        ) : null}
        {botId && info ? (
          <div className="psheet">
            <BotDetails key={`details-${botId}`} botId={botId} onClose={() => setInfo(false)} />
          </div>
        ) : null}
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
        <ChatView key={botId} botId={botId} phone={false} infoOpen={info} onInfo={() => setInfo((v) => !v)} />
      ) : route.name === "today" ? (
        <TodayPage phone={false} />
      ) : route.name === "memory" && route.importId ? (
        <div className="col">
          <div className="scroll">
            <MemoryImport importId={route.importId} phone={false} />
          </div>
        </div>
      ) : page ? (
        <div className="col">
          <div className="scroll">
            <page.Page phone={false} />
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

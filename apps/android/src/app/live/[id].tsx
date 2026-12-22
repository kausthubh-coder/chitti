import { avatarFace } from "@chitti/core/avatar.logic";
import { botName } from "@chitti/core/bots.logic";
import { doingSince, pageStatus } from "@chitti/core/livePages.logic";
import type { BotState, LivePageState, PagePart } from "@chitti/core/protocol";
import { router, useLocalSearchParams } from "expo-router";
import { ChevronLeft, Globe } from "lucide-react-native";
import { type ReactNode, useCallback, useRef, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Composer } from "../../features/chat/Composer";
import { LiveWeb } from "../../features/pages/LiveWeb";
import { PageMenu } from "../../features/pages/PageMenu";
import { useOpenChat } from "../../lib/openChat";
import { useBotOnScreen, useChitti, useNow } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { Avatar } from "../../ui/Avatar";
import { Button, Round, T, usePill } from "../../ui/kit";
import { Offline } from "../../ui/Offline";

const BAR = 58;
const back = () => (router.canGoBack() ? router.back() : router.replace("/"));

export default function LivePageScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { c } = useTheme();
  const { state } = useChitti();
  const page = state.pages?.[id];
  const s = page && state.bots[page.botId];
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      {page && s ? (
        <OpenPage key={id} s={s} page={page} />
      ) : (
        <>
          <Bar />
          <Middle>
            <T color={c.ink3}>This page was removed.</T>
          </Middle>
        </>
      )}
    </View>
  );
}

function Bar({ children }: { children?: ReactNode }) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View
      style={{
        height: insets.top + BAR,
        paddingTop: insets.top,
        paddingHorizontal: 12,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
      }}
    >
      <Round label="Back" onPress={back}>
        <ChevronLeft size={23} color={c.ink} strokeWidth={2} style={{ marginLeft: -2 }} />
      </Round>
      {children}
    </View>
  );
}

const Middle = ({ children }: { children: ReactNode }) => (
  <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 14 }}>{children}</View>
);

function OpenPage({ s, page }: { s: BotState; page: LivePageState }) {
  const { c } = useTheme();
  useBotOnScreen(s.bot.id);
  const openChat = useOpenChat();
  const status = pageStatus(page, useNow(60_000));
  const [shown, setShown] = useState(page.version);
  const [part, setPart] = useState<PagePart | null>(null);
  const [failed, setFailed] = useState(false);
  const [composerHeight, setComposerHeight] = useState(96);
  const top = useRef(0);
  const scroll = useCallback(() => top.current, []);
  const versions = shown === page.version ? [shown] : [shown, page.version];
  return (
    <>
      <Bar>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          {page.share ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Globe size={15} color={c.ink3} strokeWidth={1.75} />
              <T v="cap" color={c.ink3}>
                Public
              </T>
            </View>
          ) : null}
          <PageMenu page={page} onGone={back} onAsked={() => openChat(page.botId)} />
        </View>
      </Bar>
      <Offline />
      <View style={{ flex: 1, marginBottom: composerHeight }}>
        {failed ? (
          <Middle>
            <T color={c.ink3} style={{ textAlign: "center" }}>
              This page didn't open.
            </T>
            <Button
              title="Try again"
              onPress={() => {
                setShown(page.version);
                setFailed(false);
              }}
            />
          </Middle>
        ) : (
          versions.map((version) => (
            <LiveWeb
              key={version}
              pageId={page.id}
              title={page.title}
              status={status}
              shown={version === shown}
              picked={part !== null}
              scroll={scroll}
              onScroll={(y) => {
                top.current = y;
              }}
              onReady={() => setShown(version)}
              onPick={(picked) => setPart(picked && { ...picked, pageId: page.id })}
              onFail={() => setFailed(true)}
            />
          ))
        )}
      </View>
      <Composer
        botId={s.bot.id}
        name={botName(s.bot)}
        onHeight={setComposerHeight}
        replying={null}
        onCancelReply={() => {}}
        onCall={null}
        part={part}
        onCancelPart={() => setPart(null)}
        above={<Doing s={s} />}
      />
    </>
  );
}

function Doing({ s }: { s: BotState }) {
  const { c } = useTheme();
  const pill = usePill();
  const [since] = useState(Date.now);
  const line = doingSince(s, since);
  return line ? (
    <View pointerEvents="none" style={{ width: "100%", alignItems: "flex-start" }}>
      <View
        accessibilityLiveRegion="polite"
        style={[
          {
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            maxWidth: "100%",
            paddingVertical: 5,
            paddingLeft: 6,
            paddingRight: 14,
            borderRadius: 18,
          },
          pill,
        ]}
      >
        <Avatar bot={s.bot} face={avatarFace(s)} size={24} />
        <T v="cap" color={c.ink2} lines={1} style={{ flexShrink: 1 }}>
          {line}
        </T>
      </View>
    </View>
  ) : null;
}

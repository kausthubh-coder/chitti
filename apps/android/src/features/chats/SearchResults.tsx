import { avatarFace } from "@chitti/core/avatar.logic";
import { botName, chatList, jobLine } from "@chitti/core/bots.logic";
import { timeLabel } from "@chitti/core/chat.logic";
import { SearchResults as FoundInChats, type SearchHit } from "@chitti/core/protocol";
import { bestAndRest, findNamed, HIT_KINDS, hitLead, kindsFound } from "@chitti/core/search.logic";
import type { BotRow } from "@chitti/core/state.logic";
import { router } from "expo-router";
import { CircleHelp, Clock, FileText, type LucideIcon, MessageCircle, Phone, Settings } from "lucide-react-native";
import { type ReactNode, useEffect, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { feel } from "../../lib/haptics";
import { fetchChitti, getClient, useApiResult, useNow } from "../../lib/store";
import { FONTS, useTheme } from "../../lib/theme";
import { Avatar } from "../../ui/Avatar";
import { T } from "../../ui/kit";
import { drafts } from "../chat/drafts";
import { sendMessage } from "../chat/outbox";
import { openFile } from "../files/files";
import { openSettings, PAGES } from "../settings/pages";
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
const SMALL = { fontSize: 15, lineHeight: 20 };

function useSettled(text: string) {
  const [settled, setSettled] = useState(text);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(text), TYPING_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [text]);
  return settled;
}

const loadMatches = async (request: (path: string) => Promise<Response>, path: string) => {
  const response = await request(path);
  if (!response.ok) throw new Error("search failed");
  return { path, matches: FoundInChats.parse(await response.json()) };
};

const PLACES = [
  { key: "settings", label: "Settings", words: "theme look notifications assistant", Icon: Settings },
  ...PAGES.map(({ name, label, words, icon }) => ({ key: name, label, words, Icon: icon })),
];

const openPlace = (key: string) => {
  const page = PAGES.find(({ name }) => name === key);
  if (page) openSettings(page.name);
  else router.push("/settings");
};

const openChat = (id: string) => router.push({ pathname: "/b/[id]", params: { id } });

function openHit(id: string, hit: SearchHit) {
  if (hit.kind === "file") return openFile(id, hit.path);
  void getClient().openAt(id, hit.itemId, fetchChitti);
  router.push({ pathname: "/b/[id]", params: { id, item: hit.itemId } });
}

export const chatResults = (bots: BotRow[], query: string) =>
  findNamed(
    bots.map((b) => ({
      key: b.id,
      label: botName(b.state.bot),
      meta: b.line,
      words: `${b.id} ${botName(b.state.bot)} ${jobLine(b.state.bot.job)}`,
      icon: <Avatar bot={b.state.bot} face={avatarFace(b.state, b)} size={44} />,
      open: () => openChat(b.id),
    })),
    query,
  );

function Heading({ children, icon }: { children: ReactNode; icon?: ReactNode }) {
  const { c } = useTheme();
  return (
    <View
      accessibilityRole="header"
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingHorizontal: 16,
        paddingTop: 14,
        paddingBottom: 6,
      }}
    >
      {icon}
      <T v="cap" color={icon ? c.ink2 : c.ink3} style={{ fontFamily: FONTS.semibold, fontSize: 14, lineHeight: 20 }}>
        {children}
      </T>
    </View>
  );
}

function Hit({ icon, label, top, onPress, children }: HitProps) {
  const { c } = useTheme();
  return (
    <Pressable
      onPress={() => {
        feel.toggle();
        onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel={label}
      android_ripple={{ color: c.select }}
      style={{
        flexDirection: "row",
        alignItems: top ? "flex-start" : "center",
        gap: 12,
        minHeight: 48,
        paddingLeft: 19,
        paddingRight: 16,
        paddingVertical: 10,
      }}
    >
      {icon}
      <View style={{ flex: 1 }}>{children}</View>
    </Pressable>
  );
}
type HitProps = { icon: ReactNode; label: string; top?: boolean; onPress: () => void; children: ReactNode };

function TwoLines({ title, line }: { title: string; line: string }) {
  const { c } = useTheme();
  return (
    <>
      <T v="sub" lines={1}>
        {title}
      </T>
      <T color={c.ink3} lines={1} style={SMALL}>
        {line}
      </T>
    </>
  );
}

function Words({ hit, strong, underline }: { hit: SearchHit; strong: string; underline?: boolean }) {
  return hit.parts.map((part, at) =>
    part.hit ? (
      <T
        key={at}
        color={strong}
        style={[SMALL, { fontFamily: FONTS.semibold, textDecorationLine: underline ? "underline" : "none" }]}
      >
        {part.text}
      </T>
    ) : (
      part.text
    ),
  );
}

function Faces({ title, bots, onPick }: { title: string; bots: BotRow[]; onPick: (b: BotRow) => void }) {
  const { spot, pins, rest } = chatList(bots);
  return (
    <View>
      <Heading>{title}</Heading>
      <View style={{ flexDirection: "row", flexWrap: "wrap", rowGap: 14, paddingHorizontal: 8, paddingTop: 14 }}>
        {[...(spot ? [spot] : []), ...pins, ...rest].slice(0, FACES).map((b) => (
          <Pressable
            key={b.id}
            onPress={() => {
              feel.toggle();
              onPick(b);
            }}
            accessibilityRole="button"
            accessibilityLabel={botName(b.state.bot)}
            style={{ width: "25%", alignItems: "center", gap: 6, paddingVertical: 4 }}
          >
            <Avatar bot={b.state.bot} face={avatarFace(b.state, b)} size={56} />
            <T v="cap" lines={1}>
              {botName(b.state.bot)}
            </T>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const spoken = (hit: SearchHit) => `${hitLead(hit)}${hit.parts.map(({ text }) => text).join("")}`;

export function SearchResults({
  query,
  scope,
  bots,
  onQuery,
  onScope,
  onDone,
}: {
  query: string;
  scope: string | null;
  bots: BotRow[];
  onQuery: (query: string) => void;
  onScope: (botId: string) => void;
  onDone: () => void;
}) {
  const { c } = useTheme();
  const now = useNow();
  const recent = useSearches();
  const [picked, setPicked] = useState<SearchHit["kind"] | null>(null);
  const [wide, setWide] = useState<string | null>(null);
  const text = query.trim();
  const settled = encodeURIComponent(useSettled(query.trimStart()));
  const path = `/api/search?q=${settled}${scope ? `&bot=${encodeURIComponent(scope)}` : ""}`;
  const { data, failed, loading } = useApiResult(path, 0, loadMatches);
  if (!text)
    return (
      <View>
        {scope ? null : <Faces title="Look in one chat" bots={bots} onPick={(b) => onScope(b.id)} />}
        {recent.length ? <Heading>Recent</Heading> : null}
        {recent.map((words) => (
          <Hit
            key={words}
            icon={<Clock size={18} color={c.ink3} strokeWidth={2} />}
            label={`Search ${words} again`}
            onPress={() => onQuery(words)}
          >
            <T lines={1} color={c.ink2} style={SMALL}>
              {words}
            </T>
          </Hit>
        ))}
      </View>
    );

  const matches = text.length < 2 ? [] : (data?.matches ?? []);
  const pending = text.length >= 2 && !failed && (loading || data?.path !== path);
  const botOf = (id: string) => bots.find((b) => b.id === id)?.state.bot;
  const kinds = kindsFound(matches);
  const kind = picked && kinds.some(([found]) => found === picked) ? picked : null;
  const { best, groups } = bestAndRest(matches, kind);
  const chats = scope || kind ? [] : chatResults(bots, text);
  const places = scope || kind ? [] : findNamed(PLACES, query);
  const named = scope ? undefined : bots.find((b) => text.toLowerCase().startsWith(`${b.id} `));
  const rest = named ? text.slice(named.id.length + 1) : "";
  const empty = !chats.length && !places.length && !matches.length && !pending;
  const open = (botId: string, hit: SearchHit) => {
    rememberSearch(text);
    openHit(botId, hit);
  };
  const bestBot = best && botOf(best.botId);
  const time = (at: number) => (
    <T v="meta" color={c.ink3}>
      {timeLabel(at, now)}
    </T>
  );
  return (
    <View>
      {kinds.length > 1 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ gap: 6, paddingHorizontal: 14, paddingBottom: 8 }}
        >
          {[["All", null, null] as const, ...kinds.map(([k, count]) => [HIT_KINDS[k], k, count] as const)].map(
            ([label, value, count]) => {
              const on = kind === value;
              return (
                <Pressable
                  key={label}
                  onPress={() => setPicked(value)}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  style={{
                    height: 36,
                    justifyContent: "center",
                    paddingHorizontal: 14,
                    borderRadius: 18,
                    backgroundColor: on ? c.ink : c.bubble,
                  }}
                >
                  <T v="cap" color={on ? c.onInk : c.ink} style={{ fontSize: 14, lineHeight: 20 }}>
                    {count === null ? label : `${label} ${count}`}
                  </T>
                </Pressable>
              );
            },
          )}
        </ScrollView>
      ) : null}
      {chats.map((r) => (
        <Hit key={r.key} icon={r.icon} label={`${r.label}: ${r.meta}`} onPress={r.open}>
          <TwoLines title={r.label} line={r.meta} />
        </Hit>
      ))}
      {best && bestBot ? (
        <Hit
          top
          icon={<Avatar bot={bestBot} face="resting" size={44} />}
          label={`${botName(bestBot)}, ${timeLabel(best.hit.at, now)}: ${spoken(best.hit)}`}
          onPress={() => open(best.botId, best.hit)}
        >
          <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8, marginBottom: 5 }}>
            <T v="sub" lines={1} style={{ flex: 1 }}>
              {botName(bestBot)}
            </T>
            {time(best.hit.at)}
          </View>
          <View
            style={{
              alignSelf: "flex-start",
              paddingHorizontal: 13,
              paddingVertical: 8,
              borderRadius: 19,
              backgroundColor: best.hit.mine ? c.me : c.bubble,
            }}
          >
            <T v="msg" color={best.hit.mine ? c.onMe : c.ink} style={SMALL}>
              {best.hit.kind === "file" ? hitLead(best.hit) : null}
              <Words hit={best.hit} strong={best.hit.mine ? c.onMe : c.ink} underline />
            </T>
          </View>
        </Hit>
      ) : null}
      {groups.map(({ botId, hits }) => {
        const bot = botOf(botId);
        if (!bot) return null;
        const name = botName(bot);
        const shown = wide === botId || scope ? hits : hits.slice(0, HITS_AT_FIRST);
        const more = hits.length - shown.length;
        return (
          <View key={botId}>
            <Heading icon={<Avatar bot={bot} face="resting" size={24} />}>
              {best?.botId === botId ? `More in ${name}` : name}
            </Heading>
            {shown.map((hit) => {
              const Icon = KIND_ICONS[hit.kind];
              return (
                <Hit
                  key={hit.kind === "file" ? hit.path : hit.itemId}
                  top
                  icon={<Icon size={18} color={c.ink3} strokeWidth={2} />}
                  label={`${HIT_KINDS[hit.kind]}, ${name}, ${timeLabel(hit.at, now)}: ${spoken(hit)}`}
                  onPress={() => open(botId, hit)}
                >
                  <View style={{ flexDirection: "row", gap: 12 }}>
                    <T color={c.ink2} lines={2} style={[SMALL, { flex: 1 }]}>
                      {hitLead(hit)}
                      <Words hit={hit} strong={c.ink} />
                    </T>
                    {time(hit.at)}
                  </View>
                </Hit>
              );
            })}
            {more > 0 ? (
              <Hit
                icon={<View style={{ width: 18 }} />}
                label={`${more} more in ${name}`}
                onPress={() => setWide(botId)}
              >
                <T v="label" color={c.ink3} style={SMALL}>
                  {more} more in {name}
                </T>
              </Hit>
            ) : null}
          </View>
        );
      })}
      {places.map(({ key, label, Icon }) => (
        <Hit
          key={key}
          icon={<Icon size={18} color={c.ink3} strokeWidth={2} />}
          label={label}
          onPress={() => openPlace(key)}
        >
          <T v="label" color={c.ink2} style={SMALL}>
            {label}
          </T>
        </Hit>
      ))}
      {named && rest ? (
        <Hit
          icon={<Avatar bot={named.state.bot} face="resting" size={44} />}
          label={`Send to ${botName(named.state.bot)}: ${rest}`}
          onPress={() => {
            onDone();
            sendMessage({ botId: named.id, text: rest });
            openChat(named.id);
          }}
        >
          <TwoLines title={`Send to ${botName(named.state.bot)}`} line={rest} />
        </Hit>
      ) : null}
      {failed || empty ? (
        <View accessibilityLiveRegion="polite" style={{ paddingHorizontal: 16, paddingTop: 26, paddingBottom: 8 }}>
          <T v={failed ? "body" : "sub"}>
            {failed ? "Couldn't search messages. Is the Mac reachable?" : `Nothing about “${text}”`}
          </T>
        </View>
      ) : null}
      {!failed && empty ? (
        <Faces
          title="Ask a bot instead"
          bots={bots}
          onPick={(b) => {
            drafts.write(b.state.bot, { text });
            onDone();
            openChat(b.id);
          }}
        />
      ) : null}
    </View>
  );
}

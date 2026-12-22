import { avatarFace } from "@chitti/core/avatar.logic";
import { botName, jobLine } from "@chitti/core/bots.logic";
import { timeLabel } from "@chitti/core/chat.logic";
import { type Bot, SearchResults as FoundInChats, type SearchHit } from "@chitti/core/protocol";
import { findNamed, hitLead, type Named } from "@chitti/core/search.logic";
import { router } from "expo-router";
import { Settings } from "lucide-react-native";
import { type ReactNode, useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import type { useOrderedBots } from "../../lib/bots";
import { feel } from "../../lib/haptics";
import { fetchChitti, getClient, useApiResult, useChitti, useNow } from "../../lib/store";
import { FONTS, useTheme } from "../../lib/theme";
import { Avatar } from "../../ui/Avatar";
import { T } from "../../ui/kit";
import { sendMessage } from "../chat/outbox";
import { openFile } from "../files/files";
import { PLACES } from "../settings/places";

const TYPING_PAUSE_MS = 120;
const HITS_AT_FIRST = 3;

type Row = ReturnType<typeof useOrderedBots>[number];
type Result = Named & { meta: string; icon: ReactNode; open: () => void };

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

const openChat = (id: string) => router.push({ pathname: "/b/[id]", params: { id } });

function openHit(id: string, hit: SearchHit) {
  if (hit.kind === "file") return openFile(id, hit.path);
  void getClient().openAt(id, hit.itemId, fetchChitti);
  router.push({ pathname: "/b/[id]", params: { id, item: hit.itemId } });
}

export const chatResults = (bots: Row[], query: string) =>
  findNamed(
    bots.map((b) => ({
      key: b.id,
      label: botName(b.state.bot),
      meta: b.line,
      words: `${b.id} ${botName(b.state.bot)} ${jobLine(b.state.bot.job)} ${b.line}`,
      icon: <Avatar bot={b.state.bot} face={avatarFace(b.state, b)} size={44} dot={false} />,
      open: () => openChat(b.id),
    })),
    query,
  );

function Found({ title, children }: { title: string; children: ReactNode }) {
  const { c } = useTheme();
  return (
    <View>
      <T v="cap" color={c.ink3} style={{ paddingHorizontal: 16, paddingBottom: 4, fontFamily: FONTS.semibold }}>
        {title}
      </T>
      {children}
    </View>
  );
}

function Hit({ icon, label, onPress, children }: Pick<Result, "icon" | "label"> & HitBody) {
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
        alignItems: "center",
        gap: 12,
        minHeight: 60,
        paddingHorizontal: 16,
        paddingVertical: 8,
      }}
    >
      {icon}
      <View style={{ flex: 1 }}>{children}</View>
    </Pressable>
  );
}
type HitBody = { onPress: () => void; children: ReactNode };

function ChatHitRows({ bot, hits, now }: { bot: Bot; hits: SearchHit[]; now: number }) {
  const { c } = useTheme();
  const [all, setAll] = useState(false);
  const shown = all ? hits : hits.slice(0, HITS_AT_FIRST);
  const small = { fontSize: 15, lineHeight: 20 };
  return (
    <>
      {shown.map((hit, index) => {
        const time = (
          <T v="meta" color={c.ink3}>
            {timeLabel(hit.at, now)}
          </T>
        );
        const words = (
          <T color={c.ink3} lines={2} style={[small, { flex: index ? 1 : undefined }]}>
            {hitLead(hit)}
            {hit.parts.map((part, at) =>
              part.hit ? (
                <T key={at} color={c.ink} style={[small, { fontFamily: FONTS.semibold }]}>
                  {part.text}
                </T>
              ) : (
                part.text
              ),
            )}
          </T>
        );
        return (
          <Hit
            key={hit.kind === "file" ? hit.path : hit.itemId}
            icon={index ? <View style={{ width: 44 }} /> : <Avatar bot={bot} face="resting" size={44} dot={false} />}
            label={`${botName(bot)}, ${timeLabel(hit.at, now)}: ${hitLead(hit)}${hit.parts.map(({ text }) => text).join("")}`}
            onPress={() => openHit(bot.id, hit)}
          >
            <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
              {index ? (
                words
              ) : (
                <T v="sub" lines={1} style={{ flex: 1 }}>
                  {botName(bot)}
                </T>
              )}
              {time}
            </View>
            {index ? null : words}
          </Hit>
        );
      })}
      {hits.length > shown.length ? (
        <Hit
          icon={<View style={{ width: 44 }} />}
          label={`${hits.length - shown.length} more in ${botName(bot)}`}
          onPress={() => setAll(true)}
        >
          <T color={c.ink3} style={small}>
            {hits.length - shown.length} more in {botName(bot)}
          </T>
        </Hit>
      ) : null}
    </>
  );
}

export function SearchResults({ query, bots, onDone }: { query: string; bots: Row[]; onDone: () => void }) {
  const { c } = useTheme();
  const { state } = useChitti();
  const now = useNow();
  const text = query.trim();
  const path = `/api/search?q=${encodeURIComponent(useSettled(query.trimStart()))}`;
  const { data, failed, loading } = useApiResult(path, 0, loadMatches);
  const matches = text.length < 2 ? [] : (data?.matches ?? []);
  const pending = text.length >= 2 && !failed && (loading || data?.path !== path);
  const chats = chatResults(bots, text);
  const places = findNamed(
    [{ path: "/settings", label: "Settings", words: "plugins accounts theme appearance", Icon: Settings } as const]
      .concat(PLACES as never)
      .map(({ path, label, words, Icon }) => ({
        key: path,
        label,
        meta: "",
        words,
        icon: (
          <View style={{ width: 44, alignItems: "center" }}>
            <Icon size={21} color={c.ink2} strokeWidth={1.75} />
          </View>
        ),
        open: () => router.push(path),
      })),
    query,
  );
  const named = bots.find((b) => text.toLowerCase().startsWith(`${b.id} `));
  const rest = named ? text.slice(named.id.length + 1) : "";
  return (
    <View style={{ gap: 20, paddingTop: 4 }}>
      {chats.length ? (
        <Found title="Chats">
          {chats.map((r) => (
            <Hit key={r.key} icon={r.icon} label={`${r.label}: ${r.meta}`} onPress={r.open}>
              <T v="sub" lines={1}>
                {r.label}
              </T>
              <T color={c.ink3} lines={1} style={{ fontSize: 15, lineHeight: 20 }}>
                {r.meta}
              </T>
            </Hit>
          ))}
        </Found>
      ) : null}
      {matches.length ? (
        <Found title="Messages">
          {matches.map(({ botId, hits }) => {
            const bot = state.bots[botId]?.bot;
            return bot ? <ChatHitRows key={`${botId} ${query}`} bot={bot} hits={hits} now={now} /> : null;
          })}
        </Found>
      ) : null}
      {places.length ? (
        <Found title="Settings">
          {places.map((r) => (
            <Hit key={r.key} icon={r.icon} label={r.label} onPress={r.open}>
              <T v="label">{r.label}</T>
            </Hit>
          ))}
        </Found>
      ) : null}
      {named && rest ? (
        <Hit
          icon={<Avatar bot={named.state.bot} face="resting" size={44} dot={false} />}
          label={`Send to ${botName(named.state.bot)}: ${rest}`}
          onPress={() => {
            onDone();
            sendMessage({ botId: named.id, text: rest });
            openChat(named.id);
          }}
        >
          <T v="sub" lines={1}>
            Send to {botName(named.state.bot)}
          </T>
          <T color={c.ink3} lines={1} style={{ fontSize: 15, lineHeight: 20 }}>
            {rest}
          </T>
        </Hit>
      ) : null}
      {failed || (!chats.length && !places.length && !matches.length && !pending) ? (
        <View accessibilityLiveRegion="polite">
          <T color={c.ink3} style={{ paddingHorizontal: 16, textAlign: "center" }}>
            {failed ? "Couldn't search messages. Is the Mac reachable?" : `No results for “${text}”`}
          </T>
        </View>
      ) : null}
    </View>
  );
}

import { workingFace } from "@chitti/core/avatar.logic";
import { botName, nameOf, primaryBot } from "@chitti/core/bots.logic";
import type { AppState, Bot } from "@chitti/core/protocol";
import {
  accountLine,
  accountProblemTitle,
  calmLine,
  clock,
  dayLabel,
  failedRunLine,
  type TodayAccount,
  type TodayCard,
  type TodayEntry,
  type TodayFailedRun,
  todayOf,
  type UpcomingRoutine,
  upcomingLabel,
  type WorkingBot,
  workingMeta,
} from "@chitti/core/today.logic";
import { router } from "expo-router";
import { Bell, ChevronRight, X } from "lucide-react-native";
import { type ReactNode, useMemo, useState } from "react";
import { Linking, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { feel } from "../../lib/haptics";
import { getClient, getServer, useChitti, useNow } from "../../lib/store";
import { CardInset, FONTS, useTheme } from "../../lib/theme";
import { Avatar } from "../../ui/Avatar";
import { Brand } from "../../ui/Brand";
import { DOCK_SPACE } from "../../ui/Dock";
import { Button, Chip, T } from "../../ui/kit";
import { Offline } from "../../ui/Offline";
import { UpdateBanner } from "../../ui/UpdateBanner";
import { Card } from "../chat/Cards";

export function TodayScreen() {
  const { c } = useTheme();
  const { state, status, hasState } = useChitti();
  const now = useNow();
  const insets = useSafeAreaInsets();
  const today = useMemo(() => todayOf(state), [state]);
  const bots = Object.values(state.bots);
  const primary = primaryBot(state)?.bot;
  return (
    <View style={{ flex: 1, backgroundColor: c.bg, paddingTop: insets.top }}>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + DOCK_SPACE + 12 }}>
        <UpdateBanner />
        <View style={{ paddingTop: 22, flexDirection: "row", alignItems: "center", gap: 10 }}>
          <View style={{ flex: 1 }}>
            <T v="big" style={{ fontFamily: FONTS.bold, fontSize: 32, lineHeight: 38, letterSpacing: -0.3 }}>
              Today
            </T>
            <T color={c.ink3} style={{ fontSize: 15, lineHeight: 20 }}>
              {dayLabel(now)}
            </T>
          </View>
          {primary ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Open primary bot, ${botName(primary)}`}
              onPress={() => router.push(`/b/${primary.id}`)}
              style={({ pressed }) => ({
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                maxWidth: "50%",
                minHeight: 48,
                paddingHorizontal: 10,
                paddingVertical: 6,
                borderRadius: 24,
                backgroundColor: pressed ? c.select : c.bubble,
              })}
            >
              <Avatar bot={primary} face="resting" size={32} dot={false} />
              <View style={{ flexShrink: 1 }}>
                <T v="meta" color={c.ink2}>
                  Primary
                </T>
                <T v="label" lines={1}>
                  {botName(primary)}
                </T>
              </View>
              <ChevronRight size={16} color={c.ink3} />
            </Pressable>
          ) : null}
        </View>
        {!bots.length && hasState && status === "online" ? (
          <View style={{ paddingTop: 24 }}>
            <Box padded>
              <T v="sub">Make your first bot</T>
              <T color={c.ink2}>Each bot has its own chat, folder and memory.</T>
              <Button primary title="New bot" onPress={() => router.push("/new")} />
            </Box>
          </View>
        ) : null}
        <Group title="Needs you now" need entries={today.now} state={state} />
        <Group title="Approve" entries={today.approve} state={state} />
        <Group title="Fix" entries={today.fix} state={state} />
        {today.count === 0 && bots.length ? <Calm state={state} working={today.working} /> : null}
        {today.working.length ? (
          <>
            <SectionHead title="Working now" count={today.working.length} first={today.count === 0} />
            <Box>
              {today.working.map((w, i) => (
                <WorkingRow key={w.botId} working={w} state={state} now={now} first={i === 0} />
              ))}
            </Box>
          </>
        ) : null}
        {today.upcoming.length ? (
          <>
            <SectionHead title="Coming up" />
            <Box>
              {today.upcoming.map((r, i) => (
                <UpcomingRow key={r.routineId} routine={r} state={state} now={now} first={i === 0} />
              ))}
            </Box>
          </>
        ) : null}
      </ScrollView>
      <Offline />
    </View>
  );
}

function SectionHead({
  title,
  count,
  need = false,
  first = false,
}: {
  title: string;
  count?: number;
  need?: boolean;
  first?: boolean;
}) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8, marginTop: first ? 4 : 26, marginBottom: 10 }}>
      <T style={{ fontFamily: FONTS.semibold, fontSize: 15, lineHeight: 20 }} color={need ? c.need : c.ink}>
        {title}
      </T>
      {count === undefined ? null : (
        <T color={c.ink3} style={{ fontFamily: FONTS.medium, fontSize: 14, lineHeight: 20 }}>
          {count}
        </T>
      )}
    </View>
  );
}

function Box({ children, padded = false }: { children: ReactNode; padded?: boolean }) {
  const { c } = useTheme();
  return (
    <View
      style={{
        backgroundColor: c.sunken,
        borderRadius: 20,
        paddingHorizontal: padded ? 14 : 16,
        paddingVertical: padded ? 14 : 4,
        gap: padded ? 12 : 0,
      }}
    >
      {children}
    </View>
  );
}

function Group({
  title,
  entries,
  state,
  need = false,
}: {
  title: string;
  entries: TodayEntry[];
  state: AppState;
  need?: boolean;
}) {
  if (!entries.length) return null;
  return (
    <>
      <SectionHead title={title} count={entries.length} need={need} />
      <View style={{ gap: 10 }}>
        {entries.map((entry) =>
          entry.kind === "card" ? (
            <CardEntry key={entry.key} entry={entry} state={state} />
          ) : entry.kind === "failed" ? (
            <FailedRow key={entry.key} entry={entry} state={state} />
          ) : (
            <AccountRow key={entry.key} entry={entry} state={state} />
          ),
        )}
      </View>
    </>
  );
}

function CardEntry({ entry, state }: { entry: TodayCard; state: AppState }) {
  const { c } = useTheme();
  const bot = state.bots[entry.botId]?.bot;
  const blocked = entry.item.card.type === "blocked";
  return (
    <Box padded>
      {blocked || !bot ? null : (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Avatar bot={bot} face="need" size={26} dot={false} />
          <T style={{ fontFamily: FONTS.semibold, fontSize: 15 }}>{nameOf(state, entry.botId)}</T>
          <T v="meta" color={c.ink3}>
            asked {clock(entry.item.at)}
          </T>
          <View style={{ flex: 1 }} />
          {entry.remindedAt !== null ? (
            <Tag icon={<Bell size={12} color={c.ink3} />}>Reminded {clock(entry.remindedAt)}</Tag>
          ) : null}
        </View>
      )}
      <CardInset value>
        <Card item={entry.item} working wide />
      </CardInset>
      {blocked ? null : <OpenChat botId={entry.botId} />}
    </Box>
  );
}

function OpenChat({ botId }: { botId: string }) {
  const { c } = useTheme();
  return (
    <Pressable
      onPress={() => {
        feel.toggle();
        router.push(`/b/${botId}`);
      }}
      accessibilityRole="button"
      hitSlop={8}
      style={{ alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 2, marginTop: -2 }}
    >
      <T v="cap" color={c.ink2} style={{ fontSize: 14 }}>
        Open chat
      </T>
      <ChevronRight size={15} color={c.ink3} />
    </Pressable>
  );
}

function Tag({ children, icon }: { children: ReactNode; icon?: ReactNode }) {
  const { c } = useTheme();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 5,
        paddingHorizontal: 8,
        height: 22,
        borderRadius: 11,
        backgroundColor: c.bg,
        borderWidth: 1,
        borderColor: c.line,
      }}
    >
      {icon}
      <T v="meta" color={c.ink3} style={{ fontSize: 12, lineHeight: 16 }}>
        {children}
      </T>
    </View>
  );
}

function useCommand() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (command: Parameters<ReturnType<typeof getClient>["send"]>[0]) => {
    feel.commit();
    setBusy(true);
    setError(null);
    const receipt = await getClient().send(command);
    setBusy(false);
    if (!receipt.ok) setError(receipt.error);
  };
  return { busy, error, run };
}

function FailedRow({ entry, state }: { entry: TodayFailedRun; state: AppState }) {
  const { c } = useTheme();
  const bot = state.bots[entry.botId]?.bot;
  const { busy, error, run } = useCommand();
  const failure = entry.run;
  return (
    <Box padded>
      <View style={{ flexDirection: "row", gap: 12, alignItems: "flex-start" }}>
        {bot ? <FailedFace bot={bot} /> : null}
        <View style={{ flex: 1, gap: 2 }}>
          <T style={{ fontFamily: FONTS.semibold, fontSize: 15, lineHeight: 20 }}>
            {failure.kind === "routine" ? `↻ ${entry.title}` : entry.title}
          </T>
          <T color={c.ink2} style={{ fontSize: 14, lineHeight: 20 }}>
            {failedRunLine(state, failure)}
          </T>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4, marginTop: 8 }}>
            {failure.kind === "routine" ? (
              <Button
                small
                title="Run now"
                disabled={busy}
                onPress={() => run({ type: "routine.run", routineId: failure.routineId })}
              />
            ) : null}
            <Button small quiet title="Open chat" onPress={() => router.push(`/b/${entry.botId}`)} />
            <Button
              small
              quiet
              title="Dismiss"
              disabled={busy}
              onPress={() => run({ type: "run.dismiss", runId: failure.id })}
            />
          </View>
          {error ? (
            <T v="meta" color={c.need}>
              {error}
            </T>
          ) : null}
        </View>
      </View>
    </Box>
  );
}

function FailedFace({ bot }: { bot: Bot }) {
  const { c } = useTheme();
  return (
    <View>
      <Avatar bot={bot} face="resting" size={36} dot={false} />
      <View
        style={{
          position: "absolute",
          right: -3,
          bottom: -3,
          width: 16,
          height: 16,
          borderRadius: 8,
          backgroundColor: c.decline,
          alignItems: "center",
          justifyContent: "center",
          borderWidth: 2,
          borderColor: c.sunken,
        }}
      >
        <X size={9} color="#fff" strokeWidth={3} />
      </View>
    </View>
  );
}

function AccountRow({ entry, state }: { entry: TodayAccount; state: AppState }) {
  const { c } = useTheme();
  const reconnect = `${getServer().replace(/\/$/, "")}/api/connections/reconnect/${entry.app}/${entry.account}`;
  return (
    <Box padded>
      <View style={{ flexDirection: "row", gap: 12, alignItems: "flex-start" }}>
        <Brand name={entry.app} size={36} />
        <View style={{ flex: 1, gap: 2 }}>
          <T style={{ fontFamily: FONTS.semibold, fontSize: 15, lineHeight: 20 }}>{accountProblemTitle(entry)}</T>
          <T color={c.ink2} style={{ fontSize: 14, lineHeight: 20 }}>
            {accountLine(state, entry)}
          </T>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4, marginTop: 8 }}>
            <Button small primary title="Reconnect" onPress={() => Linking.openURL(reconnect)} />
            <Button small quiet title="Connections" onPress={() => router.navigate("/connections")} />
          </View>
        </View>
      </View>
    </Box>
  );
}

function Calm({ state, working }: { state: AppState; working: WorkingBot[] }) {
  const { c } = useTheme();
  const busy = new Set(working.map((w) => w.botId));
  return (
    <View style={{ alignItems: "center", paddingTop: 34, paddingBottom: 30, paddingHorizontal: 12 }}>
      <View style={{ flexDirection: "row", gap: 10, justifyContent: "center", flexWrap: "wrap" }}>
        {Object.values(state.bots).map((s) => (
          <Avatar
            key={s.bot.id}
            bot={s.bot}
            face={busy.has(s.bot.id) ? workingFace(s) : "resting"}
            size={44}
            dot={false}
          />
        ))}
      </View>
      <T v="title" style={{ marginTop: 18 }}>
        Nothing needs you
      </T>
      <T color={c.ink2} style={{ fontSize: 15, lineHeight: 22, marginTop: 4, textAlign: "center" }}>
        {calmLine(state, working)}
      </T>
    </View>
  );
}

function WorkingRow({
  working,
  state,
  now,
  first,
}: {
  working: WorkingBot;
  state: AppState;
  now: number;
  first: boolean;
}) {
  const { c } = useTheme();
  const s = state.bots[working.botId];
  const bot = s?.bot;
  if (!s || !bot) return null;
  return (
    <Pressable
      onPress={() => {
        feel.toggle();
        router.push({ pathname: "/job/[id]", params: { id: working.botId } });
      }}
      accessibilityRole="button"
      accessibilityLabel={`${nameOf(state, working.botId)}: ${working.line}`}
      style={{
        flexDirection: "row",
        alignItems: "flex-start",
        gap: 12,
        paddingVertical: 12,
        borderTopWidth: first ? 0 : 1,
        borderTopColor: c.line,
      }}
    >
      <Avatar bot={bot} face={working.waiting ? "need" : workingFace(s)} size={36} ring={c.sunken} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <T style={{ fontFamily: FONTS.semibold, fontSize: 15, lineHeight: 20 }}>{nameOf(state, working.botId)}</T>
          {working.label ? <Chip>{working.label}</Chip> : null}
        </View>
        <T
          lines={1}
          color={working.waiting ? c.need : c.ink2}
          style={{
            fontSize: 14,
            lineHeight: 20,
            marginTop: 3,
            fontFamily: working.waiting ? FONTS.semibold : undefined,
          }}
        >
          {working.line}
        </T>
        <T v="meta" color={c.ink3} style={{ marginTop: 2 }}>
          {workingMeta(working, now)}
        </T>
      </View>
      <ChevronRight size={18} color={c.ink3} style={{ marginTop: 10 }} />
    </Pressable>
  );
}

function UpcomingRow({
  routine,
  state,
  now,
  first,
}: {
  routine: UpcomingRoutine;
  state: AppState;
  now: number;
  first: boolean;
}) {
  const { c } = useTheme();
  const bot = state.bots[routine.botId]?.bot;
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        paddingVertical: 10,
        borderTopWidth: first ? 0 : 1,
        borderTopColor: c.line,
      }}
    >
      {bot ? <Avatar bot={bot} face="resting" size={28} dot={false} /> : null}
      <View style={{ flex: 1 }}>
        <T style={{ fontSize: 14, lineHeight: 20 }} lines={1}>
          ↻ {routine.title}
        </T>
        <T v="meta" color={c.ink3}>
          {nameOf(state, routine.botId)} · {upcomingLabel(routine.upcoming, now)}
        </T>
      </View>
    </View>
  );
}

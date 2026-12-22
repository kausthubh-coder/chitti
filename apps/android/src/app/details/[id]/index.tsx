import { avatarFace } from "@chitti/core/avatar.logic";
import { brandOf } from "@chitti/core/botAccess.logic";
import { botName } from "@chitti/core/bots.logic";
import { activity } from "@chitti/core/chat.logic";
import { pageStatus } from "@chitti/core/livePages.logic";
import { type BotState, JOB_MAX } from "@chitti/core/protocol";
import { lastRun } from "@chitti/core/routineView.logic";
import { describeTrigger } from "@chitti/core/schedule.logic";
import { watchStopReason } from "@chitti/core/signals.logic";
import { summarize } from "@chitti/core/state.logic";
import { voiceSettingsOf, voiceWord } from "@chitti/core/voice.logic";
import { router, useLocalSearchParams } from "expo-router";
import { AudioLines, Bell, LayoutPanelTop, Monitor, Phone, Plug, Plus, Search, ShieldCheck } from "lucide-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { BotEdit } from "../../../features/bots/BotEdit";
import { useUses } from "../../../features/bots/CanUse";
import { opener } from "../../../features/bots/places";
import { calls, onCall, useCall } from "../../../features/call/callStore";
import { startWriting } from "../../../features/chat/Composer";
import { openPage } from "../../../features/pages/PageCard";
import { triggerIcon } from "../../../features/routines/RoutinePage";
import { useBotRules } from "../../../features/rules/BotRules";
import { screens } from "../../../features/screen/screenStore";
import { useChitti, useNow } from "../../../lib/store";
import { FONTS, useTheme } from "../../../lib/theme";
import { useSave } from "../../../lib/useSave";
import { Alert } from "../../../ui/Alert";
import { Avatar } from "../../../ui/Avatar";
import { Brand } from "../../../ui/Brand";
import { Round, T } from "../../../ui/kit";
import { Page } from "../../../ui/Page";
import { ActRow, Group, Note, OpenRow, Problem, Small, SwitchRow } from "../../../ui/rows";
import { WriteCard } from "../../../ui/WriteCard";

const inChat = (id: string) => router.dismissTo({ pathname: "/b/[id]", params: { id } });
const plural = (count: number, thing: string) => `${count} ${thing}${count === 1 ? "" : "s"}`;

export default function Profile() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { state } = useChitti();
  const [editing, setEditing] = useState(false);
  const s = state.bots[id];
  if (!s) return null;
  return (
    <Page title={botName(s.bot)} hero={<Hero s={s} />} aside={<Small title="Edit" onPress={() => setEditing(true)} />}>
      <Body s={s} />
      {editing ? <BotEdit bot={s.bot} onClose={() => setEditing(false)} /> : null}
    </Page>
  );
}

function Hero({ s }: { s: BotState }) {
  const { c } = useTheme();
  const call = useCall();
  const { bot } = s;
  const doing = activity(s, false);
  const acts = [
    {
      label: "Call",
      Icon: Phone,
      off: onCall(call) && call.botId === bot.id,
      run: () => {
        inChat(bot.id);
        void calls.start(bot);
      },
    },
    {
      label: "Screen",
      Icon: Monitor,
      off: false,
      run: () => {
        inChat(bot.id);
        screens.watch(bot.id);
      },
    },
    {
      label: "Search",
      Icon: Search,
      off: false,
      run: () => router.dismissTo({ pathname: "/", params: { find: bot.id } }),
    },
  ];
  return (
    <View style={{ alignItems: "center" }}>
      <Avatar bot={bot} face={avatarFace(s, summarize(s))} size={116} playful />
      <View accessibilityRole="header" style={{ marginTop: 14 }}>
        <T style={{ fontFamily: FONTS.bold, fontSize: 30, lineHeight: 36, letterSpacing: -0.66, textAlign: "center" }}>
          {botName(bot)}
        </T>
      </View>
      {doing ? (
        <T color={c.ink3} style={{ fontSize: 15, lineHeight: 21, textAlign: "center" }}>
          {doing}
        </T>
      ) : null}
      <View style={{ flexDirection: "row", gap: 26, marginTop: 18 }}>
        {acts.map(({ label, Icon, run, off }) => (
          <View key={label} style={{ alignItems: "center", gap: 7, opacity: off ? 0.4 : 1 }}>
            <Round label={label} size={52} onPress={run} disabled={off}>
              <Icon size={22} color={c.ink} strokeWidth={1.75} />
            </Round>
            <View importantForAccessibility="no-hide-descendants">
              <T v="cap" color={c.ink2}>
                {label}
              </T>
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

function Body({ s }: { s: BotState }) {
  const { c } = useTheme();
  const { state } = useChitti();
  const now = useNow(60_000);
  const { off, busy, problem, setProblem, save } = useSave();
  const [asking, setAsking] = useState<"over" | "delete" | null>(null);
  const { bot } = s;
  const name = botName(bot);
  const open = opener(bot.id);
  const routines = Object.values(state.routines).filter((routine) => routine.botId === bot.id);
  const pages = Object.values(state.pages ?? {}).filter((page) => page.botId === bot.id);
  const uses = [...new Set(useUses(bot).map(brandOf))];
  const rules = useBotRules(bot).count;
  const stopAsking = () => {
    setAsking(null);
    setProblem(null);
  };
  return (
    <>
      <WriteCard
        label="What it's for"
        text={bot.job}
        max={JOB_MAX}
        empty="Tell it what to do, what to use and when to ask you first."
        help="It follows this from its next message."
        onSave={(job) => save({ type: "bot.update", botId: bot.id, patch: { job } })}
      />
      {asking ? null : <Problem>{problem}</Problem>}
      {pages.length ? (
        <Group label="Pages">
          {pages.map((page) => (
            <OpenRow
              key={page.id}
              icon={LayoutPanelTop}
              title={page.title}
              sub={page.problem ? undefined : pageStatus(page, now)}
              bad={page.problem ? pageStatus(page, now) : undefined}
              onOpen={() => openPage(page.id)}
            />
          ))}
        </Group>
      ) : null}
      <Group label="Routines">
        {routines.length ? (
          routines.map((routine) => {
            const stopped = routine.enabled ? watchStopReason(state, bot.id, bot.apps, routine.schedule) : null;
            const last = lastRun(state, routine, now);
            const when = `${routine.enabled ? "" : "Paused · "}${describeTrigger(routine.schedule)}`;
            return (
              <OpenRow
                key={routine.id}
                icon={triggerIcon(routine.schedule)}
                title={routine.title}
                sub={last && !last.failed && !stopped ? `${when}\n${last.text}` : when}
                bad={stopped?.text ?? (last?.failed ? last.text : undefined)}
                onOpen={() => open("routine", { key: routine.id })}
              />
            );
          })
        ) : (
          <Note>Nothing on a schedule yet. Ask it, like "every Sunday, tell me what renews this week".</Note>
        )}
        <ActRow
          icon={Plus}
          title="Add a routine"
          onAct={() => {
            startWriting(bot.id, "Set up a routine to ");
            inChat(bot.id);
          }}
        />
      </Group>
      <Group>
        <OpenRow
          icon={Plug}
          title="Can use"
          value={
            uses.length ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                {uses.slice(0, 3).map((app) => (
                  <Brand key={app} name={app} size={24} alone />
                ))}
                {uses.length > 3 ? <T color={c.ink3} style={{ fontSize: 15 }}>{`+${uses.length - 3}`}</T> : null}
              </View>
            ) : (
              "This Mac"
            )
          }
          onOpen={() => open("uses")}
        />
        <OpenRow
          icon={ShieldCheck}
          title="Rules"
          value={rules ? plural(rules, "rule") : "None yet"}
          onOpen={() => open("rules")}
        />
        <OpenRow
          icon={AudioLines}
          title="Voice"
          value={voiceWord(voiceSettingsOf(bot).voice)}
          onOpen={() => open("voice")}
        />
      </Group>
      <Group help="On, its routines make a sound when they finish too. It always tells you when it needs you or finishes what you asked.">
        <SwitchRow
          icon={Bell}
          title="Tell me when it finishes"
          on={bot.tellsWhenDone === true}
          disabled={off}
          onChange={(tellsWhenDone) => save({ type: "bot.update", botId: bot.id, patch: { tellsWhenDone } })}
        />
      </Group>
      <Group>
        <ActRow title="Start over" onAct={() => setAsking("over")} />
        <ActRow title={`Delete ${name}`} danger onAct={() => setAsking("delete")} />
      </Group>
      <Pressable
        onPress={() => open("model")}
        accessibilityRole="button"
        style={{ alignSelf: "center", minHeight: 44, justifyContent: "center", paddingHorizontal: 20 }}
      >
        <T v="meta" color={c.ink3}>
          {`Model  ${Object.values(bot.models ?? {}).some(Boolean) ? "Your choice" : "Automatic"}`}
        </T>
      </Pressable>
      {asking ? (
        <Alert
          art={<Avatar bot={bot} face={asking === "over" ? "resting" : "error"} size={76} />}
          title={asking === "over" ? `Start over with ${name}?` : `Delete ${name}?`}
          act={asking === "over" ? "Start over" : "Delete"}
          danger={asking === "delete"}
          busy={busy}
          problem={problem}
          onClose={stopAsking}
          onAct={async () => {
            const done = await save(
              asking === "over" ? { type: "chat.reset", botId: bot.id } : { type: "bot.delete", botId: bot.id },
            );
            if (!done) return;
            stopAsking();
            if (asking === "over") inChat(bot.id);
            else router.dismissTo("/");
          }}
        >
          {asking === "over"
            ? "It stops what it's doing and forgets this conversation. The messages stay, and so does what it knows about you."
            : `Its chat, files${routines.length ? `, ${plural(routines.length, "routine")}` : ""} and what it knows go too. This can't be undone.`}
        </Alert>
      ) : null}
    </>
  );
}

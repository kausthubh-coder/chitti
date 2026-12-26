import { avatarFace } from "@chitti/core/avatar.logic";
import { brandOf } from "@chitti/core/botAccess.logic";
import { botName } from "@chitti/core/bots.logic";
import { activity } from "@chitti/core/chat.logic";
import { pageStatus } from "@chitti/core/livePages.logic";
import { type BotState, JOB_MAX } from "@chitti/core/protocol";
import { lastRun } from "@chitti/core/routineView.logic";
import { describeTrigger } from "@chitti/core/schedule.logic";
import { watchStopReason } from "@chitti/core/signals.logic";
import { skillTitle } from "@chitti/core/skillMenu.logic";
import { summarize } from "@chitti/core/state.logic";
import { voiceSettingsOf, voiceWord } from "@chitti/core/voice.logic";
import {
  AudioLines,
  Bell,
  Files,
  LayoutPanelTop,
  Monitor,
  Phone,
  Plug,
  Plus,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { revealMessage } from "../../lib/reveal";
import { navigate, useRoute } from "../../lib/router";
import { useChitti, useNow } from "../../lib/store";
import { useSave } from "../../lib/useSave";
import { Avatar } from "../../ui/Avatar";
import { Brand } from "../../ui/Brand";
import { ActRow, Alert, Group, OpenRow, Problem, SwitchRow } from "../../ui/kit";
import { LargePage } from "../../ui/LargePage";
import { WriteCard } from "../../ui/WriteCard";
import { calls } from "../call/callSession";
import { onCall, useCallSession } from "../call/useCall";
import { draftFor } from "../chat/drafts";
import { findInChat } from "../chat/FindChat";
import { ShownFilesPage, useShownFiles } from "../files/ShownFiles";
import { RoutinePage, triggerIcon } from "../routines/RoutinePage";
import { BotRules, useBotRules } from "../rules/BotRules";
import { watch } from "../screen/screenStore";
import { ModelChoice, VoiceChoice } from "./BotChoices";
import { BotEdit } from "./BotEdit";
import { Askers, CanUse, ThingPage, useUses } from "./CanUse";
import { AddSkill, SkillPage } from "./Skills";
import "./profile.css";

export type Place =
  | { name: "files" | "uses" | "rules" | "voice" | "model" | "askers" | "skills" }
  | { name: "routine"; key: string }
  | { name: "thing"; key: string; title: string }
  | { name: "skill"; skill: string };

const TITLES = { files: "Files", rules: "Rules", voice: "Voice", model: "Model", skills: "Add a skill" };

export function BotProfile({ botId, phone, onClose }: { botId: string; phone: boolean; onClose: () => void }) {
  const { state } = useChitti();
  const s = state.bots[botId];
  const route = useRoute();
  const viewingFile = route.name === "bot" && route.page !== undefined;
  const [places, setPlaces] = useState<Place[]>([]);
  const [editing, setEditing] = useState(false);
  const pane = useRef<HTMLElement>(null);
  const openers = useRef<string[]>([]);
  const depth = useRef(0);
  useEffect(() => {
    const deeper = places.length > depth.current;
    const back = places.length < depth.current;
    depth.current = places.length;
    const part = back ? openers.current.splice(places.length)[0] : undefined;
    const target = deeper ? ".lpbar .tap" : part ? `[data-part="${CSS.escape(part)}"]` : null;
    if (target) pane.current?.querySelector<HTMLElement>(target)?.focus({ preventScroll: deeper });
  }, [places]);
  if (!s) return null;
  const { bot } = s;
  const name = botName(bot);
  const place = places.at(-1);
  const open = (next: Place) => {
    openers.current[places.length] = document.activeElement?.closest<HTMLElement>("[data-part]")?.dataset.part ?? "";
    setPlaces([...places, next]);
  };
  const back = () => setPlaces(places.slice(0, -1));
  const inChat = (run: () => void) => () => {
    if (phone) onClose();
    run();
  };
  const page = (title: string, body: ReactNode) => (
    <LargePage key={JSON.stringify(place)} title={title} onBack={back} backLabel="Back">
      <div className="kbody arriving">{body}</div>
    </LargePage>
  );
  const showPlace = (at: Place) => {
    switch (at.name) {
      case "files":
        return page(
          TITLES.files,
          <ShownFilesPage s={s} onShow={(itemId) => inChat(() => revealMessage(botId, itemId))()} />,
        );
      case "uses":
        return page(`What ${name} can use`, <CanUse bot={bot} open={open} />);
      case "askers":
        return page(`Who may message ${name}`, <Askers bot={bot} />);
      case "rules":
        return page(TITLES.rules, <BotRules bot={bot} />);
      case "voice":
        return page(TITLES.voice, <VoiceChoice bot={bot} />);
      case "model":
        return page(TITLES.model, <ModelChoice bot={bot} />);
      case "skills":
        return page(TITLES.skills, <AddSkill bot={bot} />);
      case "skill":
        return page(skillTitle(at.skill, bot.skillTitles), <SkillPage bot={bot} name={at.skill} onGone={back} />);
      case "thing":
        return page(at.title, <ThingPage bot={bot} thing={at.key} onGone={back} />);
      case "routine": {
        const routine = state.routines[at.key];
        return routine
          ? page(routine.title, <RoutinePage key={routine.id} routine={routine} onGone={back} />)
          : page("Routine", <p className="none">This routine is gone.</p>);
      }
    }
  };
  return (
    <aside
      ref={pane}
      className={`${phone ? "pscreen " : ""}pane kpage bot-profile`}
      aria-label={`${name} details`}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented || viewingFile) return;
        if (place) back();
        else onClose();
      }}
    >
      {phone ? <div className="sbar-space" /> : null}
      {place ? (
        showPlace(place)
      ) : (
        <LargePage
          key="profile"
          title={name}
          onBack={phone ? onClose : undefined}
          backLabel="Back to the chat"
          aside={
            <>
              <button type="button" className="kpill" onClick={() => setEditing(true)}>
                Edit
              </button>
              {phone ? null : (
                <button type="button" className="tap" onClick={onClose} aria-label="Close">
                  <X className="i" />
                </button>
              )}
            </>
          }
          hero={<Hero s={s} phone={phone} inChat={inChat} />}
        >
          <Body s={s} open={open} inChat={inChat} onClose={onClose} />
        </LargePage>
      )}
      {editing ? <BotEdit bot={bot} onClose={() => setEditing(false)} /> : null}
    </aside>
  );
}

type InChat = (run: () => void) => () => void;

function Hero({ s, phone, inChat }: { s: BotState; phone: boolean; inChat: InChat }) {
  const call = useCallSession();
  const { bot } = s;
  const doing = activity(s, false);
  const acts = [
    { label: "Call", Icon: Phone, run: () => calls.start(bot.id), off: onCall(call) && call.botId === bot.id },
    { label: "Screen", Icon: Monitor, run: () => watch(bot.id), off: false },
    { label: "Search", Icon: Search, run: findInChat, off: false },
  ];
  return (
    <div className="bighead">
      <Avatar bot={bot} face={avatarFace(s, summarize(s))} size={phone ? 116 : 104} playful />
      <h1>{botName(bot)}</h1>
      {doing ? <p>{doing}</p> : null}
      <div className="roundacts">
        {acts.map(({ label, Icon, run, off }) => (
          <button key={label} type="button" disabled={off} onClick={inChat(run)}>
            <span className="kround">
              <Icon className="i" aria-hidden />
            </span>
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

const plural = (count: number, thing: string) => `${count} ${thing}${count === 1 ? "" : "s"}`;

function Body({
  s,
  open,
  inChat,
  onClose,
}: {
  s: BotState;
  open: (place: Place) => void;
  inChat: InChat;
  onClose: () => void;
}) {
  const { state } = useChitti();
  const now = useNow(60_000);
  const { off, busy, problem, setProblem, save } = useSave();
  const [asking, setAsking] = useState<"over" | "delete" | null>(null);
  const { bot } = s;
  const name = botName(bot);
  const routines = Object.values(state.routines).filter((routine) => routine.botId === bot.id);
  const pages = Object.values(state.pages ?? {}).filter((page) => page.botId === bot.id);
  const uses = [...new Set(useUses(bot).map(brandOf))];
  const rules = useBotRules(bot).count;
  const files = useShownFiles(s, null).total;
  const stopAsking = () => {
    setAsking(null);
    setProblem(null);
  };
  return (
    <div className="kbody">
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
              onOpen={inChat(() => navigate({ name: "bot", botId: bot.id, live: page.id }))}
            />
          ))}
        </Group>
      ) : null}
      <Group label="Routines">
        {routines.length ? (
          routines.map((routine) => {
            const stopped = routine.enabled ? watchStopReason(state, bot.id, bot.apps, routine.schedule) : null;
            const last = lastRun(state, routine, now);
            return (
              <OpenRow
                key={routine.id}
                icon={triggerIcon(routine.schedule)}
                title={routine.title}
                sub={
                  <>
                    <span>{`${routine.enabled ? "" : "Paused · "}${describeTrigger(routine.schedule)}`}</span>
                    {last && !last.failed && !stopped ? <span>{last.text}</span> : null}
                  </>
                }
                bad={stopped?.text ?? (last?.failed ? last.text : undefined)}
                part={routine.id}
                onOpen={() => open({ name: "routine", key: routine.id })}
              />
            );
          })
        ) : (
          <p className="none">Nothing on a schedule yet. Ask it, like "every Sunday, tell me what renews this week".</p>
        )}
        <ActRow
          icon={Plus}
          title="Add a routine"
          onAct={inChat(() => {
            const draft = draftFor(bot);
            if (!draft.read().current.text) draft.edit({ text: "Set up a routine to " });
            requestAnimationFrame(() => document.querySelector<HTMLElement>(".comp textarea")?.focus());
          })}
        />
      </Group>
      <Group>
        <OpenRow
          icon={Files}
          title="Files"
          value={files === 0 ? "None yet" : files}
          part="files"
          onOpen={() => open({ name: "files" })}
        />
        <OpenRow
          icon={Plug}
          title="Can use"
          value={
            uses.length ? (
              <span className="usesmarks">
                {uses.slice(0, 3).map((app) => (
                  <Brand key={app} name={app} small />
                ))}
                {uses.length > 3 ? `+${uses.length - 3}` : null}
              </span>
            ) : (
              "This Mac"
            )
          }
          part="uses"
          onOpen={() => open({ name: "uses" })}
        />
        <OpenRow
          icon={ShieldCheck}
          title="Rules"
          value={rules ? plural(rules, "rule") : "It asks you"}
          part="rules"
          onOpen={() => open({ name: "rules" })}
        />
        <OpenRow
          icon={AudioLines}
          title="Voice"
          value={voiceWord(voiceSettingsOf(bot).voice)}
          part="voice"
          onOpen={() => open({ name: "voice" })}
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
      <button type="button" className="modelrow" data-part="model" onClick={() => open({ name: "model" })}>
        Model <span>{Object.values(bot.models ?? {}).some(Boolean) ? "Your choice" : "Automatic"}</span>
      </button>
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
            if (asking === "over") return inChat(() => undefined)();
            onClose();
            navigate({ name: "home" });
          }}
        >
          {asking === "over"
            ? "It stops what it's doing and forgets this conversation. The messages stay, and so does what it knows about you."
            : `Its chat, files${routines.length ? `, ${plural(routines.length, "routine")}` : ""} and what it knows go too. This can't be undone.`}
        </Alert>
      ) : null}
    </div>
  );
}

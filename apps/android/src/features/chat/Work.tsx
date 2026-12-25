import { avatarFace, workingFace } from "@chitti/core/avatar.logic";
import { botName } from "@chitti/core/bots.logic";
import { activity, andList, handoffLine } from "@chitti/core/chat.logic";
import { type Did as ChatDid, lasted, stepRows } from "@chitti/core/chatRows.logic";
import { countLine, jobView, liveList, nowLine, reasons, resultLine } from "@chitti/core/jobList.logic";
import type { BotState, Command, JobItem, JobList, NoteHandoff, Step } from "@chitti/core/protocol";
import { clock } from "@chitti/core/today.logic";
import { ChevronRight } from "lucide-react-native";
import { type ReactNode, useState } from "react";
import { Pressable, View } from "react-native";
import { feel } from "../../lib/haptics";
import { openChat } from "../../lib/openChat";
import { getClient, useFromChitti, useNow } from "../../lib/store";
import { FONTS, useTheme } from "../../lib/theme";
import { Avatar } from "../../ui/Avatar";
import { T } from "../../ui/kit";
import { Markdown } from "../../ui/Markdown";
import { screens } from "../screen/screenStore";
import { Problem, Quiet } from "./cardParts";

const SHOWN = 20;
const STEPS = { gap: 9, marginLeft: 33, marginBottom: 4 };

function Turn({ open }: { open: boolean }) {
  const { c } = useTheme();
  return (
    <ChevronRight
      size={15}
      color={c.ink3}
      strokeWidth={1.75}
      style={{ transform: [{ rotate: open ? "90deg" : "0deg" }] }}
    />
  );
}

function SmallButton({ label, name, onPress }: { label: string; name?: string; onPress: () => void }) {
  const { c } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={name ?? label}
      hitSlop={6}
      style={({ pressed }) => ({
        alignSelf: "flex-start",
        minHeight: 34,
        justifyContent: "center",
        paddingHorizontal: 14,
        borderRadius: 17,
        backgroundColor: pressed ? c.select : c.bubble2,
      })}
    >
      <T v="cap" style={{ fontSize: 14, lineHeight: 20 }}>
        {label}
      </T>
    </Pressable>
  );
}

function Row({ children, side }: { children: ReactNode; side: ReactNode }) {
  return (
    <View style={{ flexDirection: "row", gap: 12 }}>
      <View style={{ flex: 1 }}>{children}</View>
      {side}
    </View>
  );
}

function Steps({ steps }: { steps: readonly Step[] }) {
  const [all, setAll] = useState(false);
  const rows = stepRows(steps);
  const earlier = all ? 0 : Math.max(0, rows.length - SHOWN);
  return (
    <>
      {earlier ? (
        <Pressable onPress={() => setAll(true)} accessibilityRole="button" hitSlop={10}>
          <Quiet small>{`Show ${earlier} earlier`}</Quiet>
        </Pressable>
      ) : null}
      {rows.slice(earlier).map((row, i) => (
        <Row key={i} side={<Quiet small>{clock(row.at)}</Quiet>}>
          <Quiet>{row.count > 1 ? `${row.title}, ${row.count} times` : row.title}</Quiet>
        </Row>
      ))}
    </>
  );
}

function Fold({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        hitSlop={8}
        onPress={() => {
          feel.toggle();
          setOpen(!open);
        }}
        style={{ alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 3 }}
      >
        <Quiet>{label}</Quiet>
        <Turn open={open} />
      </Pressable>
      {open ? children : null}
    </>
  );
}

function Names({ label, items }: { label: string; items: readonly JobItem[] }) {
  if (!items.length) return null;
  return (
    <Fold label={label}>
      <Quiet small>{items.map(({ name }) => name).join(", ")}</Quiet>
    </Fold>
  );
}

function JobItems({ list, botId }: { list: JobList; botId: string }) {
  const { c } = useTheme();
  const works = useFromChitti(({ state }) => state.bots[botId]?.works);
  const now = useNow();
  const view = useFromChitti(({ state }) => jobView(list, state.cards));
  return (
    <>
      {view.now.map((item) => (
        <Row key={item.name} side={<Quiet small>{lasted(now - item.startedAt!)}</Quiet>}>
          <T color={c.ink} style={{ fontFamily: FONTS.medium, fontSize: 15, lineHeight: 20 }}>
            {works?.some(({ id }) => id === item.workId) ? `${item.name}, with a helper` : item.name}
          </T>
        </Row>
      ))}
      {view.waiting.length ? (
        <Row side={<Quiet small>Waiting for you</Quiet>}>
          <Quiet>{andList(view.waiting.map(({ name }) => name))}</Quiet>
        </Row>
      ) : null}
      <Names label={`${view.left.length} left`} items={view.left} />
      <Names label={`${view.done.length} ${list.verb}`} items={view.done} />
      {reasons(view.notDone).map(({ why, items }) => (
        <Names key={why} label={`${items.length} not ${list.verb}: ${why}`} items={items} />
      ))}
    </>
  );
}

export function ListResult({ list, botId }: { list: JobList; botId: string }) {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  const line = useFromChitti(({ state }) => resultLine(list, state.cards));
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${list.title} ${line}`}
        hitSlop={8}
        onPress={() => {
          feel.toggle();
          setOpen(!open);
        }}
        style={{ alignSelf: "center", flexDirection: "row", alignItems: "center", gap: 4, minHeight: 30 }}
      >
        <T v="meta" color={c.ink3} style={{ flexShrink: 1 }}>
          <T v="meta" color={c.ink2} style={{ fontFamily: FONTS.semibold }}>
            {list.title}
          </T>
          {` ${line}`}
        </T>
        <Turn open={open} />
      </Pressable>
      {open ? (
        <View style={[STEPS, { marginLeft: 4, marginTop: 6 }]}>
          <JobItems list={list} botId={botId} />
        </View>
      ) : null}
    </>
  );
}

export function HandoffNote({ handoff }: { handoff: NoteHandoff }) {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  const other = useFromChitti(({ state }) => state.bots[handoff.with]?.bot);
  const name = other ? botName(other) : handoff.name;
  const record = useFromChitti(({ state }) => state.handoffs[handoff.id]);
  const { lead, tail, wait } = handoffLine(handoff, name);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={[lead, name, tail].filter(Boolean).join(" ")}
        hitSlop={8}
        onPress={() => {
          feel.toggle();
          setOpen(!open);
        }}
        style={{ alignSelf: "center", flexDirection: "row", alignItems: "center", gap: 4, minHeight: 30 }}
      >
        <T v="meta" color={c.ink3} style={{ flexShrink: 1 }}>
          {lead ? `${lead} ` : ""}
          <T v="meta" color={c.ink2} style={{ fontFamily: FONTS.semibold }}>
            {name}
          </T>
          {tail ? ` ${tail}` : ""}
        </T>
        <Turn open={open} />
      </Pressable>
      {open && record ? (
        <View
          style={{
            gap: 10,
            paddingHorizontal: 16,
            paddingVertical: 14,
            borderRadius: 20,
            backgroundColor: c.card,
            borderWidth: 1,
            borderColor: c.line,
          }}
        >
          <Markdown text={record.task} color={c.ink} botId={record.from} />
          <View style={{ height: 1, backgroundColor: c.line }} />
          {record.answer ? (
            <Markdown text={record.answer} color={c.ink} botId={record.to} />
          ) : (
            <Quiet small>{wait}</Quiet>
          )}
          {other ? <SmallButton label={`Open ${name}`} onPress={() => openChat(handoff.with)} /> : null}
        </View>
      ) : null}
    </>
  );
}

function Did({ did }: { did: ChatDid }) {
  return (
    <>
      <Steps steps={did.steps} />
      {did.handoffs.map((handoff) => (
        <HandoffNote key={handoff.id} handoff={handoff} />
      ))}
    </>
  );
}

export const DidPanel = ({ did }: { did: ChatDid }) => (
  <View style={[STEPS, { marginLeft: 4, marginTop: 6 }]}>
    <Did did={did} />
  </View>
);

export function WorkLine({ s, did, streaming }: { s: BotState; did: ChatDid; streaming: boolean }) {
  const { c } = useTheme();
  const now = useNow();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { id: botId, paused } = s.bot;
  const helpers = s.works ?? [];
  const list = paused ? undefined : liveList(s);
  const count = useFromChitti(({ state }) => list && countLine(list, state.cards));
  const doingNow = useFromChitti(({ state }) => list && nowLine(list, state.cards, now));
  const doing = activity(s, false) ?? (s.queue?.length ? "Waiting to start" : list ? "Working" : null);
  if (!s.items.length && !doing) return null;
  if (!doing || (streaming && !open && !list))
    return (
      <View style={{ marginTop: 6 }}>
        <Avatar bot={s.bot} face={doing ? workingFace(s) : avatarFace(s)} size={26} />
      </View>
    );
  const words = paused ? `${botName(s.bot)} is paused` : doing.replace(/…$/, "");
  const under = list && (doingNow || words);
  const stop = async (command: Command) => {
    feel.stop();
    const receipt = await getClient().send(command);
    setError(receipt.ok ? null : receipt.error);
  };
  return (
    <View style={{ marginTop: 8, gap: 6 }}>
      <Pressable
        onPress={() => {
          feel.toggle();
          setOpen(!open);
        }}
        accessibilityRole="button"
        accessibilityLabel={count ? `${count}. ${under}` : words}
        accessibilityState={{ expanded: open }}
        accessibilityLiveRegion="polite"
        hitSlop={8}
        style={{ alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 9, minHeight: 32 }}
      >
        <Avatar bot={s.bot} face={paused ? "resting" : workingFace(s)} size={26} />
        {count ? (
          <View style={{ flexShrink: 1 }}>
            <T color={c.ink} style={{ fontFamily: FONTS.medium, fontSize: 15, lineHeight: 20 }}>
              {count}
            </T>
            <Quiet small>{under}</Quiet>
          </View>
        ) : (
          <T lines={1} color={c.ink3} style={{ flexShrink: 1, fontSize: 14, lineHeight: 20 }}>
            {words}
          </T>
        )}
      </Pressable>
      {open ? (
        <View style={STEPS}>
          {list ? <JobItems list={list} botId={botId} /> : null}
          {list && did.steps.length ? (
            <Fold label="What it did">
              <Did did={did} />
            </Fold>
          ) : (
            <Did did={did} />
          )}
          {helpers.map((work) => (
            <Row
              key={work.id}
              side={
                work.stopping ? null : (
                  <SmallButton
                    label="Stop"
                    name={`Stop ${work.label || "this helper"}`}
                    onPress={() =>
                      void stop({ type: "work.stop", botId, workId: work.id, revision: work.revision ?? 0 })
                    }
                  />
                )
              }
            >
              <View style={{ flexDirection: "row", gap: 8 }}>
                <Avatar bot={s.bot} face="working" size={22} />
                <View style={{ flex: 1 }}>
                  <T color={c.ink} style={{ fontFamily: FONTS.medium, fontSize: 15, lineHeight: 20 }}>
                    {work.label || work.task.split("\n", 1)[0]}
                  </T>
                  <Quiet small>{work.stopping ? "Stopping" : lasted(now - work.startedAt)}</Quiet>
                </View>
              </View>
            </Row>
          ))}
          <View style={{ flexDirection: "row", gap: 8, marginTop: 3 }}>
            <SmallButton label="See its screen" onPress={() => screens.watch(botId)} />
            {s.turn || helpers.length || s.queue?.length ? (
              <SmallButton label="Stop" onPress={() => void stop({ type: "turn.stop", botId })} />
            ) : null}
          </View>
          <Problem error={error} />
        </View>
      ) : null}
    </View>
  );
}

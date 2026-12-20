import { workingFace } from "@chitti/core/avatar.logic";
import { nameOf } from "@chitti/core/bots.logic";
import type { ChatItemOf, Step } from "@chitti/core/protocol";
import { clock, type JobStep, jobOf, jobStatus, minutesLabel } from "@chitti/core/today.logic";
import { router, useLocalSearchParams } from "expo-router";
import {
  Brain,
  Clock,
  Globe,
  Hand,
  type LucideIcon,
  PenLine,
  Search,
  Square,
  Terminal,
  Wrench,
} from "lucide-react-native";
import { useEffect } from "react";
import { View } from "react-native";
import { Card } from "../../features/chat/Cards";
import { Sheet } from "../../features/sheet/Sheet";
import { feel } from "../../lib/haptics";
import { getClient, setJobOnScreen, useChitti, useNow } from "../../lib/store";
import { CardInset, FONTS, useTheme } from "../../lib/theme";
import { Avatar } from "../../ui/Avatar";
import { Button, T } from "../../ui/kit";

const STEP_ICONS: Record<Step["kind"], LucideIcon> = {
  command: Terminal,
  tool: Wrench,
  search: Search,
  edit: PenLine,
  browse: Globe,
  think: Brain,
  you: Hand,
};

export default function JobSheet() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { c } = useTheme();
  const { state, live } = useChitti();
  const now = useNow();
  useEffect(() => {
    setJobOnScreen(id);
    return () => setJobOnScreen(null);
  }, [id]);
  const job = jobOf(state, id);
  const s = state.bots[id];
  if (!job || !s)
    return (
      <Sheet>
        <T>This bot isn't here anymore.</T>
      </Sheet>
    );
  const name = nameOf(state, id);
  const waiting = Boolean(job.card);
  const working = Boolean(s.turn);
  const doing = jobStatus(
    s,
    waiting,
    Object.values(live).some((l) => l.botId === id),
  );
  const lastDone = job.steps.findLastIndex((step) => step.kind !== "you");
  const item: ChatItemOf<"card"> | null = job.card
    ? {
        kind: "card",
        id: job.card.id,
        botId: id,
        card: job.card.card,
        at: job.card.postedAt ?? 0,
        answer: null,
      }
    : null;
  return (
    <Sheet>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingTop: 8 }}>
        <Avatar bot={s.bot} face={waiting ? "need" : working ? workingFace(s) : "resting"} size={40} dot={false} />
        <View style={{ flex: 1 }}>
          <T style={{ fontFamily: FONTS.semibold, fontSize: 17, lineHeight: 22 }}>{name}</T>
          <T color={waiting ? c.need : c.ink3} style={{ fontSize: 14, lineHeight: 18 }}>
            {doing}
          </T>
        </View>
        <Button
          small
          title="Open chat"
          onPress={() => {
            router.back();
            router.push(`/b/${id}`);
          }}
        />
      </View>
      {job.task ? (
        <View style={{ gap: 4 }}>
          <Label>TASK</Label>
          <T style={{ fontFamily: FONTS.semibold, fontSize: 18, lineHeight: 24 }}>{job.task}</T>
          {job.startedAt !== null ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2 }}>
              <Clock size={14} color={c.ink3} />
              <T v="meta" color={c.ink3}>
                Started {clock(job.startedAt)} · running {minutesLabel(now - job.startedAt)}
              </T>
            </View>
          ) : null}
        </View>
      ) : null}
      {item ? (
        <View style={{ gap: 6 }}>
          <Label>WAITING ON YOU</Label>
          <View style={{ backgroundColor: c.sunken, borderRadius: 22, padding: 14 }}>
            <CardInset value>
              <Card item={item} working wide />
            </CardInset>
          </View>
        </View>
      ) : null}
      {job.steps.length ? (
        <View style={{ gap: 2 }}>
          <Label>STEPS</Label>
          {job.steps.map((step, i) => (
            <StepRow key={`${i}-${step.text}`} step={step} last={i === lastDone} />
          ))}
        </View>
      ) : null}
      {job.asks.length ? (
        <View style={{ gap: 6 }}>
          <Label>ASKED ANOTHER BOT</Label>
          {job.asks.map((ask) => {
            const other = state.bots[ask.to]?.bot;
            return (
              <View
                key={ask.id}
                style={{ flexDirection: "row", gap: 10, backgroundColor: c.sunken, borderRadius: 14, padding: 12 }}
              >
                {other ? <Avatar bot={other} face="working" size={26} dot={false} /> : null}
                <View style={{ flex: 1 }}>
                  <T style={{ fontFamily: FONTS.semibold, fontSize: 14, lineHeight: 20 }}>
                    Talking to {nameOf(state, ask.to)}
                  </T>
                  <T color={c.ink2} style={{ fontSize: 14, lineHeight: 20 }}>
                    "{ask.task}"
                  </T>
                  <T v="meta" color={c.ink3}>
                    asked {clock(ask.askedAt)}
                  </T>
                </View>
              </View>
            );
          })}
        </View>
      ) : null}
      {working ? (
        <Button
          small
          quiet
          style={{ alignSelf: "flex-start" }}
          icon={<Square size={13} color={c.ink2} />}
          title={`Stop ${name}`}
          onPress={() => {
            feel.stop();
            getClient().send({ type: "turn.stop", botId: id });
          }}
        />
      ) : null}
    </Sheet>
  );
}

function Label({ children }: { children: string }) {
  const { c } = useTheme();
  return (
    <T color={c.ink3} style={{ fontFamily: FONTS.semibold, fontSize: 12, lineHeight: 16, letterSpacing: 0.3 }}>
      {children}
    </T>
  );
}

function StepRow({ step, last }: { step: JobStep; last: boolean }) {
  const { c } = useTheme();
  const you = step.kind === "you";
  const Icon = STEP_ICONS[step.kind];
  const color = you ? c.need : last ? c.ink : c.ink2;
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 10, paddingVertical: 6 }}>
      <View
        style={{
          width: 24,
          height: 24,
          borderRadius: 8,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: you ? `${c.need}1a` : c.sunken,
        }}
      >
        <Icon size={14} color={you ? c.need : c.ink3} />
      </View>
      <T
        style={{
          flex: 1,
          fontSize: 14,
          lineHeight: 20,
          fontFamily: you ? FONTS.semibold : last ? FONTS.medium : FONTS.regular,
        }}
        color={color}
      >
        {step.text}
      </T>
      {step.at !== null ? (
        <T v="meta" color={c.ink3} style={{ fontSize: 12, lineHeight: 20 }}>
          {clock(step.at)}
        </T>
      ) : null}
    </View>
  );
}

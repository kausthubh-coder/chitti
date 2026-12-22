import { workingFace } from "@chitti/core/avatar.logic";
import { botName } from "@chitti/core/bots.logic";
import { activity } from "@chitti/core/chat.logic";
import { lasted, stepRows } from "@chitti/core/chatRows.logic";
import type { BotState, Command, Step } from "@chitti/core/protocol";
import { clock } from "@chitti/core/today.logic";
import { ChevronRight } from "lucide-react-native";
import { type ReactNode, useState } from "react";
import { Pressable, View } from "react-native";
import { feel } from "../../lib/haptics";
import { getClient, useNow } from "../../lib/store";
import { FONTS, useTheme } from "../../lib/theme";
import { Avatar } from "../../ui/Avatar";
import { T } from "../../ui/kit";
import { screens } from "../screen/screenStore";
import { Problem, Quiet } from "./cardParts";

const SHOWN = 20;
const STEPS = { gap: 9, marginLeft: 33, marginBottom: 4 };

export function Turn({ open }: { open: boolean }) {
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

export function SmallButton({
  label,
  name,
  raised = false,
  onPress,
}: {
  label: string;
  name?: string;
  raised?: boolean;
  onPress: () => void;
}) {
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
        backgroundColor: pressed ? c.select : raised ? c.bubble2 : c.card,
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

export function Worked({ steps, ms }: { steps: readonly Step[]; ms: number }) {
  const [open, setOpen] = useState(false);
  return (
    <View style={{ marginTop: 6 }}>
      <Pressable
        onPress={() => setOpen(!open)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        hitSlop={10}
        style={{ alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 3, minHeight: 28 }}
      >
        <Quiet small>{`Worked ${lasted(ms)}`}</Quiet>
        <Turn open={open} />
      </Pressable>
      {open ? (
        <View style={[STEPS, { marginLeft: 0, marginTop: 4 }]}>
          <Steps steps={steps} />
        </View>
      ) : null}
    </View>
  );
}

export function WorkLine({ s, steps, streaming }: { s: BotState; steps: readonly Step[]; streaming: boolean }) {
  const { c } = useTheme();
  const now = useNow();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { id: botId, paused } = s.bot;
  const helpers = s.works ?? [];
  const doing = activity(s, false) ?? (s.queue?.length ? "Waiting to start" : null);
  if (!doing || (streaming && !open)) return null;
  const words = paused ? `${botName(s.bot)} is paused` : doing.replace(/…$/, "");
  const since = s.turn?.startedAt ?? helpers[0]?.startedAt;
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
        accessibilityLabel={words}
        accessibilityState={{ expanded: open }}
        accessibilityLiveRegion="polite"
        hitSlop={8}
        style={{ alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 9, minHeight: 32 }}
      >
        <Avatar bot={s.bot} face={paused ? "resting" : workingFace(s)} size={24} />
        <T lines={1} color={c.ink2} style={{ flexShrink: 1, fontSize: 15, lineHeight: 20 }}>
          {words}
        </T>
        {since && now - since >= 60_000 ? <Quiet small>{lasted(now - since)}</Quiet> : null}
        <Turn open={open} />
      </Pressable>
      {open ? (
        <View style={STEPS}>
          <Steps steps={steps} />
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

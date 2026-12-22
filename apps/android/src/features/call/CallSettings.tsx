import { runningLines } from "@chitti/core/callRunning.logic";
import { type Bot, CallRunning, type VoiceSettings } from "@chitti/core/protocol";
import { LANGUAGE_CHOICES, SPEED_CHOICES, VOICE_CHOICES, voiceSettingsOf } from "@chitti/core/voice.logic";
import { Check, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react-native";
import { type ReactNode, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { feel } from "../../lib/haptics";
import { getClient } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { T } from "../../ui/kit";
import { calls, useCall } from "./callStore";
import { soundsOf } from "./callStore.logic";

type Choice = { value: string; label: string };
type List = { label: string; value: string; choices: Choice[]; pick: (value: string) => void };

function Row({
  label,
  first = false,
  onPress,
  state,
  children,
}: {
  label: string;
  first?: boolean;
  onPress: () => void;
  state?: { expanded?: boolean; checked?: boolean };
  children?: ReactNode;
}) {
  const { c } = useTheme();
  return (
    <Pressable
      onPress={() => {
        feel.toggle();
        onPress();
      }}
      accessibilityRole={state?.checked === undefined ? "button" : "radio"}
      accessibilityState={state}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        minHeight: 48,
        borderTopWidth: first ? 0 : StyleSheet.hairlineWidth,
        borderTopColor: c.line2,
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <T style={{ flex: 1 }}>{label}</T>
      {children}
    </Pressable>
  );
}

export function HowItsRunning({ running, first = false }: { running: string | null; first?: boolean }) {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  if (!running) return null;
  return (
    <View>
      <Row label="How it's running" first={first} state={{ expanded: open }} onPress={() => setOpen(!open)}>
        <ChevronDown
          size={18}
          color={c.ink3}
          strokeWidth={2}
          style={{ transform: [{ rotate: open ? "180deg" : "0deg" }] }}
        />
      </Row>
      {open ? (
        <View style={{ gap: 4, paddingBottom: 12 }}>
          {runningLines(CallRunning.parse(JSON.parse(running))).map((line) => (
            <T v="meta" key={line} color={c.ink2}>
              {line}
            </T>
          ))}
        </View>
      ) : null}
    </View>
  );
}

export function CallSettings({ bot }: { bot: Bot }) {
  const { c } = useTheme();
  const call = useCall();
  const [picking, setPicking] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const settings = voiceSettingsOf(bot);
  const save = async (change: Partial<VoiceSettings>) => {
    setProblem(null);
    const receipt = await getClient()
      .send({ type: "bot.update", botId: bot.id, patch: { voiceSettings: { ...settings, ...change } } })
      .catch(() => null);
    if (!receipt?.ok) setProblem("That didn't save. Try again.");
  };
  const sounds = soundsOf(call.sound);
  const lists: List[] = [
    {
      label: "Voice",
      value: settings.voice,
      choices: VOICE_CHOICES,
      pick: (voice) => save({ voice: voice as VoiceSettings["voice"] }),
    },
    {
      label: "Speed",
      value: settings.speed,
      choices: SPEED_CHOICES,
      pick: (speed) => save({ speed: speed as VoiceSettings["speed"] }),
    },
    {
      label: "Language",
      value: settings.language,
      choices: LANGUAGE_CHOICES,
      pick: (language) => save({ language: language as VoiceSettings["language"] }),
    },
    ...(sounds.now
      ? [
          {
            label: "Sound",
            value: sounds.now.id,
            choices: sounds.choices.map(({ id, name }) => ({ value: id, label: name })),
            pick: (id: string) => calls.sound(call.generation, id),
          },
        ]
      : []),
  ];
  const list = lists.find((l) => l.label === picking);
  if (list)
    return (
      <View style={styles.pane} accessibilityRole="radiogroup" accessibilityLabel={list.label}>
        <Pressable
          onPress={() => setPicking(null)}
          accessibilityRole="button"
          accessibilityLabel="Back to call settings"
          style={{ flexDirection: "row", alignItems: "center", gap: 4, minHeight: 48, marginLeft: -6 }}
        >
          <ChevronLeft size={20} color={c.ink} strokeWidth={2} />
          <T v="sub">{list.label}</T>
        </Pressable>
        {list.choices.map((choice) => (
          <Row
            key={choice.value}
            label={choice.label}
            state={{ checked: choice.value === list.value }}
            onPress={() => {
              setPicking(null);
              if (choice.value !== list.value) list.pick(choice.value);
            }}
          >
            {choice.value === list.value ? <Check size={18} color={c.ink} strokeWidth={2} /> : null}
          </Row>
        ))}
      </View>
    );
  return (
    <View style={styles.pane}>
      {lists.map((l, i) => (
        <Row key={l.label} label={l.label} first={i === 0} onPress={() => setPicking(l.label)}>
          <T color={c.ink2}>{l.choices.find((choice) => choice.value === l.value)?.label}</T>
          <ChevronRight size={18} color={c.ink3} strokeWidth={2} />
        </Row>
      ))}
      {problem ? (
        <T v="meta" color={c.bad} style={{ paddingVertical: 8 }}>
          {problem}
        </T>
      ) : null}
      <HowItsRunning running={call.running} />
    </View>
  );
}

const styles = StyleSheet.create({ pane: { paddingHorizontal: 18, paddingBottom: 4 } });

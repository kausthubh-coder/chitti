import { clock } from "@chitti/core/call.logic";
import {
  LEVEL_EVERY_MS,
  levelOf,
  NO_LEVELS,
  recordingName,
  VOICE_BITS_PER_SECOND,
  VOICE_SAMPLE_RATE,
  withLevel,
} from "@chitti/core/recording.logic";
import {
  AudioQuality,
  IOSOutputFormat,
  type RecordingOptions,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioPlayer,
  useAudioPlayerStatus,
  useAudioRecorder,
} from "expo-audio";
import { Check, type LucideIcon, Pause, Play, RotateCcw, X } from "lucide-react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Pressable, View } from "react-native";
import { feel } from "../../lib/haptics";
import { useTheme } from "../../lib/theme";
import { T, usePill } from "../../ui/kit";
import type { PickedFile } from "./uploads.logic";

const VOICE: RecordingOptions = {
  isMeteringEnabled: true,
  extension: ".m4a",
  sampleRate: VOICE_SAMPLE_RATE,
  numberOfChannels: 1,
  bitRate: VOICE_BITS_PER_SECOND,
  android: { outputFormat: "mpeg4", audioEncoder: "aac", audioSource: "mic" },
  ios: { outputFormat: IOSOutputFormat.MPEG4AAC, audioQuality: AudioQuality.MAX },
  web: {},
};

type Take = PickedFile & { ms: number };

function Control({
  icon: Icon,
  label,
  onPress,
  filled = false,
}: {
  icon: LucideIcon;
  label: string;
  onPress: () => void;
  filled?: boolean;
}) {
  const { c } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={{ top: 6, bottom: 6, left: 3, right: 3 }}
      style={({ pressed }) => ({
        width: 34,
        height: 34,
        borderRadius: 17,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: filled ? c.me : pressed ? c.select : "transparent",
      })}
    >
      <Icon size={18} color={filled ? c.onMe : c.ink2} strokeWidth={filled ? 2.5 : 2} />
    </Pressable>
  );
}

function Heard({ take, onAgain, onAdd }: { take: Take; onAgain: () => void; onAdd: () => void }) {
  const { c } = useTheme();
  const player = useAudioPlayer(take.uri, { updateInterval: 100 });
  const { playing, currentTime, didJustFinish } = useAudioPlayerStatus(player);
  useEffect(() => {
    if (!didJustFinish) return;
    player.pause();
    void player.seekTo(0);
  }, [didJustFinish, player]);
  const heard = Math.min(1, (currentTime * 1000) / take.ms);
  return (
    <>
      <Control
        icon={playing ? Pause : Play}
        label={playing ? "Pause recording" : "Play recording"}
        onPress={() => {
          feel.toggle();
          if (playing) player.pause();
          else player.play();
        }}
      />
      <View style={{ flex: 1, height: 3, borderRadius: 1.5, overflow: "hidden", backgroundColor: c.line }}>
        <View style={{ width: `${heard * 100}%`, height: 3, backgroundColor: c.ink }} />
      </View>
      <Time ms={currentTime ? currentTime * 1000 : take.ms} />
      <Control icon={RotateCcw} label="Record again" onPress={onAgain} />
      <Control icon={Check} label="Add recording" onPress={onAdd} filled />
    </>
  );
}

function Time({ ms }: { ms: number }) {
  const { c } = useTheme();
  return (
    <T v="meta" color={c.ink2} style={{ minWidth: 38, textAlign: "right", fontVariant: ["tabular-nums"] }}>
      {clock(ms)}
    </T>
  );
}

type Outcome = { onAdd: (file: PickedFile) => void; onClose: () => void; onFail: (why: string) => void };

export function VoiceRecorder(outcome: Outcome) {
  const [round, setRound] = useState(0);
  return <OneTake key={round} {...outcome} onAgain={() => setRound(round + 1)} />;
}

function OneTake({ onAdd, onClose, onFail, onAgain }: Outcome & { onAgain: () => void }) {
  const { c } = useTheme();
  const pill = usePill();
  const recorder = useAudioRecorder(VOICE);
  const [levels, setLevels] = useState(NO_LEVELS);
  const [ms, setMs] = useState(0);
  const [take, setTake] = useState<Take | null>(null);
  const fail = useRef(onFail);
  fail.current = onFail;
  const recording = useRef(false);

  const stop = useCallback(async () => {
    if (!recording.current) return;
    recording.current = false;
    const length = recorder.getStatus().durationMillis;
    await recorder.stop();
    await setAudioModeAsync({ allowsRecording: false });
    if (!recorder.uri) return fail.current("Couldn't save the recording. Try again.");
    setTake({ uri: recorder.uri, name: recordingName(new Date(), "m4a"), ms: length });
  }, [recorder]);

  useEffect(() => {
    let mine = true;
    (async () => {
      const { granted } = await requestRecordingPermissionsAsync();
      if (!mine) return;
      if (!granted) return fail.current("Chitti can't use your microphone. Allow it in the phone's app settings.");
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      if (!mine) return;
      recorder.record();
      recording.current = true;
      feel.commit();
    })().catch(() => mine && fail.current("Couldn't open the microphone. Close other apps that use it."));
    const listen = setInterval(() => {
      if (!recording.current) return;
      const status = recorder.getStatus();
      setLevels((before) => withLevel(before, levelOf(status.metering)));
      setMs(status.durationMillis);
    }, LEVEL_EVERY_MS);
    const away = AppState.addEventListener("change", (state) => {
      if (state === "background") void stop();
    });
    return () => {
      mine = false;
      clearInterval(listen);
      away.remove();
      if (!recording.current) return;
      recording.current = false;
      void (async () => recorder.stop())()
        .catch(() => {})
        .then(() => setAudioModeAsync({ allowsRecording: false }));
    };
  }, [recorder, stop]);

  return (
    <View
      accessibilityLabel="Voice recording"
      style={[
        { flex: 1, minHeight: 44, borderRadius: 22, flexDirection: "row", alignItems: "center", gap: 6, padding: 5 },
        pill,
      ]}
    >
      <Control icon={X} label="Discard recording" onPress={onClose} />
      {take ? (
        <Heard
          take={take}
          onAgain={onAgain}
          onAdd={() => {
            feel.commit();
            onAdd({ uri: take.uri, name: take.name });
          }}
        />
      ) : (
        <>
          <View
            style={{ flex: 1, height: 28, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}
          >
            {levels.map((level, i) => (
              <View
                key={i}
                style={{ width: 2, height: `${10 + level * 90}%`, borderRadius: 1, backgroundColor: c.decline }}
              />
            ))}
          </View>
          <Time ms={ms} />
          <Pressable
            onPress={() => {
              feel.stop();
              void stop().catch(() => fail.current("Couldn't save the recording. Try again."));
            }}
            accessibilityRole="button"
            accessibilityLabel="Stop recording"
            hitSlop={6}
            style={{
              width: 34,
              height: 34,
              borderRadius: 17,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: c.decline,
            }}
          >
            <View style={{ width: 12, height: 12, borderRadius: 2.5, backgroundColor: "#fff" }} />
          </Pressable>
        </>
      )}
    </View>
  );
}

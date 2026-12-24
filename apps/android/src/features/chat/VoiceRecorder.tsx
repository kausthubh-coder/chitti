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
import { noteBars, waveOfLevels } from "@chitti/core/voiceNote.logic";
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
import { ArrowUp, type LucideIcon, Pause, Play, RotateCcw, X } from "lucide-react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Pressable, View } from "react-native";
import { feel } from "../../lib/haptics";
import { useTheme } from "../../lib/theme";
import { Fab, T, usePill } from "../../ui/kit";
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

const WAVE = {
  flex: 1,
  height: 28,
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "space-between",
} as const;

type Take = PickedFile & { ms: number; wave: number[] };

function Control({
  icon: Icon,
  label,
  onPress,
  filled = false,
  disabled = false,
}: {
  icon: LucideIcon;
  label: string;
  onPress: () => void;
  filled?: boolean;
  disabled?: boolean;
}) {
  const { c } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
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
        opacity: disabled ? 0.4 : 1,
      })}
    >
      <Icon size={18} color={filled ? c.onMe : c.ink2} strokeWidth={filled ? 2.5 : 2} />
    </Pressable>
  );
}

function Listen({ take }: { take: Take }) {
  const { c } = useTheme();
  const player = useAudioPlayer(take.uri, { updateInterval: 100 });
  const { playing, currentTime, didJustFinish } = useAudioPlayerStatus(player);
  useEffect(() => {
    if (!didJustFinish) return;
    player.pause();
    void player.seekTo(0);
  }, [didJustFinish, player]);
  return (
    <>
      <Control
        icon={playing ? Pause : Play}
        label={playing ? "Pause" : "Play"}
        onPress={() => {
          feel.toggle();
          if (playing) player.pause();
          else player.play();
        }}
      />
      <View style={WAVE}>
        {noteBars(take.wave, (currentTime * 1000) / take.ms).map(({ height, heard }, i) => (
          <View
            key={i}
            style={{
              width: 2,
              height: `${height}%`,
              borderRadius: 1,
              backgroundColor: heard || !currentTime ? c.ink : c.ink3,
              opacity: heard || !currentTime ? 1 : 0.45,
            }}
          />
        ))}
      </View>
      <Time ms={currentTime ? currentTime * 1000 : take.ms} />
    </>
  );
}

function Time({ ms, live = false }: { ms: number; live?: boolean }) {
  const { c } = useTheme();
  return (
    <T
      v="meta"
      color={live ? c.decline : c.ink2}
      style={{ minWidth: 38, textAlign: "right", fontVariant: ["tabular-nums"] }}
    >
      {clock(ms)}
    </T>
  );
}

type Outcome = {
  busy: boolean;
  onSend: (file: PickedFile) => void;
  onClose: () => void;
  onFail: (why: string) => void;
};

export function VoiceRecorder(outcome: Outcome) {
  const [round, setRound] = useState(0);
  return <OneTake key={round} {...outcome} onAgain={() => setRound(round + 1)} />;
}

function OneTake({ busy, onSend, onClose, onFail, onAgain }: Outcome & { onAgain: () => void }) {
  const { c } = useTheme();
  const pill = usePill();
  const recorder = useAudioRecorder(VOICE);
  const [levels, setLevels] = useState(NO_LEVELS);
  const [ms, setMs] = useState(0);
  const [take, setTake] = useState<Take | null>(null);
  const fail = useRef(onFail);
  fail.current = onFail;
  const recording = useRef(false);
  const heard = useRef<number[]>([]);

  const stop = useCallback(async (): Promise<Take | null> => {
    if (!recording.current) return null;
    recording.current = false;
    const length = recorder.getStatus().durationMillis;
    await recorder.stop();
    await setAudioModeAsync({ allowsRecording: false });
    if (!recorder.uri) throw new Error("The recorder saved nothing.");
    const made = {
      uri: recorder.uri,
      name: recordingName(new Date(), "m4a"),
      ms: length,
      wave: waveOfLevels(heard.current),
    };
    setTake(made);
    return made;
  }, [recorder]);
  const lost = () => fail.current("Couldn't save the recording. Try again.");
  const send = async () => {
    const made = take ?? (await stop());
    if (!made) return;
    feel.commit();
    onSend({ uri: made.uri, name: made.name });
  };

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
      const level = levelOf(status.metering);
      heard.current.push(level);
      setLevels((before) => withLevel(before, level));
      setMs(status.durationMillis);
    }, LEVEL_EVERY_MS);
    const away = AppState.addEventListener("change", (state) => {
      if (state === "background") void stop().catch(() => {});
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
    <>
      <Fab label="Discard voice message" onPress={() => !busy && onClose()}>
        <X size={20} color={busy ? c.ink3 : c.ink} strokeWidth={2} />
      </Fab>
      <View
        accessibilityLabel="Voice message"
        style={[
          { flex: 1, height: 44, borderRadius: 22, flexDirection: "row", alignItems: "center", gap: 8 },
          { paddingRight: 5, paddingLeft: take ? 5 : 17 },
          pill,
        ]}
      >
        {take ? (
          <>
            <Listen take={take} />
            <Control icon={RotateCcw} label="Record again" onPress={onAgain} disabled={busy} />
          </>
        ) : (
          <>
            <View style={WAVE}>
              {levels.map((level, i) => (
                <View
                  key={i}
                  style={{ width: 2, height: `${10 + level * 90}%`, borderRadius: 1, backgroundColor: c.decline }}
                />
              ))}
            </View>
            <Time ms={ms} live />
            <Pressable
              onPress={() => {
                feel.stop();
                void stop().catch(lost);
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
        <Control
          icon={ArrowUp}
          label="Send voice message"
          onPress={() => void send().catch(lost)}
          disabled={busy}
          filled
        />
      </View>
    </>
  );
}

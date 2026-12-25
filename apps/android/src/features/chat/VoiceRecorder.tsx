import { clock } from "@chitti/core/call.logic";
import { LEVEL_EVERY_MS, NO_LEVELS, peakLevel, recordingName, withLevel } from "@chitti/core/recording.logic";
import { noteBars, waveOfLevels } from "@chitti/core/voiceNote.logic";
import { useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import { ArrowUp, type LucideIcon, Pause, Play, X } from "lucide-react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Pressable, View } from "react-native";
import { ChittiNotifications } from "../../../modules/chitti-notifications";
import { feel } from "../../lib/haptics";
import { useTheme } from "../../lib/theme";
import { Fab, T, usePill } from "../../ui/kit";
import type { PickedFile } from "./uploads.logic";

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
    </>
  );
}

function Time({ ms }: { ms: number }) {
  const { c } = useTheme();
  return (
    <T v="meta" color={c.decline} style={{ minWidth: 38, textAlign: "right", fontVariant: ["tabular-nums"] }}>
      {clock(ms)}
    </T>
  );
}

export function VoiceRecorder({
  busy,
  onSend,
  onClose,
  onFail,
  onNote,
}: {
  busy: boolean;
  onSend: (file: PickedFile) => void;
  onClose: () => void;
  onFail: (why: string) => void;
  onNote: (note: string) => void;
}) {
  const { c } = useTheme();
  const pill = usePill();
  const [levels, setLevels] = useState(NO_LEVELS);
  const [ms, setMs] = useState(0);
  const [take, setTake] = useState<Take | null>(null);
  const [ready, setReady] = useState(false);
  const fail = useRef(onFail);
  fail.current = onFail;
  const recording = useRef(false);
  const peaks = useRef<number[]>([]);
  const loudest = useRef(0);
  const sent = useRef(false);

  const stop = useCallback(async (): Promise<Take | null> => {
    if (!recording.current) return null;
    recording.current = false;
    setReady(false);
    try {
      const { uri, ms } = await ChittiNotifications!.voiceTakePause();
      const wave = waveOfLevels(peaks.current.map((peak) => peakLevel(peak, loudest.current)));
      const made = { uri, ms, wave, name: recordingName(new Date(), "wav") };
      setTake(made);
      return made;
    } catch {
      fail.current("Couldn't save the recording. Try again.");
      return null;
    } finally {
      setReady(true);
    }
  }, []);
  const goOn = async () => {
    feel.commit();
    setReady(false);
    try {
      await ChittiNotifications!.voiceTakeResume();
      recording.current = true;
      setTake(null);
    } catch {
      onNote("Couldn't open the microphone. Close other apps that use it.");
    } finally {
      setReady(true);
    }
  };
  const send = async () => {
    const made = take ?? (await stop());
    if (!made) return;
    feel.commit();
    sent.current = true;
    onSend({ uri: made.uri, name: made.name });
  };

  useEffect(() => {
    let mine = true;
    (async () => {
      const { granted } = await ChittiNotifications!.requestMicrophone();
      if (!mine) return;
      if (!granted) return fail.current("Chitti can't use your microphone. Allow it in the phone's app settings.");
      await ChittiNotifications!.voiceTakeStart();
      if (!mine) return;
      recording.current = true;
      setReady(true);
      feel.commit();
    })().catch(() => mine && fail.current("Couldn't open the microphone. Close other apps that use it."));
    const listen = setInterval(() => {
      if (!recording.current) return;
      const status = ChittiNotifications!.voiceTakeStatus();
      if (!status?.recording) return void stop();
      peaks.current.push(status.peak);
      loudest.current = Math.max(loudest.current, status.peak);
      const level = peakLevel(status.peak, loudest.current);
      setLevels((before) => withLevel(before, level));
      setMs(status.ms);
    }, LEVEL_EVERY_MS);
    const away = AppState.addEventListener("change", (state) => {
      if (state === "background") void stop();
    });
    return () => {
      mine = false;
      recording.current = false;
      clearInterval(listen);
      away.remove();
      void ChittiNotifications!.voiceTakeClose(sent.current);
    };
  }, [stop]);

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
            <Pressable
              onPress={() => void goOn()}
              disabled={busy || !ready}
              accessibilityRole="button"
              accessibilityLabel="Keep recording"
              hitSlop={{ top: 12, bottom: 12, left: 6, right: 4 }}
              style={({ pressed }) => ({
                height: 28,
                paddingHorizontal: 10,
                borderRadius: 14,
                justifyContent: "center",
                backgroundColor: c.select,
                opacity: busy ? 0.4 : pressed ? 0.6 : 1,
              })}
            >
              <T v="meta" color={c.ink} style={{ fontVariant: ["tabular-nums"] }}>
                + {clock(take.ms)}
              </T>
            </Pressable>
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
            <Time ms={ms} />
            <Pressable
              onPress={() => {
                feel.stop();
                void stop();
              }}
              disabled={!ready}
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
          onPress={() => void send()}
          disabled={busy || !ready}
          filled
        />
      </View>
    </>
  );
}

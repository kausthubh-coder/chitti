import { nextSpeed, onThisDevice } from "@chitti/core/voiceNote.logic";
import { type AudioPlayer, createAudioPlayer } from "expo-audio";
import { useSyncExternalStore } from "react";
import { fileLink } from "../files/files";
import { IDLE_NOTE, type NotePlay, notePlayed } from "./voiceNotePlayer.logic";

const listeners = new Set<() => void>();
let now = IDLE_NOTE;
let player: AudioPlayer | null = null;
let fetching = false;
let speed = 1;

function publish(next: NotePlay) {
  now = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function speaker() {
  if (player) return player;
  player = createAudioPlayer(null, { updateInterval: 100 });
  player.addListener("playbackStatusUpdate", (status) => {
    if (fetching) return;
    const next = notePlayed(now, status);
    if (next.failed && !now.failed) player?.pause();
    if (next !== now) publish(next);
  });
  return player;
}

export function useVoiceNote(id: string): NotePlay {
  return useSyncExternalStore(subscribe, () => (now.id === id ? now : IDLE_NOTE));
}

export const useNoteSpeed = () => useSyncExternalStore(subscribe, () => speed);

export const voiceNotes = {
  faster() {
    speed = nextSpeed(speed);
    player?.setPlaybackRate(speed);
    for (const listener of listeners) listener();
  },
  async play(note: { id: string; botId: string; path: string }, from: number) {
    const sound = speaker();
    if (now.id === note.id && now.loaded && !now.failed) {
      publish({ ...now, on: true });
      sound.play();
      return;
    }
    fetching = true;
    sound.pause();
    const mine: NotePlay = { ...IDLE_NOTE, id: note.id, at: from, on: true };
    publish(mine);
    try {
      const url = onThisDevice(note) ? note.path : await fileLink(note.botId, note.path, "file");
      if (now.id !== note.id || !now.on) return;
      sound.replace(url);
      sound.setPlaybackRate(speed);
      fetching = false;
      if (now.at > 0) await sound.seekTo(now.at);
      if (now.id === note.id && now.on) sound.play();
    } catch {
      if (now.id === note.id && player === sound) publish({ ...now, on: false, failed: true });
    }
  },
  pause() {
    if (!now.on) return;
    publish({ ...now, on: false });
    player?.pause();
  },
  stop() {
    if (!player) return;
    player.removeAllListeners("playbackStatusUpdate");
    player.remove();
    player.release();
    player = null;
    publish({ ...now, on: false, loaded: false });
  },
  scrub(id: string, at: number) {
    if (now.id !== id) {
      player?.pause();
      publish({ ...IDLE_NOTE, id, at });
      return;
    }
    publish({ ...now, at });
    if (now.loaded) void player?.seekTo(at);
  },
};

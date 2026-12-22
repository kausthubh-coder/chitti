import type { Voice } from "./voice.ts";

export function voiceOf(current: () => Voice | null): Voice {
  const owners = new Map<string, Voice>();
  const pick = () => {
    const voice = current();
    if (!voice) throw new Error("No login can take a call right now.");
    return voice;
  };
  const owner = (session: string) => owners.get(session) ?? pick();
  return {
    async prepare(thread) {
      const voice = pick();
      const session = await voice.prepare(thread);
      owners.set(session, voice);
      return session;
    },
    async start(start, on) {
      const voice = pick();
      const { session } = start.thread;
      const ready = session !== null && owners.get(session) === voice;
      const started = await voice.start(
        ready ? start : { ...start, thread: { ...start.thread, session: null } },
        (event) => {
          if (event.type === "session") owners.set(event.session, voice);
          on(event);
        },
      );
      owners.set(started.session, voice);
      return started;
    },
    speak: (session, text) => owner(session).speak(session, text),
    note: (session, text) => owner(session).note(session, text),
    async stop(session) {
      const voice = owner(session);
      owners.delete(session);
      await voice.stop(session);
    },
  };
}

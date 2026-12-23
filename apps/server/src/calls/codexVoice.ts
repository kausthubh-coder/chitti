import { join } from "node:path";
import type { CallSpeaker } from "@chitti/core/protocol";
import { BLOCKED_RETRY_MS, limitEndsAt } from "../bots/crew.logic.ts";
import type { CodexLive, CodexLiveEvent } from "../harness/codex/codexHarness.ts";
import type { Account, Limits } from "../harness/harness.ts";
import type { FromPeer, ToPeer } from "./codexPeer.ts";
import { fromBytes, toBytes } from "./pcm.logic.ts";
import { type Blocked, type Voice, VoiceBlocked } from "./voice.ts";

export type CodexLogin = {
  live(call: { id: string; sdp: string; prompt: string }, on: (event: CodexLiveEvent) => void): Promise<CodexLive>;
  limits(): Promise<Limits | null>;
  account(): Promise<Account | null>;
};

const PEER = join(import.meta.dir, "codexPeer.ts");
const AT_LIMIT = /usage limit|rate limit|usage_limit|429/i;

export function resetIn(message: string): number | undefined {
  const day = /try again at (.+?)\.?$/i.exec(message.trim())?.[1]?.replace(/(\d)(?:st|nd|rd|th)\b/, "$1");
  const at = day ? Date.parse(day) : Number.NaN;
  return Number.isNaN(at) ? undefined : at;
}

export function codexVoice(label: string, login: CodexLogin, peerCommand = [process.execPath, PEER]): Voice {
  async function whyClosed(message: string): Promise<Blocked> {
    if (!AT_LIMIT.test(message)) return { why: "stopped answering" };
    const now = Date.now();
    const until = resetIn(message) ?? limitEndsAt(await login.limits(), now) ?? now + BLOCKED_RETRY_MS;
    return { why: "is at its limit", until };
  }

  return {
    name: "codex",
    label,
    thinks: null,
    cost: null,
    async blocked() {
      const [account, limits] = await Promise.all([login.account(), login.limits()]);
      if (account && !account.signedIn) return { why: "isn't signed in" };
      const until = limitEndsAt(limits, Date.now());
      return until ? { why: "is at its limit", until } : null;
    },
    async open({ callId, prompt }, on) {
      const heard: Record<CallSpeaker, string> = { you: "", bot: "" };
      const offer = Promise.withResolvers<string>();
      const connected = Promise.withResolvers<void>();
      connected.promise.catch(() => {});
      offer.promise.catch(() => {});
      let live: CodexLive | null = null;
      let ready = false;
      let over = false;
      let failure: string | null = null;

      const stop = () => {
        over = true;
        live?.close();
        peer.kill();
      };
      const lost = (message: string) => {
        if (over) return;
        failure ??= message;
        const error = new Error(message);
        offer.reject(error);
        connected.reject(error);
        if (!ready) return;
        stop();
        void whyClosed(message).then((blocked) => on({ type: "closed", blocked }));
      };

      const peer = Bun.spawn(peerCommand, {
        stdio: ["ignore", "ignore", "inherit"],
        serialization: "advanced",
        ipc(message: FromPeer) {
          if (over) return;
          if (message.type === "offer") offer.resolve(message.sdp);
          else if (message.type === "connected") connected.resolve();
          else if (message.type === "audio") on({ type: "audio", pcm: fromBytes(message.pcm) });
          else lost("The audio connection dropped");
        },
        onExit: () => lost("The audio process stopped"),
      });
      const send = (message: ToPeer) => {
        if (!over) peer.send(message);
      };

      try {
        live = await login.live({ id: callId, sdp: await offer.promise, prompt }, (event) => {
          if (over) return;
          if (event.type === "closed") return lost(event.message);
          if (event.type === "handoff") return on(event);
          heard[event.role] = event.type === "said" ? "" : heard[event.role] + event.text;
          on({ type: event.type, role: event.role, text: event.type === "said" ? event.text : heard[event.role] });
        });
        send({ type: "answer", sdp: live.sdp });
        await connected.promise;
      } catch (error) {
        stop();
        throw new VoiceBlocked(await whyClosed(failure ?? (error instanceof Error ? error.message : String(error))));
      }
      ready = true;
      const { say, note } = live;
      return {
        saysOpener: false,
        hear: (pcm) => send({ type: "mic", pcm: toBytes(pcm) }),
        say: (text) => say(text),
        note: (text) => note(text),
        close: stop,
      };
    },
  };
}

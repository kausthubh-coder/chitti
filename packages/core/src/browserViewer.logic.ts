import {
  type AppState,
  type BrowserInput,
  type BrowserMessage,
  browserResource,
  type Command,
  HUMAN,
  type PageDialog,
} from "./protocol.ts";
import type { screenTimings } from "./timings.logic.ts";

type Hold = Extract<BrowserInput, { type: "hold" }>;
export type BrowserHold = Required<Pick<Hold, "epoch" | "takeoverSeq" | "claimId">> & Pick<Hold, "resume">;
export type BrowserOutcome = Extract<Command, { type: "screen.give" }>["outcome"];
type Frame = Extract<BrowserMessage, { type: "frame" }>;

export function browserHold(state: AppState, botId: string, claimId: string): BrowserHold | undefined {
  const resource = browserResource(botId);
  const takeover = state.takeOvers[resource];
  if (!takeover || state.leases[resource]?.holder !== HUMAN) return undefined;
  return { takeoverSeq: takeover.seq, epoch: takeover.epoch, claimId };
}

export function hasControl(state: AppState, botId: string, control?: BrowserHold) {
  return !!control && browserHold(state, botId, control.claimId)?.takeoverSeq === control.takeoverSeq;
}

export function reopenedHold(state: AppState, botId: string, claimId: string, current?: BrowserHold) {
  const held = browserHold(state, botId, claimId);
  if (!held) return undefined;
  return current?.takeoverSeq === held.takeoverSeq ? current : { ...held, resume: true as const };
}

export function browserViewer(
  send: (message: BrowserInput | { type: "frame.received" }) => void,
  timing: ReturnType<typeof screenTimings>,
  onReady?: (claimId?: string) => void,
) {
  let claim: string | undefined;
  let current: Frame | undefined;
  let displayed: Frame | undefined;
  let switching: string | undefined;
  let tabClosed = false;
  let dialog: PageDialog | null = null;
  let received = 0;
  let acknowledged = 0;
  function acknowledge(until: number) {
    while (acknowledged < until) {
      acknowledged++;
      send({ type: "frame.received" });
    }
  }
  return {
    hold(lease?: BrowserHold) {
      if (lease?.claimId !== claim) {
        claim = lease?.claimId;
        current = undefined;
        displayed = undefined;
        onReady?.();
      }
      if (lease) send({ type: "hold", ...lease });
      if (claim && dialog) onReady?.(claim);
    },
    dialog(next: PageDialog | null) {
      dialog = next;
      if (claim && dialog) onReady?.(claim);
    },
    reset(closed = false) {
      tabClosed = closed;
      onReady?.();
      current = undefined;
      displayed = undefined;
      switching = undefined;
      acknowledge(received);
    },
    frame(frame: Frame, passive = false) {
      tabClosed = false;
      const number = timing.frameReceived();
      const receipt = frame.acknowledge ? ++received : received;
      if (passive) acknowledge(receipt);
      if (displayed && (displayed.viewId !== frame.viewId || displayed.targetId !== frame.targetId)) {
        displayed = undefined;
        onReady?.();
      }
      current = frame;
      return () => {
        acknowledge(receipt);
        if (current?.viewId !== frame.viewId || current?.targetId !== frame.targetId) return;
        if (claim && frame.viewId && frame.viewId !== switching) {
          if (!displayed) onReady?.(claim);
          switching = undefined;
          displayed = frame;
        }
        timing.frameDrawn(number);
      };
    },
    input(event: BrowserInput) {
      if (claim && (event.type === "dialog" || (event.type === "tab" && tabClosed))) return send(event);
      if (!displayed?.viewId || event.type === "hold") return;
      const { viewId, targetId } = displayed;
      if (event.type === "tab") {
        onReady?.();
        switching = viewId;
        displayed = undefined;
      }
      send({
        ...event,
        viewId,
        targetId: event.type === "tab" ? event.targetId : targetId,
        timingId: event.type === "hover" ? undefined : timing.inputSent(),
      });
    },
  };
}

export function textChange(before: string, after: string): { deleted: number; added: string } {
  const [old, next] = [[...before], [...after]];
  let same = 0;
  while (same < old.length && old[same] === next[same]) same++;
  return { deleted: old.length - same, added: next.slice(same).join("") };
}

import type { BrowserInput, BrowserMessage, Command, PageDialog } from "./protocol.ts";
import type { screenTimings } from "./timings.logic.ts";

export type BrowserHold = Required<Pick<Extract<BrowserInput, { type: "hold" }>, "epoch" | "takeoverSeq" | "claimId">>;
export type BrowserOutcome = Extract<Command, { type: "screen.give" }>["outcome"];
type Frame = Extract<BrowserMessage, { type: "frame" }>;

export function browserViewer(
  send: (message: BrowserInput | { type: "frame.received" }) => void,
  timing: ReturnType<typeof screenTimings>,
  onReady?: (claimId?: string) => void,
) {
  let claim: string | undefined;
  let current: Frame | undefined;
  let displayed: Frame | undefined;
  let switching: string | undefined;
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
    reset() {
      onReady?.();
      current = undefined;
      displayed = undefined;
      switching = undefined;
      acknowledge(received);
    },
    frame(frame: Frame, passive = false) {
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
      if (event.type === "dialog" && claim) return send(event);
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

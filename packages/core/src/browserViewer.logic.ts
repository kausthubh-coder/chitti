import type { BrowserInput, BrowserMessage } from "./protocol.ts";
import type { screenTimings } from "./timings.logic.ts";

export type BrowserHold = Required<Pick<Extract<BrowserInput, { type: "hold" }>, "epoch" | "takeoverSeq" | "claimId">>;
type Frame = Extract<BrowserMessage, { type: "frame" }>;

export function browserViewer(
  send: (message: BrowserInput | { type: "frame.received" }) => void,
  timing: ReturnType<typeof screenTimings>,
) {
  let current: Frame | undefined;
  let displayed: Frame | undefined;
  let switching: string | undefined;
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
      displayed = undefined;
      if (lease) send({ type: "hold", ...lease });
    },
    reset() {
      current = undefined;
      displayed = undefined;
      switching = undefined;
      acknowledge(received);
    },
    frame(frame: Frame, passive = false) {
      const number = timing.frameReceived();
      const receipt = frame.acknowledge ? ++received : received;
      if (passive) acknowledge(receipt);
      if (displayed?.viewId !== frame.viewId || displayed?.targetId !== frame.targetId) displayed = undefined;
      current = frame;
      return () => {
        acknowledge(receipt);
        if (current?.viewId !== frame.viewId || current?.targetId !== frame.targetId) return;
        if (frame.viewId && frame.viewId !== switching) {
          switching = undefined;
          displayed = frame;
        }
        timing.frameDrawn(number);
      };
    },
    input(event: BrowserInput) {
      if (!displayed?.viewId || event.type === "hold") return;
      const { viewId, targetId } = displayed;
      if (event.type === "tab") {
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

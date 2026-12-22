import { Phone } from "lucide-react";
import { useChitti } from "../../lib/store";
import { Bubble } from "../../ui/bubbles";
import { calls } from "./callSession";
import { callOf, onCall, useCallClock, useCallSession } from "./useCall";

export function CallButton({ botId, name }: { botId: string; name: string }) {
  const session = useCallSession();
  const { state } = useChitti();
  const time = useCallClock(callOf(state.bots[botId], session.callId));
  if (!onCall(session) || session.botId !== botId)
    return (
      <Bubble
        type="button"
        className="fab"
        aria-label={`Call ${name}`}
        title={`Call ${name}`}
        onClick={() => calls.start(botId)}
      >
        <Phone className="i" />
      </Bubble>
    );
  const open = session.panel === "transcript";
  return (
    <button
      type="button"
      className="calltime"
      aria-expanded={open}
      aria-label={`On a call with ${name}, ${time}. ${open ? "Hide" : "Show"} transcript`}
      onClick={() => calls.show(open ? "none" : "transcript")}
    >
      <Phone className="i s" />
      {time}
    </button>
  );
}

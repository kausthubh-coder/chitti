import type { EventLog } from "../events/eventLog.ts";
import { parseTidy, tidyPrompt } from "./memory.logic.ts";

export type Ask = (prompt: string) => Promise<string>;

export function createTidy(log: EventLog, ask: Ask, newId: () => string) {
  return async function tidy() {
    const state = log.state();
    const facts = Object.values(state.facts);
    if (facts.length < 2 || Object.keys(state.tidy).length) return 0;
    const proposals = parseTidy(await ask(tidyPrompt(facts)), state, newId, Date.now()).filter((proposal) =>
      proposal.factIds.every((id) => state.facts[id] === log.state().facts[id]),
    );
    if (proposals.length) log.append(...proposals.map((proposal) => ({ type: "tidy.proposed" as const, proposal })));
    return proposals.length;
  };
}

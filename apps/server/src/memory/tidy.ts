import type { EventLog } from "../events/eventLog.ts";
import { parseTidy, tidyPrompt } from "./memory.logic.ts";

export type Ask = (prompt: string) => Promise<string>;

export function createTidy(log: EventLog, ask: Ask, newId: () => string) {
  return async function tidy() {
    const state = log.state();
    const pending = new Set(Object.values(state.tidy).flatMap((proposal) => proposal.factIds));
    const facts = Object.values(state.facts).filter((fact) => !pending.has(fact.id));
    if (facts.length < 2) return 0;
    const now = Date.now();
    const proposals = parseTidy(await ask(tidyPrompt(facts, now)), state, newId, now).filter((proposal) =>
      proposal.factIds.every((id) => !pending.has(id) && state.facts[id] === log.state().facts[id]),
    );
    if (proposals.length) log.append(...proposals.map((proposal) => ({ type: "tidy.proposed" as const, proposal })));
    return proposals.length;
  };
}

import type { EventLog } from "../events/eventLog.ts";
import { parseTidy, tidyEvents, tidyPrompt } from "./memory.logic.ts";

export type Ask = (prompt: string) => Promise<string>;

export function createTidy(log: EventLog, ask: Ask, newId: () => string) {
  return async function tidy() {
    const state = log.state();
    const facts = Object.values(state.facts).filter((fact) => !fact.pinned);
    if (facts.length < 2) return 0;
    const now = Date.now();
    let applied = 0;
    for (const change of parseTidy(await ask(tidyPrompt(facts, now)), state)) {
      if (!change.factIds.every((id) => state.facts[id] === log.state().facts[id])) continue;
      const events = tidyEvents(log.state(), change, now, newId);
      if (!events.length) continue;
      log.append(...events);
      applied++;
    }
    return applied;
  };
}

export function applyLeftoverSuggestions(log: EventLog, newId: () => string, now = Date.now()) {
  for (const proposal of Object.values(log.state().tidy)) {
    const events = tidyEvents(log.state(), proposal, now, newId);
    log.append({ type: "tidy.resolved", proposalId: proposal.id, accepted: events.length > 0 }, ...events);
  }
}

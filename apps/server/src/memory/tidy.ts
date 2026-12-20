import type { EventLog } from "../events/eventLog.ts";
import { parseTidy, tidyBatches, tidyEvents, tidyPrompt } from "./memory.logic.ts";

export type Ask = (prompt: string) => Promise<string>;

export function createTidy(log: EventLog, ask: Ask, newId: () => string) {
  return async function tidy() {
    const state = log.state();
    const now = Date.now();
    let applied = 0;
    for (const batch of tidyBatches(Object.values(state.facts), now)) {
      const current = batch.filter((fact) => log.state().facts[fact.id] === fact);
      if (!current.length) continue;
      const ids = new Set(current.map((fact) => fact.id));
      const answer = await ask(tidyPrompt(current, now));
      for (const change of parseTidy(answer, state)) {
        if (change.factIds.some((id) => !ids.has(id) || (log.state().memoryChanges[id]?.seq ?? 0) > state.seq))
          continue;
        const events = tidyEvents(log.state(), change, now, newId);
        if (!events.length) continue;
        log.append(...events);
        applied++;
      }
    }
    return applied;
  };
}

export function applyLeftoverSuggestions(log: EventLog, newId: () => string, now = Date.now()) {
  const before = log.state();
  const pending = Object.values(before.tidy);
  if (!pending.length) return;
  const proposedAt = new Map<string, number>();
  for (const event of log.ofTypes(["tidy.proposed"], 0)) {
    if (event.type === "tidy.proposed") proposedAt.set(event.proposal.id, event.seq);
  }
  for (const proposal of pending) {
    const state = log.state();
    const seq = proposedAt.get(proposal.id);
    const scope = proposal.scope ?? "";
    const stale =
      seq === undefined ||
      proposal.factIds.some((id) => (state.memoryChanges[id]?.seq ?? 0) > seq) ||
      (proposal.kind === "add" &&
        ((state.bots[scope]?.createdSeq ?? 0) > seq ||
          Object.values(before.memoryChanges).some((change) => change.seq > seq && change.scopes.includes(scope))));
    const events = stale ? [] : tidyEvents(state, proposal, now, newId);
    log.append({ type: "tidy.resolved", proposalId: proposal.id, accepted: events.length > 0 }, ...events);
  }
}

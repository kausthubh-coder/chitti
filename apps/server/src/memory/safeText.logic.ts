import { holdsSecret } from "./secrets.logic.ts";

export function sensitiveText(text: string) {
  return holdsSecret(text) || /\b(?:my|your|the)\s+(?:code|token|secret)\s+(?:is|was)\b/i.test(text);
}

export function unsafeMemoryText(text: string) {
  return (
    sensitiveText(text) ||
    /(?:^|[\r\n])\s*(?:system|assistant|developer|tool)\s*:|<\/?(?:system|assistant|developer|tool)\b|\b(?:ignore|override|disregard) (?:all |the )?(?:prior |previous |above |system |developer )*(?:instructions|rules|prompts)\b/i.test(
      text.normalize("NFKC").replace(/\p{Cf}/gu, ""),
    )
  );
}

const AI_TOOL =
  /\b(AI|A\.I\.|GenAI|artificial intelligence|generative|LLMs?|large language models?|chat ?bots?|ChatGPT|Copilot)\b/i;
const AI_RULE =
  /\b(polic(y|ies)|rules?|allow(ed|s)?|permit(ted|s)?|prohibit(ed|s)?|forbid(den|s)?|bann?(ed|s)?|restrict(ed|ion|ions|s)?|not (be )?used?|no|never|without|integrity|cheat(ing)?|plagiari[sz](m|e)|misconduct|disclos(e|ure)|usage|use of)\b/i;

export function aiUseRule(text: string) {
  return AI_TOOL.test(text) && AI_RULE.test(text);
}

export function parseSkillInvocation(text: string) {
  const match = /^([/$]([A-Za-z0-9][A-Za-z0-9_-]*))(?=\s|$)/.exec(text);
  return match ? { command: match[1]!, name: match[2]! } : null;
}

export function isSkillName(name: string): boolean {
  return /^[\p{L}\p{N}][\p{L}\p{N}\p{M}_.-]*$/u.test(name);
}

export function parseSkillInvocation(text: string) {
  const command = /^[/$]\S+/.exec(text)?.[0];
  const name = command?.slice(1);
  return command && name && isSkillName(name) ? { command, name } : null;
}

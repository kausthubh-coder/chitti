export function isSkillName(name: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(name);
}

export function parseSkillInvocation(text: string) {
  const command = /^[/$]\S+/.exec(text)?.[0];
  const name = command?.slice(1);
  return command && name && isSkillName(name) ? { command, name } : null;
}

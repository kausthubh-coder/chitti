import type { SharedSkill } from "./protocol.ts";
import { isSkillName } from "./skillInvocation.logic.ts";

export type SkillOption = { name: string; description: string; bundled: number; builtIn: boolean };

export function skillQuery(text: string): string | null {
  if (!text.startsWith("/")) return null;
  const query = text.slice(1);
  return query === "" || isSkillName(query) ? query : null;
}

export function skillOptions(
  installed: readonly string[],
  library: readonly SharedSkill[],
  query: string,
): SkillOption[] {
  const byName = new Map(library.map((s) => [s.name, s]));
  const q = query.toLowerCase();
  const options = installed.filter(isSkillName).map((name) => {
    const shared = byName.get(name);
    return {
      name,
      description: shared?.description ?? "",
      bundled: shared?.bundledSkills.length ?? 0,
      builtIn: !shared,
    };
  });
  const rank = (o: SkillOption) => {
    const at = o.name.toLowerCase().indexOf(q);
    return at < 0 ? -1 : (o.builtIn ? 2 : 0) + (at === 0 ? 0 : 1);
  };
  return options.filter((o) => rank(o) >= 0).sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

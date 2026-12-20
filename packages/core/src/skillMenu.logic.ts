import type { Bot, SharedSkill } from "./protocol.ts";
import { isSkillName } from "./skillInvocation.logic.ts";

export type SkillOption = { name: string; title?: string; description: string; bundled: number; builtIn: boolean };

export const skillTitle = (name: string, titles?: Bot["skillTitles"]) =>
  titles?.find((v) => v.name === name)?.title || name.replace(/[-_]+/g, " ").trim() || name;

export function skillQuery(text: string): string | null {
  if (!text.startsWith("/")) return null;
  const query = text.slice(1);
  return query === "" || isSkillName(query) ? query : null;
}

export function skillOptions(
  installed: readonly string[],
  library: readonly SharedSkill[],
  query: string,
  titles?: Bot["skillTitles"],
): SkillOption[] {
  const byName = new Map(library.map((s) => [s.name, s]));
  const q = query.normalize("NFC").toLowerCase();
  const options = installed.filter(isSkillName).map((name) => {
    const shared = byName.get(name);
    const title = titles?.find((t) => t.name === name)?.title;
    return {
      name,
      ...(title ? { title } : {}),
      description: shared?.description ?? "",
      bundled: shared?.bundledSkills.length ?? 0,
      builtIn: !shared,
    };
  });
  const rank = (o: SkillOption) => {
    const direct = o.name.normalize("NFC").toLowerCase().indexOf(q);
    const at = direct >= 0 ? direct : (o.title?.normalize("NFC").toLowerCase().indexOf(q) ?? -1);
    return at < 0 ? -1 : (o.builtIn ? 2 : 0) + (at === 0 ? 0 : 1);
  };
  return options.filter((o) => rank(o) >= 0).sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

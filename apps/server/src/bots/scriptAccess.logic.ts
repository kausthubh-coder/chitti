import { isAbsolute, relative, sep } from "node:path";

export const FOLDER_SPELLING = "Give the folder as a full path, like ~/dev/career-ops.";

export function scriptFolderProblem(real: string, home: string): string | null {
  const inside = relative(home, real);
  if (!inside || inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside))
    return "Pick a folder inside his home folder, not the home folder itself.";
  const first = inside.split(sep)[0]!;
  if (first.startsWith(".") || first === "Library")
    return "That folder holds app data, settings or secrets. Pick a project folder instead.";
  return null;
}

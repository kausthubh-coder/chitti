import { newestVersion } from "./codexHome.logic.ts";

export function newestModel(models: readonly string[], family: "sol" | "astra"): string | null {
  const versions = models.flatMap((model) => new RegExp(`^gpt-([\\d.]+)-${family}$`).exec(model)?.[1] ?? []);
  const newest = newestVersion(versions);
  return newest && `gpt-${newest}-${family}`;
}

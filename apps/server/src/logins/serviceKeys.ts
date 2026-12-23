import type { ServiceId } from "./serviceKeys.logic.ts";

export type KeyTest = "works" | "refused" | "no-answer";

export type ServiceKey = {
  id: ServiceId;
  name: string;
  hosts: readonly string[];
  steps: string;
  saved(): Promise<string | null>;
  test(key: string): Promise<KeyTest>;
  keep(key: string): Promise<void>;
};

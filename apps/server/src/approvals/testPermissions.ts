import type { EventLog } from "../events/eventLog.ts";
import { createPermissions } from "./permissions.ts";
import type { AskQuick } from "./quick.ts";

export const testPermissions = (log: EventLog, ask: AskQuick = async () => null) =>
  createPermissions(log, ask, () => crypto.randomUUID());

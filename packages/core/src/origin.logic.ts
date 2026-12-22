import type { RunOrigin } from "./protocol.ts";

export const startedByHim = (origin: RunOrigin) => origin.type === "chat" || origin.type === "card";

export const routineOf = (origin: RunOrigin) => ("routineId" in origin ? origin.routineId : undefined);

export const routineThread = (routineId: string) => `routine:${routineId}`;

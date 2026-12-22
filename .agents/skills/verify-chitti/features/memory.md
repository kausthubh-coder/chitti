# Memory

There is no memory screen. A bot saves short facts with `remember`, a new session reads the list once, and `search` finds everything else.

`bun test apps/server/src/memory apps/server/src/search apps/server/src/bots/badContext.behavior.test.ts apps/server/src/tools/loadedTools.behavior.test.ts` covers the caps, refusals (secrets, guesses, tool claims, permission), replaced facts, search age and warnings, what a message carries, and the size of the loaded tools.

`CHITTI_HARNESS=real bun run e2e:memory` proves it with a real model (see `SKILL.md`). To look at a bot's list in a dev server, read `memory.<bot id>` and `memory.team` in `/api/state`.

`bun test scripts/import-memory.test.ts` covers the one-time import and its undo. Try it only on a copy of a data folder.

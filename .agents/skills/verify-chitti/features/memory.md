# Memory

Open Memory from Settings (the gear at the bottom of the sidebar), or the Memory tab on the phone. Everyone is global; bot tabs show only their own facts. Each fact's ... menu holds Pin, Edit or move, and Forget. Edit or move opens its text and a Belongs to picker. A move keeps the fact's source and date; a text edit marks it "you edited it", today. Duplicates in the destination or Everyone are refused. Pin puts a fact first; Forget removes it.

Run `node scripts/e2e/memory.mjs <webUrl>` on the lab seed. It drives add, move, pin and delete at 390 and 1440 in light and dark, then checks instructions and template creation. Screenshots go to `.agents/reports/memory/`.

Run `bun test apps/server/src/memory apps/server/src/bots/folders.test.ts` for prompt budgets, ranked recall, scope moves, event-cursor notes, memory MCP writes and generated instructions. `memoryNote` takes an event sequence, not a timestamp. `bun test apps/server/src/bots/session.logic.test.ts` and the "resumed sessions hear about new facts" test in `app.test.ts` cover the notes a resumed manager turn and Sol task get. To see it with real models, chat with a bot, add a fact and edit its instructions, chat again, and check `session.started` in the event log stays at one per harness.

On Android, open `chitti://memory`. Tap a fact's ..., then Edit, change its text or Belongs to, Save fact, then open the destination tab. Bot details at `chitti://details/<id>` has Instructions and Save instructions, with About collapsed and only the chosen skills shown until you open the picker. New bot has template and memory source buttons. Point the emulator at the checkout's isolated dev server before driving.

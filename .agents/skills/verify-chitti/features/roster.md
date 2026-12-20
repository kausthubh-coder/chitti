# Home roster

## Sub-features

- The home is a Grok-style roster: three pinned bots as big faces, then every other bot as a row with its name, time and one preview line. There is no Today page.
- `roster()` in `packages/core/src/bots.logic.ts` picks the pins: the primary bot, then sidebar pins (web), then the oldest bots. With three bots or fewer there is no pinned row.
- A bot that needs him leads its preview with "Needs you ·" in red (`previewLine()`), and its face shows the red dot.
- The phone's Bots tab carries the red count of everything waiting (`todayOf().count`).
- `/today` and `/` fall back to home. On desktop, home opens the first bot in the list.

## How to get to it (user POV)

Phone and Android: the first dock tab, Bots. Desktop: the sidebar.

## Driving it

`node scripts/e2e/roster.mjs [webUrl]` on a lab seed (six bots). It checks three pins, the row count, a "Needs you ·" preview, a pin opening its chat, no Today row or tab, and `/today` landing on a chat, at 1440 and 390 in light and dark. Screenshots land in `.agents/reports/roster/`. Run `bun test packages/core/src/bots.logic.test.ts` for the pin order.

On Android, open the app: the Bots tab shows the same pins and rows (`apps/android/src/app/(tabs)/index.tsx`).

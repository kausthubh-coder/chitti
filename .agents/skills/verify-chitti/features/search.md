# Search

## Sub-features

The search box sits under the chat list. Typing replaces the list with bots, matching messages, cards, calls and files grouped by chat (`GET /api/search?q=`, from two letters) and settings pages. The best match comes first. "the" finds nothing, "dentsit" finds "dentist".

A message, card or call opens its chat at that item, also when it is older than the 300 loaded ones. A file opens. An answered card draws nothing in the chat, so the chat opens at its place.

Search inside one chat is in the bot's profile on the web (Search).

## How to get to it (user POV)

Ctrl K on desktop, or tap Search at the bottom of the list. On Android, tap Search on the list.

## Prove it

- `bun run build`, then `bun scripts/e2e/search.ts [firefox]`: finds and lands on an old message, a card and a call, opens a file, and checks that "the" finds nothing. Screenshots land in `.agents/reports/grok-runtime/search/`.
- `bun test packages/core/src/search.logic.test.ts apps/server/src/search`: queries with their exact top result.
- `bun scripts/e2e/search-speed.ts`: 8,000 items and 20 MB of files over HTTP. p95 must stay under 100 ms. Run it when the Mac is calm.

## Driving it with Playwright

On the lab seed: `page.keyboard.press("Control+k")`, `page.getByRole("textbox", { name: "Search bots and messages" }).fill("dentist")`, wait for `.hit`, Enter, `waitForURL(/\/b\/errands$/)`.

## Gotchas

Arrow down moves into the results; Escape clears the box and brings the list back. Desktop keeps the results open after you pick one. The lab has no calls, files or old messages; the drive above makes its own.

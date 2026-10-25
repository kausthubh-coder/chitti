# Bots

## Sub-features

- Sidebar: logo, search (Ctrl K), new bot; bots sorted needs-you, working, done; status dot on the blob; blobs breathe, blink, bob, hop and watch the pointer.
- New bot sheet: name (lowercase, digits, dashes), what it's for, apps it can use, template and memoryFrom selections.
- Details pane (click the name pill): About collapsed (edit and blur saves), Instructions with Save instructions (regenerates the bot's AGENTS.md), routines, apps, the bot's chosen skills (Choose skills opens the full picker), memory and delete.
- Phone (≤700px): list with logo header, round floating buttons; chat with a floating back button.

## How to get to it (user POV)

"+" next to Search; the bot's name pill in its chat.

## Driving it with Playwright

`page.getByRole("button", { name: "New bot" }).first().click()`, `getByPlaceholder("money")`, `getByRole("button", { name: "Create money" })`, then `page.waitForURL(/\/b\/money$/)`.

`node scripts/e2e/memory.mjs <webUrl>` saves instructions and checks the generated AGENTS.md, then creates a Study template bot reading school memory at both widths and themes.

## Gotchas

- Each new bot gets a folder in `<CHITTI_HOME>/bots/<id>/` with AGENTS.md and CLAUDE.md.

# Bots

## Sub-features

- Sidebar: logo, search (Ctrl K), new bot; bots sorted needs-you, working, done; status dot on the blob; blobs breathe, blink, bob, hop and watch the pointer.
- New bot sheet: name (lowercase, digits, dashes), what it's for, apps it can use.
- Details pane (click the name pill): about (edit and blur saves), apps, delete.
- Phone (≤700px): list with logo header, round floating buttons; chat with a floating back button.

## How to get to it (user POV)

"+" next to Search; the bot's name pill in its chat.

## Driving it with Playwright

`page.getByRole("button", { name: "New bot" }).first().click()`, `getByPlaceholder("money")`, `getByRole("button", { name: "Create money" })`, then `page.waitForURL(/\/b\/money$/)`.

## Gotchas

- Each new bot gets a folder in `<CHITTI_HOME>/bots/<id>/` with AGENTS.md and CLAUDE.md.

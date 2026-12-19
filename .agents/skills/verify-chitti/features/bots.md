# Bots

## Sub-features

- Sidebar: logo, search (Ctrl K), new bot; bots sorted needs-you, working, done; at the bottom your row (K, name, "on this Mac" or your Tailscale login) opens the menu with the Mac dashboard, T3 Code and Theme, and the gear opens Settings (its Appearance section holds the Glass UI (Beta) choice of Off, Critly or Plain: off by default, saved per browser in localStorage `chitti-glass`; Critly and Plain set `data-glass="critly"` or `"plain"` on `<html>` and turn every glass surface into that take on bubble glass, with refraction on Chromium and frost plus the bubble rim on Safari and Firefox); status dot on the blob; blobs breathe, blink, bob, hop and watch the pointer.
- New bot sheet: describe the work or pick a template to get an editable name. Chrome and Mac apps need no account selection. Choose individual accounts, enabled plugins and memory sources.
- Details pane (click the name pill): the name with a pencil to rename it (Enter or blur saves, Escape cancels, empty goes back to the id; a name or id another bot has is refused), what it's for under the name (click it to edit; Enter or blur saves, Escape cancels; empty shows Add what it's for), Instructions with Save instructions and Cancel shown only after an edit (Save regenerates the bot's AGENTS.md), routines, apps, the bot's chosen skills, memory and delete. The Add skills button beside Skills opens Search skills. Done closes the picker.
- Phone (≤700px): list with logo header, round floating buttons; chat with a floating back button.

## How to get to it (user POV)

On desktop, click New bot next to Search. On mobile web, open Bots from the dock, then tap New bot. Open a bot's details from the name pill in its chat.

## Driving it with Playwright

`page.getByRole("button", { name: "New bot" }).first().click()`, `getByPlaceholder("money")`, `getByRole("button", { name: "Create money" })`, then `page.waitForURL(/\/b\/money$/)`.

In the fake lab, enter just a first request such as "Draft a LinkedIn headline". Tap Create and send. Check that the new chat has one user message and a reply and the bot has no standing purpose or grants.

In the fake lab, enable T3 Code in Connections. Enter "Review pull requests" in What it's for. Check that the name suggests `coder` in a fresh lab and nothing is selected. Choose T3 Code and Gmail personal, create the bot, then check `/api/state`. Its apps should be exactly `gmail/personal` and `plugin.t3`. Create another bot with just a purpose and check that its apps are empty.

`node scripts/e2e/memory.mjs <webUrl>` saves instructions and checks the generated AGENTS.md, opens and closes the skills picker, then creates a Study template bot reading school memory at both widths and themes.

## Gotchas

- Renaming sets `bot.name` only. Routes (`/b/<id>`), folders, memory scopes, routines and sessions keep the id; labels use the name, so after a rename the composer is `getByLabel("Message <name>")` and the pill is `"<name>: details"`.

- Each new bot gets a folder in `<CHITTI_HOME>/bots/<id>/` with AGENTS.md and CLAUDE.md.

# Bots

## Sub-features

- Sidebar: logo, search (Ctrl K), new bot; bots sorted needs-you, working, done; at the bottom your row (K, name, "on this Mac" or your Tailscale login) opens the menu with the Mac dashboard, T3 Code and Theme, and the gear opens Settings (Appearance holds Bubble glass (Beta), see `glass.md`); the avatar shows the bot's face (below).
- Avatar faces: `avatarFace()` in `packages/core/src/avatar.logic.ts` picks one of ten faces from the bot's state: resting, thinking, working, helpers, need, calling, listening, speaking, error, offline. The web avatar carries it as `data-face` on `.av`. Only thinking, working, helpers, calling and speaking loop, and only at 28px or larger. The others play one move on arrival, then hold still. Reduced motion holds every face still. There are no status rings and no green working dot: the orange dot (`.st.need`) shows only for need and calling. On a web call the eyes and mouth follow the bot's audio. Android switches to speaking while captions show the bot talking.
- New bot sheet (`form.new-bot`): a face preview, Name (placeholder "money", suggested from What it's for and editable), Bot color and Bot shape radios (Round, Soft square, Pebble), What it's for, and Add a first request. Access holds Plugins, Accounts (each account picked one by one, plus Connect an account), the On the Mac rows (Chrome On/Off, Mac apps Ask/Off, Downloads Ask/Allow/Never; new bots default Downloads to Ask), Memory (other bots whose facts it reads) and Inbox (who can send it handoffs, shown when Handoffs is on and other bots exist). "Make this my primary bot" shows while no bot is primary and starts checked for the first bot. The button reads `Create <name>`, or Create and send with a first request. There is no template picker. While the Mac saves, the sheet shows the thinking face and Hide setup.
- Details pane (click the name pill), in Grok Bot's order of sections: the face, the name with a pencil to rename it (Enter or blur saves, Escape cancels, empty goes back to the id; a name or id another bot has is refused) and What it's for (click to edit; empty shows Add what it's for). Then Chat: the switches "Pin to the top" and "Show in the sidebar", and Primary bot (Make primary, then Replace and Cancel). Access: the radiogroups Chrome, Mac apps, Downloads and Script internet, then Accounts, Plugins, Logins, Phone and Bot inbox rows (Give access or Remove access per account and plugin). Always allowed lists what the bot does without asking (forms set to Allow, logins set to Always) with Remove. Instructions has Save instructions and Cancel only after an edit (Save regenerates the bot's AGENTS.md). Then Voice, Calls and assistant (see `calls.md`), Memory, Skills (Add skills opens Search skills; Done closes it), Routines, Advanced (Models, Chrome recovery history) and Delete bot (Keep it or Delete).
- Phone (≤700px): list with logo header, round floating buttons; chat with a floating back button.

## How to get to it (user POV)

On desktop, click New bot next to Search. On mobile web, open Bots from the dock, then tap New bot. Open a bot's details from the name pill in its chat.

## Driving it with Playwright

`page.getByRole("button", { name: "New bot" }).first().click()` (on 390 open Bots from the dock first), `getByPlaceholder("money")`, `getByRole("button", { name: "Create money" })`, then `page.waitForURL(/\/b\/money$/)`. Access sections open with `getByRole("button", { name: /^Accounts/ })`, `/^Memory/` and `/^Inbox/`. On the Mac rows are radiogroups named Chrome, Mac apps and Downloads.

`bun scripts/e2e/first-bot.ts [firefox]` (see `SKILL.md`) is the creation journey. `/api/state` must show the chosen `color`, `blob`, `screenAccess`, `memoryFrom` and `primary`, empty `apps` unless picked, and no `template`.

In the fake lab, enable T3 Code in Connections. Enter "Review pull requests" in What it's for. Check that the name suggests `coder` in a fresh lab and nothing is selected. Choose T3 Code and Gmail personal, create the bot, then check `/api/state`. Its apps should be exactly `gmail/personal` and `plugin.t3`. Create another bot with just a purpose and check that its apps are empty.

Faces on the lab seed: school, infra, inbox and cto show need with the orange dot, research shows working, errands shows resting. Read them with `page.locator(".av[data-face]")`. `bun test packages/core/src/avatar.logic.test.ts` checks that each face agrees with the list status.

`node scripts/e2e/memory.mjs <webUrl>` saves instructions and checks the generated AGENTS.md, opens and closes the skills picker, then creates a bot reading school's memory at both widths and themes.

## Gotchas

- Renaming sets `bot.name` only. Routes (`/b/<id>`), folders, memory scopes, routines and sessions keep the id; labels use the name, so after a rename the composer is `getByLabel("Message <name>")` and the pill is `"<name>: details"`.

- Each new bot gets a folder in `<CHITTI_HOME>/bots/<id>/` with AGENTS.md and CLAUDE.md.

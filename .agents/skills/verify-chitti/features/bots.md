# Bots

## Sub-features

- The chat list is in `roster.md`. The list and the header show the bot's face (below).
- Avatar faces: `avatarFace()` in `packages/core/src/avatar.logic.ts` picks one of ten faces from the bot's state: resting, thinking, working, helpers, need, calling, listening, speaking, error, offline. The web avatar carries it as `data-face` on `.av`. Only thinking, working, helpers, calling and speaking loop, and only at 28px or larger. The others play one move on arrival, then hold still. Reduced motion holds every face still. There are no status rings or dots on the face. The list has its own blue and red dots. On a web call the eyes and mouth follow the bot's audio. Android switches to speaking while captions show the bot talking.
- New bot sheet (`form.new-bot`): a face preview, Name (placeholder "money", suggested from the job and editable), Bot color and Bot shape radios (Round, Soft square, Pebble), Job, and Add a first request. Access holds Plugins, Accounts (each account picked one by one, plus Connect an account), the On the Mac rows (Chrome On/Off, Mac apps Ask/Off, Downloads Ask/Allow/Never; new bots default Downloads to Ask), and Inbox (who can send it handoffs, shown when Handoffs is on and other bots exist). "Make this my primary bot" shows while no bot is primary and starts checked for the first bot. The button reads `Create <name>`, or Create and send with a first request. There is no template picker. While the Mac saves, the sheet shows the thinking face and Hide setup.
- Profile (click the face and name in the chat header; a side panel on desktop, a page on phones): the face, the name (click to rename; Enter or blur saves, Escape cancels, empty goes back to the id; a name or id another bot has is refused) and the first line of its job (click to open Job). Then Call, Screen, Search (inside this chat) and Activity. Six rows open one part each: Job (one text; Save job and Cancel appear after an edit), Access and plugins (the radiogroups Chrome, Mac apps, Downloads and Script internet, then Accounts, Plugins, Logins, Phone and Bot inbox, Coding, and Always allowed with Remove), Routines, Skills, Voice and calls (see `calls.md`), and Advanced (Primary bot, Models). Below them are the switches Pin and Hide until it needs you, then Start over (stops the work and starts a new conversation; the messages and memory stay; refused during a call) and Delete bot. Both ask first, with Cancel. Escape goes back one level.
- Phone web (≤700px): the list, a chat and the profile are full pages that slide, with Back at the top left.

## How to get to it (user POV)

New bot is the pencil button at the right end of the bar under the list. Open a bot's profile from its face and name at the top of its chat, or from Details in the row menu.

## Driving it with Playwright

`page.getByRole("button", { name: "New bot" }).first().click()` (on 390 go to `/` first), `getByPlaceholder("money")`, `getByRole("button", { name: "Create money" })`, then `page.waitForURL(/\/b\/money$/)`. Access sections open with `getByRole("button", { name: /^Accounts/ })` and `/^Inbox/`. On the Mac rows are radiogroups named Chrome, Mac apps and Downloads.

`bun scripts/e2e/first-bot.ts [firefox]` (see `SKILL.md`) is the creation journey. `/api/state` must show the chosen `color`, `blob`, `screenAccess` and `primary`, empty `apps` unless picked, and no `template`.

In the fake lab, enable T3 Code in Settings. Enter "Review pull requests" in Job. Check that the name suggests `coder` in a fresh lab and nothing is selected. Choose T3 Code and Gmail personal, create the bot, then check `/api/state`. Its apps should be exactly `gmail/personal` and `plugin.t3`. Create another bot with just a job and check that its apps are empty.

Faces on the lab seed: school, infra, inbox and cto show need, research shows working, errands shows resting. Read them with `page.locator(".av[data-face]")`. `bun test packages/core/src/avatar.logic.test.ts` checks that each face agrees with the list status.

`bun apps/web/e2e/botAccess.ts` opens every part of the profile at both widths and themes: accounts, a plugin, phone tools, login rules, the job and skills.

## Gotchas

- Renaming sets `bot.name` only. Routes (`/b/<id>`), folders, memory scopes, routines and sessions keep the id; labels use the name, so after a rename the composer is `getByLabel("Message <name>")` and the header button is `"<name>: details"`.

- Each new bot gets a folder in `<CHITTI_HOME>/bots/<id>/` with its skills. Chitti writes no AGENTS.md there and no harness loads one: the job is in the system prompt.

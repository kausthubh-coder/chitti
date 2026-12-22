# Bots

## Sub-features

- The chat list is in `roster.md`. The list and the header show the bot's face (below).
- Avatar faces: `avatarFace()` in `packages/core/src/avatar.logic.ts` picks the face from the bot's state. The poses, cues and springs of every face are in `facePoses.ts`; `FacePlayer` and `FaceStage` in `facePlayer.logic.ts` play them, one body turn at a time across the whole screen. The web draws them in `apps/web/src/ui/liveFace.ts` and carries the state as `data-face` on `.av`. Android springs and draws them in Kotlin (`apps/android/modules/chitti-face`); change `faceDraw.logic.ts` and `FaceDrawing.kt` together. Faces below 28 px have no brows or mouth, and a resting one that small doesn't move. With reduced motion every face holds its pose.
- Accessories: `bot.accessory` is one of the ten in `packages/core/src/accessories.logic.ts`, or none. Set one with `bot.update`: `{"accessory":"monocle"}`, and take it off with `null`. Check it on all three shapes, light and dark, at 24, 44 and 120 px.
- The 120 px profile face plays: tap it (it squashes, smiles, tips its hat), tap it three times fast, or drag it and let go.
- New bot (web): one ready-made bot fills the page, and he swipes or uses the arrow keys to see the next (`packages/core/src/readyBots.logic.ts`). `Start chat` makes the one on screen. The last page is his own: a name, color, shape and accessory, and `Create`. The chat opens and the bot asks him what it needs. It starts with no accounts and asks before it acts. Android still has the older sheet with a job, Access, Inbox and a first request.
- Profile on the web (click the face and name in the chat header; a side panel on desktop, a page on phones), top to bottom: the face and name, with Edit for name, color, shape and accessory; Call, Screen and Search; What it's for (tap to write, Done saves, Escape drops it; a job longer than `JOB_MAX` is shown whole and says how much is over); Routines; Can use (accounts, this Mac, apps and tools, Who may message it, skills, and Give it something else); Rules (this bot's rules, the ones for every bot, Add a rule, and what it may use on this Mac); Voice; Tell me when it finishes; Model; Start over; Delete. The last two ask first. Escape goes back one level. Android still has Job, Access and plugins, Routines, Skills, Voice and calls, and Advanced.
- Phone web (≤700px): the list, a chat and the profile are full pages that slide, with Back at the top left.

## How to get to it (user POV)

New bot is the round + at the top right of the list on desktop, and the pencil at the right end of the bar under the list on a phone. Open a bot's profile from its face and name at the top of its chat, or from Details in the row menu.

## Driving it with Playwright

`bun run build`, then `bun scripts/e2e/new-bot.ts`, `profile.ts` and `skills.ts` (add `firefox`). By hand: `getByRole("button", { name: "New bot" }).first().click()` (on 390 go to `/` first), then `getByRole("button", { name: "Start chat" })`, or `Make your own`, a name and `Create`. `/api/state` must show the chosen `color`, `blob`, `accessory` and `screenAccess`, and no accounts.

Faces on the lab seed: school, infra, inbox and cto show need, research shows working, errands shows resting. Read them with `page.locator(".av[data-face]")`. `bun test packages/core/src/avatar.logic.test.ts` checks that each face agrees with the list status. `facePlayer.logic.test.ts` checks turns, knocks and pokes; `accessories.logic.test.ts` checks the accessories.

## Gotchas

- Renaming sets `bot.name` only. Routes (`/b/<id>`), folders, memory scopes, routines and sessions keep the id; labels use the name, so after a rename the composer is `getByLabel("Message <name>")` and the header button is `"<name>: details"`.

- Each new bot gets a folder in `<CHITTI_HOME>/bots/<id>/` with its skills. Chitti writes no AGENTS.md there and no harness loads one: the job is in the system prompt.

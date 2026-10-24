# Cards

## Sub-features

- Question: lettered options A to E; picking one echoes "B. <label>" as his message and the bot continues.
- Approval: flag "Approve to pay/submit/send", rows, an optional "What will be submitted" box (`preview`, Markdown, scrolls), confirm and decline; approving adds the quiet line "You approved $12.20".
- Blocked: "Needs you", a live preview of the Mac's screen (`/api/screen.jpg`, refreshed every 1.5s while visible), Take over, "I approved it".
- Take over: a full-screen view of the Mac over Screen Sharing (`/vnc`, sign-in from the keychain item `box-dashboard-vnc`); Cancel releases without telling the bot, "Give back to <bot>" answers its card with how long he held it and resumes the bot. Bots holding the Mac's apps pause; bots in their own Chrome tab keep going.
- Watch: the monitor button in the chat header opens the same screen view-only, with Take over.
- A bot with an open card sorts to the top with an orange dot and an orange time.

## How to get to it (user POV)

Open the bot that needs you; the card is the last thing in its chat.

## Driving it with Playwright

`page.locator(".opt", { hasText: "LinkedIn Job Alerts" }).click()`; take over is `getByRole("button", { name: "Take over", exact: true })`, then wait for `.macscreen.connected` and click `getByRole("button", { name: "Give back to school" })`; the fake harness's `blocked: <reason>` posts a blocked card through `need_you` and takes the apps lease; `page.getByRole("button", { name: "Pay $12.20", exact: true }).click()`. With the fake harness, `ask: Question? | A, B, C` and `approve: Pay $5?` make it post real cards through the MCP tools; `submit: Title? | <markdown>` posts a submit card with that preview.

## Gotchas

- A card the bot is still waiting on (its tool call is open) resolves that call; an older card starts a new turn with the answer.

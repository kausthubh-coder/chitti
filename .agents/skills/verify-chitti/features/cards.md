# Cards

## Sub-features

- Question: lettered options A to E; picking one echoes "B. <label>" as his message and the bot continues.
- Approval: flag "Approve to pay/submit/send", rows, an optional "What will be submitted" box (`preview`, Markdown, scrolls), confirm and decline; approving adds the quiet line "You approved $12.20".
- Email approval: "Approve to send email", From/To/Cc, then the subject and body (scrolls). Comes from a Gmail send through `use_account` or `request_approval` with `email`. Approving adds "You approved sending "<subject>"".
- Merge approval: "Approve to merge", the PR box (repo #n, title, head → base, +/- lines, files, checks dot), Merge #n, Don't and GitHub. Approving adds "You approved merging PR #n".
- Dynamic: a bot composes the card from blocks with `show_card`: `text`, `facts`, `table`, `stats`, `bars`, `image`, `links` to read, and `choice`, `text_input`, `number_input`, `date_input`, `rating`, `toggle` to answer. Send fills his answers into the card and tells the bot in one message; Not now removes it. A card with no answer blocks has no buttons, no alert and no orange dot.
- Blocked: "Needs you", a live preview of that bot's Chrome over `/browser/<botId>` for `screen: "tab"`, or `/api/screen.jpg` for native `screen: "desktop"` cards, Take over, "I approved it".
- Take over: a full view of the bot's Chrome with title, URL, tab selector, Zoom, click, scroll, typing and Back; native desktop cards use Screen Sharing (`/vnc`, keychain item `box-dashboard-vnc`); Cancel releases without telling the bot, "Give back to <bot>" answers its card with how long he held it and resumes the bot. Browser take-over pauses only its bot and queues its incoming messages until hand-back. Desktop take-over pauses the bot holding apps. Other bot browsers keep going.
- Watch: the monitor button in the chat header opens the same screen view-only, with Take over.
- A bot with an open card sorts to the top with an orange dot and an orange time.

## How to get to it (user POV)

Open the bot that needs you; the card is the last thing in its chat. In the lab seed: inbox has an email card above its question, cto has a merge card.

## Driving it with Playwright

`page.locator(".opt", { hasText: "LinkedIn Job Alerts" }).click()`; take over is `getByRole("button", { name: "Take over", exact: true })`, then wait for `.browser-view .livepage img` and click `getByRole("button", { name: "Give back to school" })`; the fake harness's `blocked: <reason>` posts a blocked card through `need_you` and takes the apps lease; `page.getByRole("button", { name: "Pay $12.20", exact: true }).click()`. With the fake harness, `ask: Question? | A, B, C` and `approve: Pay $5?` make it post real cards through the MCP tools; `email: Subject | a@b.com, c@d.com | body` posts an email card; `submit: Title? | <markdown>` posts a submit card with that preview; `browse: 600s` keeps a "Used Chrome" turn open so its live tile shows.

Dynamic cards without model usage: with `CHITTI_HARNESS=fake`, send a bot `card: <JSON>` where the JSON is `show_card`'s input, e.g. `card: {"title":"Which?","blocks":[{"type":"choice","id":"a","label":"Pick","options":[{"label":"One"},{"label":"Two"}]}]}`. Options and rating numbers are native radios or checkboxes inside `.msg.card.dyn`: `getByRole("radio", { name: "One" })`, clicked with `force: true`; the send button is the card's `submit` text.

## Gotchas

- A card the bot is still waiting on (its tool call is open) resolves that call; an older card starts a new turn with the answer.

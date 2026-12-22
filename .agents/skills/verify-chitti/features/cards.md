# Cards

## Sub-features

- Question: lettered options A to E; picking one echoes "B. <label>" as his message and the bot continues.
- Website approval: the bot asks with `confirm_action` before a payment, send, post, delete or submit. The card names the action and the site, shows the key values, the attached file and a screenshot of the tab (press it to open the live screen). Buttons: Allow once, Always allow (a second step says what it covers), Deny, Take over. Payments have no Always allow. After Allow the bot does the action itself. An action that a saved approval covers leaves an answered card and the line "Allowed by your saved approval: send on <site>" in the chat. Saved approvals are listed, and removed, in the bot's Permissions.
- Other approvals: flag "Approve to pay/submit/send", rows, an optional "What will be submitted" box (`preview`, Markdown, scrolls), confirm and decline; approving adds the quiet line "You approved $12.20".
- Email approval: "Approve to send email", From/To/Cc, then the subject and body (scrolls). Comes from a Gmail send through `use_account` or `confirm_action` with `email`. The bot's turn ends while the card is open, also after a server restart. Approving a `use_account` card sends it, and the bot gets "Kausthubh allowed ... Result: ..." as a message. Approving adds "You approved sending "<subject>"".
- Merge approval: "Approve to merge", the PR box (repo #n, title, head → base, +/- lines, files, checks dot), Merge #n, Don't and GitHub. Approving adds "You approved merging PR #n".
- Grouped approvals: two or more open `send` or `other` approvals from one bot for one account (email From, or an Account row) show as one card, ".msg.card.group", numbered items in full, each with its own buttons, then "Allow all N" and "Deny all". An item answered elsewhere stays struck through with its reason. The lab seed has three inbox drafts from `kaust@school.edu`. `node scripts/e2e/approvals.mjs <webUrl> <chromium|firefox> <390|1440> <light|dark>` needs a fresh lab seed per run: it checks the group of three, declines one as a notification (`notif-` command id), presses Allow all 2, checks the closes, and opens history. Shots land in `.agents/reports/approvals/`.
- Approval history: Settings → Approvals (`/approvals` on web, `/approvals` on Android), from `GET /api/approvals?before=<seq>`. Each row: bot, what it asked, what it covered, Approved or Denied, the time, and "with N more" or "from a notification". Tap a row to see the card's full contents.
- Dynamic: a bot composes the card from blocks with `show_card`: `text`, `facts`, `table`, `stats`, `bars`, `image`, `links`, `timeline`, `checklist`, `findings`, `changes` (before and after) to read, and `choice`, `ranked_choice`, `text_input`, `number_input`, `date_input`, `time_input`, `date_range`, `rating`, `toggle` to answer. Send fills his answers into the card and tells the bot in one message; Not now removes it. A card with no answer blocks has no buttons, no alert and no orange dot.
- Review scope: an approval says what one OK covers (Payment, Submission, Shares outside this chat, Merges the changes, or This request only) and when it expires. Website approvals leave this line out. An expired one reads "Approval expired" and needs a fresh review. Login-permission and phone-access cards offer Always allow, No and a one-time button named for its scope (10 min for phone access); an expired one reads "Request expired".
- Blocked: "Needs you", a live preview of that bot's Chrome over `/browser/<botId>` for `screen: "tab"`, or `/api/screen.jpg` for native `screen: "desktop"` cards, Take over, "I approved it".
- Take over: the viewer says "Connecting to the browser…" until the first frame, then "You have <bot>'s browser" ("You have the Mac" for desktop). It has the tab menu, Go back a page, Zoom, Esc and Enter, and passes clicks, scrolls and typing to the shown tab. On a phone, tapping a text field opens the keyboard and tapping elsewhere closes it. Native desktop cards use Screen Sharing (`/vnc`, keychain item `box-dashboard-vnc`) and keep a Keyboard button (labeled Type on desktop) and Paste, because the Mac doesn't say when a text field has focus. Take over takes only the screen: the bot's turn, workers and chat keep running, and its next screen call waits. A call it cut off returns a note to the same turn. "I'm done" (named "I'm done, give it back to <bot>") and "I'm stuck" answer the card and give the screen back. Closing the viewer answers nothing: he keeps the screen, and after 10 minutes with no viewer it goes back to the bot. A server restart keeps his hold. Stop ends the turn and his hold. A page's own dialog shows in the viewer for him to answer.
- Watch: the monitor button in the chat header opens the same screen view-only, with Take over.
- A bot with an open card sorts to the top with an orange dot and an orange time.

## How to get to it (user POV)

Open the bot that needs you; the card is the last thing in its chat. In the lab seed: inbox has an email card above its question, cto has a merge card.

## Driving it with Playwright

`page.locator(".opt", { hasText: "LinkedIn Job Alerts" }).click()`; take over is `getByRole("button", { name: "Take over", exact: true })`, then wait for `.browser-view .livepage img` and click `getByRole("button", { name: "I'm done, give it back to school" })`; the fake harness's `blocked: <reason>` posts a blocked card through `need_you` and takes the apps lease; `page.getByRole("button", { name: "Pay $12.20", exact: true }).click()`. With the fake harness, `ask: Question? | A, B, C` and `approve: Pay $5?` make it post real cards through the MCP tools; `email: Subject | a@b.com, c@d.com | body` posts an email card; `submit: Title? | <markdown>` posts a submit card with that preview; `browse: 600s` keeps a "Used Chrome" turn open so its live tile shows.

Dynamic cards without model usage: with `CHITTI_HARNESS=fake`, send a bot `card: <JSON>` where the JSON is `show_card`'s input, e.g. `card: {"title":"Which?","blocks":[{"type":"choice","id":"a","label":"Pick","options":[{"label":"One"},{"label":"Two"}]}]}`. Options and rating numbers are native radios or checkboxes inside `.msg.card.dyn`: `getByRole("radio", { name: "One" })`, clicked with `force: true`; the send button is the card's `submit` text.

New blocks without model usage: export `PORT` and `CHITTI_HOME` from `.env.local`, stop your dev server, run `bun run build`, then `bun apps/server/src/cards/cardBlocks.e2e.ts`. It serves a lab seed on your port with a ranked choice, time, date range, timeline, checklist, findings and before/after card, drives Chrome at 1440 and 390 in both themes and Firefox at 390, checks calendar keys and answers, and prints what the model sees. Shots land in `.agents/reports/card-blocks/`.

Grouped review: `bun scripts/e2e/approvalReview.e2e.ts` (after `bun run build`) checks that Allow all leaves a draft that arrives during review open, and that Review shows a Bcc before it is added.

Take over: `bun test apps/server/src/commands/handback.behavior.test.ts apps/server/src/screen/screenTools.test.ts`.

## Gotchas

- A card the bot is still waiting on (its tool call is open) resolves that call; an older card starts a new turn with the answer.

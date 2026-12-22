# Cards

## Sub-features

The class names are the web's. The Android app shows the same cards (`features/android.md`).
- One card, one question, at most two buttons. Card kinds share one shell (`.acard` in `apps/web/src/features/chat/Card.tsx`): the title (`.ct`), a quiet line (`.cd`), the facts (`.ckv`), then the buttons (`.cbtns`, with the yes in `.cbtn.yes`). The yes is ink. A delete is red.
- Facts: a short value sits beside its label, a longer one under it (`.ckv .long`), cut at five lines (`.cclip`) with "Show all" (`.cshowall`). A long form folds its plain answers under "12 more answers" (`.cfolded`); the site, account, amounts, people and what gets public stay out of the fold. The buttons stay above the message box while he scrolls. No card shows JSON, field names or ids. Android draws the same facts and folds (`features/chat/CardFacts.tsx`). Check its email card with a long body: plain text must show "Show all" too, not only Markdown.
- Settled: an answered question is a bot bubble of at most two lines (`#request-<id>`, a tap opens the rest) and his answer is his own bubble (`#reply-<id>`). An email, booking, application or payment stays as `.acard.thing` without buttons; press it for everything he saw. What a rule allowed is only in History. "Always allow this" sits under his newest reply after a yes, never for a payment. For a rule it opens the rule before saving. The server refuses it for any other card (`card.always`).
- Who asked: when the request came from a routine, an email, a web page or another bot, the card starts with one quiet line that says so (`.cwho`). A request he made in this chat has no line.
- "Send it" after a draft: the bot shows drafts in one quote block (From, To, Subject, the text). His "send it" sends exactly that without a card; any other word, recipient, attachment or From asks. `scripts/e2e/his-request.ts` has the cases.
- Went ahead without asking: one grey line, "Sent because you asked" or the rule's sentence. Opening it shows exactly what went out. A rule the bot saved in chat shows as a grey line with Undo; tapping the line opens the rule. `show_rules` puts the bot's rules in the chat as rows he can tap.
- Question: lettered options A to E (`.cop`). Picking one answers it. The letter keys work too.
- Website approval: `confirm_action` before a payment, send, post, delete or submit. The card shows the screenshot (press it to open the screen), the site, the values and the file. An answer the bot wrote for a form shows in full under "Written by <bot>", with "Change the answer" to edit it before the yes. A payment shows the amount large, and "Pay $12.20". When the page's total differs, the yes becomes "Check again".
- Email approval: To, Cc, Bcc, From, the subject and the full body. The bot's turn ends while the card is open, also after a server restart.
- Merge approval: the pull request link, title, branches, files, lines and checks.
- Several at once: two or more open `send` or `other` approvals for one account are one card with a list (`.cits`, one `.cit` per item, its header button has `aria-pressed`). Each item shows its full text. "Send 2" covers exactly the items switched on. An item that arrives after he opened the chat starts switched off. Payments never join. `node scripts/e2e/approvals.mjs <webUrl> <chromium|firefox> <390|1440> <light|dark>` needs a fresh lab seed per run. Shots land in `.agents/reports/approvals/`.
- Approval history: Settings → History on both, from `GET /api/approvals?before=<seq>`. Each row: bot, what it asked, You said yes or no (or why it went ahead without asking) and the time. Tap a row to see what he approved, with the full text and the folded answers under "12 more answers".
- Forms: a bot composes the card from blocks with `show_card`: `text`, `facts`, `table`, `stats`, `bars`, `image`, `links`, `timeline`, `checklist`, `findings`, `changes`, `places` to read, and `choice`, `ranked_choice`, `text_input`, `number_input`, `date_input`, `time_input`, `date_range`, `rating`, `toggle` to answer. More than one question goes one step at a time (`.cstep`), with a review of the answers before the send. "Not now" removes it. A card with no questions has no buttons.
- Places: the errands bot in the lab seed has one. A map with numbered pins and a blue dot where he starts, then a row per place. "Google Maps" is always at the bottom. A row opens a sheet with photos and their authors, travel time, address, Directions, Open in Maps and the week's hours. A place Chitti can't load is "Place 2, Open in Google Maps" and links there.
- Login, saved card and phone access: "Use it" or "Allow" for once, "Not now" for no. Several logins show as a list to pick from. "Always allow this" follows the yes, under his reply.
- Private box (`blocked` with `box`): the site and account, one masked box, "Not now" and "Enter". No Take over. After Enter the box is empty and the card closes as "Entered it". `bun apps/server/src/logins/signin.e2e.ts` types through it in real Chrome.
- Your turn (`blocked`): the live picture of the tab the card is about (never another job's tab), what he has to do, "Skip" and "Take over", and "I already did it" under them. While he has the screen the card says so, with "Open screen" and "Hand back".
- Computer view: opens from the card, the screen button in the chat header or "See its screen" in the steps. It is view-only until Take over. Then the frame turns ink and "Hand back" is at the bottom. It has the tab menu, Go back a page, the address, Zoom, Esc and Enter. On a phone it opens on the whole page, or with the control the bot named in view (`bun apps/server/src/screen/controlSpot.e2e.ts` checks how it is found). Tapping a text field there opens the keyboard. Native desktop cards use Screen Sharing (`/vnc`, keychain item `box-dashboard-vnc`). Closing the view answers nothing: he keeps the screen, and after 10 minutes with no viewer it goes back to the bot. A page's own dialog shows in the view for him to answer.
- A bot with an open card sorts to the top with an orange dot and an orange time.

## How to get to it (user POV)

Open the bot that needs you; the card is the last thing in its chat. In the lab seed: inbox has three drafts and a question, cto has a merge card.

## Driving it with Playwright

`page.locator(".cop", { hasText: "LinkedIn Job Alerts" }).click()`; take over is `getByRole("button", { name: "Take over", exact: true })`, then wait for the picture and click "Hand back"; `page.getByRole("button", { name: "Pay $12.20", exact: true }).click()`. The card for an item is `#request-<item id>`.

With `CHITTI_HARNESS=fake`, a message to a bot makes it post a real card: `ask: Question? | A, B, C`, `approve: Pay $5?`, `blocked: <reason>`, `email: Subject | a@b.com, c@d.com | body`, `submit: Title? | <markdown>`, `card: <show_card JSON>`. `browse: 600s` keeps a "Used Chrome" turn open so the screen has something to show.
- `bun scripts/e2e/prompts.ts` (after `bun run build`; add `firefox` for Firefox): a form with several questions and one with a single question, answered, skipped and read back.
- `bun scripts/e2e/prompts-android.ts <agent-device command>` (stop `bun run dev` first; it serves the port your debug build talks to): the same forms on the phone, answered by tapping, checked in the event log.
- `bun scripts/e2e/card-blocks-polish.ts` (after `bun run build`): every form block at 390 and 1440 in both themes, calendar keys, the review step and what the model reads back.
- `bun scripts/e2e/readable-cards.ts` (after `bun run build`; add `firefox` for Firefox): every card kind with long text at 390 and 1440 in both themes. It fails on raw values, text that runs off a card, and buttons that are covered or out of view. Screenshots go to `.agents/reports/readable-cards/after`; look at them.
- `bun scripts/e2e/places.ts` (after `bun run build`; add `firefox` for Firefox): the places card. `bun test apps/server/src/maps` covers the monthly limits, a missing key, made-up ids and facts, and that the key stays on the server. The lab never calls Google.
- `bun scripts/e2e/approvalReview.e2e.ts` (after `bun run build`): a draft that arrives while he reads the list stays out of the yes, and an added Bcc asks again.
- Take over: `bun test apps/server/src/commands/handback.behavior.test.ts apps/server/src/screen/screenTools.test.ts`.

## Gotchas

- A card the bot is still waiting on (its tool call is open) resolves that call; an older card starts a new turn with the answer.

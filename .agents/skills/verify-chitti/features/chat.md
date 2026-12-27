# Chat

## Sub-features

- His messages are ink bubbles on the right, the bot's are soft grey on the left with markdown (paragraphs, lists, links, code). No tails, no glass. Back-to-back messages from one side sit closer. A time line starts each day and returns after an hour's quiet. His last message has its delivery line under it.
- Working line (`.live-line`): the bot's face, what it is doing. With a job list it has two rows (`.job-rows`): the count, then the item it is on. A finished list is one line (`.ev`) that opens. At rest only the face stays under the last message. Press it for the steps, its helpers with a Stop each, "See its screen" and Stop. When only a waiting message is left it reads "Waiting to start", with the same Stop. After the turn, "What it did" in the message's menu opens the same steps.
- Live text streams in where the answer will be.
- Header: Back with the count of other chats that need him (phone), the bot's face and name in one capsule, which opens the profile, and its screen. The voice button at the end of the message box calls the bot. An open card is the last thing in the chat, so there is no waiting row. His photos show bare above his text bubble.
- Composer: Enter sends, Shift+Enter is a new line, mic dictates (Chrome). "+" (web: one or more files; Android: a menu with Photos and videos, and Files) uploads into the bot's `files/` and shows the files above the text. On the web he can also drop files anywhere on the chat or paste them with nothing focused; copied cells or Word text paste as text. Each file shows at once with its own progress and Remove (stops the upload); one that fails turns into a card with the reason and Try again. Other messages (file limit, unsent message, saved draft) are a line inside the message box, never a floating bar. Send during an upload waits and goes once when everything is attached; pressing it again or changing the message holds it. Send carries them as `attachments`, and image files reach the model as images. A message can be only attachments.
- The manager writes chat replies and does the work itself. It uses `work` for parts that run in parallel. Chat uses the bot's name. See the subscription fallback check in [verify-chitti](../SKILL.md).
- Message menu: hover a message for React and Reply (desktop), right-click or long-press for the emoji row and the menu. Replies show a quote above the message; tapping it scrolls to the original and flashes it. A reply right under the message it answers shows no quote.
- Bots react and reply through the `react` and `reply` tools; the model sees `[msg <8 chars>]` tags and "Kausthubh reacted/replied ..." lines.
- "New" divider where he stopped reading, only when the oldest unread message has waited an hour (`readAt` on the bot, shared by every device; set it with the `chat.read` command) and Jump to latest when scrolled up 400px. Routines are in the bot's profile.

## How to get to it (user POV)

Click a bot in the list, type in "Message <bot>".

## Driving it with Playwright

`page.getByLabel("Message money").fill("...")`, `page.keyboard.press("Enter")`, wait for `.msg:not(.me)` with the reply text. Real harnesses: a quick question ("What's 2+2?") gets an Opus answer with no Sol steps; a chore ("Open https://example.com in Chrome and tell me the page title") gets a short bot message, steps in the working line, then the result. `/api/state` shows `sessions.claude` (the manager, same id every turn) and `sessions.codex` (Sol's thread) per bot, and `work` while Sol runs; the event log has `work.started` / `work.ended`.

`bun run e2e:messages <webUrl>` reacts and replies in a fresh lab seed. Errands reacts and replies through the fake harness, and ❓ asks it to explain. The script captures the tapback, emoji grid, reply composer, Add menu with Attach screenshots or files, Jump to latest and inbox's Morning cleanup routine in bot details. It saves screenshots at 1440 and 390 in light and dark to `.verify/messages/`. `SKIP_JOURNEY=1` reruns the screenshots after the chat journey has populated errands.

## Gotchas

- Attachments with the fake harness: the reply ends "(saw N images)", and a steered message's "Also noted" line says the same. `bun run e2e:attachments <webUrl> [bot]` (lab seed, default errands) drops a PDF, pastes a PNG, fails and retries one, sends during an upload, removes one halfway, drops 12 files, then picks a file, pastes a PNG, sends, waits for that line, then renames the bot, reloads, checks the id and URL stayed, and puts the name back. Screenshots land in `.verify/attachments/`.
- Large files and R2: `bun run build`, then `bun run e2e:cloud-files`. It uploads a 130 MB video through the composer to the real `chitti-files-dev` bucket, checks the bytes in the bot's folder, sends it, downloads a file, stops the server and downloads it again, then deletes its copies. It reads the key from the keychain item `chitti-cloud-files-dev`, or `CHITTI_CLOUD_FILES_KEY`. The upload runs at the speed of the connection (7 minutes at 2.8 Mbit/s). Screenshots land in `.verify/cloud-files/`.
- Android uploads: start a 130 MB upload, press Home for 90 seconds and open the app again: it is still going or done, and a notification showed its progress. Then leave the chat and return during an upload: the progress line is there and Send is dimmed.
- Proof that a real model sees the image: create a bot on a real-harness server, upload a screenshot with text on it, send `chat.send` with `attachments: [{ path }]` and ask what it says.

- The fake harness replies `Got it: <your text>`. Send `work: <task>` to make it delegate. Wait for "I'm on it.", the helper in the steps and a reply with the task result.
- Bots' Codex runs with its own `CODEX_HOME` and `HOME` in `<CHITTI_HOME>/codex` (auth.json links to `~/.codex/auth.json`). Its config turns plugins off (that also stops the ChatGPT account's remote plugins from syncing in) and adds back only computer use for the Mac's apps: the `cua_repl` server (with `CUA_REPL_ENABLED_SURFACES=computer`) and its `turn_ended` hooks, copied from ChatGPT's `unified-computer-use` plugin in `~/.codex/plugins/cache`. The browser comes per turn as `chitti_chrome` (see `school.md`). The server log warns when that plugin is missing.
- Native Mac apps use ChatGPT's computer tool (`CUA_REPL_ENABLED_SURFACES=computer`) through the screen guard (`harness/screenMcp.ts`). The bot's Mac apps access must be Ask. Each app posts one permission card per turn, however many calls need it. Turning Mac apps Off ends a running Mac call. Real check, on the Mac only: ask a disposable bot to "use Calculator to work out 12 times 3 and tell me the display". Check the app name and bundle ID on the card. After approval the steps say "Used the Mac" and the answer is 36.
- `react <emoji> <text>` makes the fake react to your message, `reply: <text>` makes it reply to your message, and a ❓ or 👎 on its message makes it answer.
- A done bot's time reads "now" for its first minute.
- `node scripts/e2e/chat-fades.mjs <webUrl> [bot]` checks that the fades under the header and above the composer match the page colour, and that the list scrolls under the composer, at 2000 and 390 wide in Firefox and Chrome. A mismatch shows as a band.

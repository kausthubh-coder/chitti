# Chat

## Sub-features

- Plain bubbles; his messages right, the bot's left with markdown (paragraphs, lists, links, code). Back-to-back bubbles from one side form a run (`.mrow.first` starts it, 2px gaps inside), and only `.mrow.last` gets a tail. A `.day` header ("**Today** 9:22 AM") starts each day and returns after an hour's quiet. His last message has `.receipt` under it: Delivered, then Read once a turn starts after it or the bot posts. The fake harness answers in milliseconds, so Delivered only shows when the bot's turn started before the message; `chat.logic.test.ts` covers it.
- What the bot did is one quiet expandable line (`.steps`), with `…` while it is still working.
- Typing dots while a turn runs with no text yet; live text streams in.
- Look on a phone: the bot's face centered above a name pill; content fades and blurs under the header and input bar; message text in Inter (bubbles, input, time headers, receipts); his photos show bare above his text bubble, a photo-only message has no bubble at all.
- Composer: Enter sends, Shift+Enter is a new line, mic dictates (Chrome), the stop square interrupts a turn. "+" (web: one or more files; Android: the photo picker) and pasting an image on the web upload into the bot's `files/` and show a tray above the composer; Send carries them as `attachments`, and image files reach the model as images. A message can be only attachments.
- Opus (Claude) manages every chat and writes every message; it hands real work to Sol (Codex) with the `work` tool. Sol's steps are their own steps line with a "Sol" tag (`.steps .who`). No model picker. The bot details line says who is running ("Opus is managing, Sol is working").
- Tapbacks: hover a bubble for React and Reply (desktop), right-click or long-press for the tapback bar plus Reply and Copy; the badge sits on the bubble's corner. Replies show a quote above the bubble; tapping it scrolls to the original and flashes it.
- Bots react and reply through the `react` and `reply` tools; the model sees `[msg <8 chars>]` tags and "Kausthubh reacted/replied ..." lines.
- "New" divider where he stopped reading (localStorage `chitti-read:<bot>`), Jump to latest when scrolled up 400px, routine notes (`.note`).

## How to get to it (user POV)

Click a bot in the sidebar (desktop) or the list (phone), type in "Ask <bot>".

## Driving it with Playwright

`page.getByLabel("Message money").fill("...")`, `page.keyboard.press("Enter")`, wait for `.msg:not(.me)` with the reply text. Real harnesses: a quick question ("What's 2+2?") gets an Opus answer with no Sol steps; a chore ("Open https://example.com in Chrome and tell me the page title") gets a short Opus message, a "Sol" steps line, then the Opus result. `/api/state` shows `sessions.claude` (the manager, same id every turn) and `sessions.codex` (Sol's thread) per bot, and `work` while Sol runs; the event log has `work.started` / `work.ended`.

`bun run e2e:messages <webUrl>` (lab seed) reacts, replies, makes errands react and reply through the fake harness, removes a reaction, wakes the bot with ❓, then screenshots the tapback, emoji grid, reply composer, + menu, jump button and routine note at 1440 and 390, light and dark, into `.verify/messages/`. `SKIP_JOURNEY=1` reruns only the screenshots.

## Gotchas

- Attachments with the fake harness: the reply ends "(saw N images)", and a steered message's "Also noted" line says the same. `bun run e2e:attachments <webUrl> [bot]` (lab seed, default errands) picks a file, pastes a PNG, sends, waits for that line, then renames the bot, reloads, checks the id and URL stayed, and puts the name back. Screenshots land in `.verify/attachments/`. Proof that a real model sees the image: create a bot on a real-harness server, upload a screenshot with text on it, send `chat.send` with `attachments: [{ path }]` and ask what it says.

- The fake harness replies `(<harness>) Got it: <your text>`; normal turns say `(claude)`. `work: <task>` makes the fake manager call `work`: you get "Sol is on it…", a Sol steps line, then `(claude) Got it: [Sol] On "<task>":` followed by `(codex) Got it: <task>`.
- Bots' Codex runs with its own `CODEX_HOME` and `HOME` in `<CHITTI_HOME>/codex` (auth.json links to `~/.codex/auth.json`). Its config turns plugins off (that also stops the ChatGPT account's remote plugins from syncing in) and adds back only computer use for the Mac's apps: the `cua_repl` server (with `CUA_REPL_ENABLED_SURFACES=computer`) and its `turn_ended` hooks, copied from ChatGPT's `unified-computer-use` plugin in `~/.codex/plugins/cache`. The browser comes per turn as `chitti_chrome` (see `school.md`). Check with a short real turn ("open Calculator, tell me its front window title, then quit it"): Sol's steps say "Used the Mac" and the `apps` lease goes to the bot. The server log warns when that plugin is missing.
- `react <emoji> <text>` makes the fake react to your message, `reply: <text>` makes it reply to your message, and a ❓ or 👎 on its message makes it answer.
- A done bot's time reads "now" for its first minute.

# Chat

## Sub-features

- Plain bubbles; his messages right, the bot's left with markdown (paragraphs, lists, links, code).
- What the bot did is one quiet expandable line (`.steps`), with `…` while it is still working.
- Typing dots while a turn runs with no text yet; live text streams in.
- Composer: Enter sends, Shift+Enter is a new line, mic dictates (Chrome), the stop square interrupts a turn, "+" attaches a file into the bot's folder.
- Opus (Claude) manages every chat and writes every message; it hands real work to Sol (Codex) with the `work` tool. Sol's steps are their own steps line with a "Sol" tag (`.steps .who`). No model picker. The bot details line says who is running ("Opus is managing, Sol is working").

## How to get to it (user POV)

Click a bot in the sidebar (desktop) or the list (phone), type in "Ask <bot>".

## Driving it with Playwright

`page.getByLabel("Message money").fill("...")`, `page.keyboard.press("Enter")`, wait for `.msg:not(.me)` with the reply text. Real harnesses: a quick question ("What's 2+2?") gets an Opus answer with no Sol steps; a chore ("Open https://example.com in Chrome and tell me the page title") gets a short Opus message, a "Sol" steps line, then the Opus result. `/api/state` shows `sessions.claude` (the manager, same id every turn) and `sessions.codex` (Sol's thread) per bot, and `work` while Sol runs; the event log has `work.started` / `work.ended`.

## Gotchas

- The fake harness replies `(<harness>) Got it: <your text>`; normal turns say `(claude)`. `work: <task>` makes the fake manager call `work`: you get "Sol is on it…", a Sol steps line, then `(claude) Got it: [Sol] On "<task>":` followed by `(codex) Got it: <task>`.
- Bots' Codex runs with its own `CODEX_HOME` and `HOME` in `<CHITTI_HOME>/codex` (auth.json links to `~/.codex/auth.json`), so his personal skills, plugins and MCP servers never reach bots.
- A done bot's time reads "now" for its first minute.

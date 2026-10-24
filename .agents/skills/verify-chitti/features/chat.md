# Chat

## Sub-features

- Plain bubbles; his messages right, the bot's left with markdown (paragraphs, lists, links, code).
- What the bot did is one quiet expandable line (`.steps`), with `…` while it is still working.
- Typing dots while a turn runs with no text yet; live text streams in.
- Composer: Enter sends, Shift+Enter is a new line, mic dictates (Chrome), the stop square interrupts a turn, "+" attaches a file into the bot's folder.
- The router picks Codex or Claude per message; there is no model picker.

## How to get to it (user POV)

Click a bot in the sidebar (desktop) or the list (phone), type in "Ask <bot>".

## Driving it with Playwright

`page.getByLabel("Message money").fill("...")`, `page.keyboard.press("Enter")`, wait for `.msg:not(.me)` with the reply text. Real harnesses: a writing request ("Draft a two-sentence thank-you note") routes to Claude, a chore ("Open https://example.com with curl") to Codex; `/api/state` shows `harness` per bot item.

## Gotchas

- The fake harness replies `(<harness>) Got it: <your text>`; that prefix proves which harness the router picked.
- A done bot's time reads "now" for its first minute.

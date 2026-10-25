---

name: verify-chitti
description: "Launch Chitti (Bun server, web app) in this checkout, drive it like Kausthubh does, and capture proof: screenshots at 390 and 1440 wide in light and dark, end-to-end journeys, critly check, real Codex and Claude turns. Use before saying any Chitti change is done."
---

# Verify Chitti

## Launch

1. `bun run doctor`. Fix every FAIL first.
2. Pick the data you need:
   - UI and flows: `rm -rf .chitti-dev && CHITTI_SEED=lab bun run dev`. The seed loads the lab's five bots (school blocked on Duo, infra waiting on a $12.20 payment, inbox asking A to E, research working, errands done). The seed always uses fake harnesses: its chats are made up, so a real model must never act on them.
   - Harness changes: `CHITTI_HARNESS=real bun run dev` on an empty `.chitti-dev/` and make your own bot. This spends real usage (Codex is the friend's plan).
3. Ready when the log prints `chitti listening on http://127.0.0.1:<PORT> (... harnesses fake|real)` and `chitti dev: open http://127.0.0.1:<PORT_WEB>`. Note the dev PID it prints.

## Doctor for a running instance

`curl -s 127.0.0.1:$PORT/api/health` returns `{"ok":true,"version":"dev","seq":<n>}`. `curl -s 127.0.0.1:$PORT/api/state` is the whole read model. The log line says which harnesses are live; check it before every drive.

## Drive

- `bun run e2e [webUrl]` (default `http://127.0.0.1:5465`, pass yours): needs the lab seed. Answers inbox's question, opens a disposable page in school's own Chrome, takes it over through CDP, clicks its button, and gives it back, approves infra's payment, creates a bot from the sheet and chats with it, then searches with Ctrl K. Prints `ok` per step.
- `node scripts/e2e/memory.mjs <webUrl>`: needs the lab seed. Adds, moves, pins and deletes a fact, saves bot instructions and checks AGENTS.md, creates a Study template bot reading school memory. Captures Memory, instructions and the new-bot form at 390 and 1440 in light and dark under `.agents/reports/memory/`.
- `bun run e2e:browser`: launches disposable Chromes under `.verify/`, sets a persistent cookie in a live shared profile and checks the first bot browser closes it and copies the cookie, then checks separate bot ports, concurrent viewers, input denial while watching, click, typing, Enter, scroll and Back, idle close, controller disconnect, a viewer joining a static page, a new manager adopting a running bot Chrome and malformed input, and cleans up. Needs the Mac Chrome binary; spends no model usage.
- Live browser tiles without model usage: with `CHITTI_HARNESS=fake`, send a bot `browse: 600s`. The turn reports "Used Chrome" and stays open, so the chat shows its live tile. Open a page in that bot's Chrome with `chromium.connectOverCDP` on the `webSocketDebuggerUrl` from `/api/browsers/<botId>/cdp/json/version`.
- `bun run shots <webUrl> /b/school /b/inbox /`: screenshots every path at 1440×900 and 390×844, light and dark.
- `bunx @kausthubh/critly check <webUrl>/b/school <webUrl>/b/inbox <webUrl>/`: must end `0 errors`.
- Commands without a browser: `curl -s -XPOST 127.0.0.1:$PORT/api/commands -H 'content-type: application/json' -d '{"commandId":"<uuid>","command":{"type":"chat.send","botId":"<id>","text":"..."}}'`, then read `/api/state`.
- Selectors: options are `.opt` with the label text; approval buttons by exact name (`getByRole("button", { name: "Pay $12.20", exact: true })`); the composer is `getByLabel("Message <bot>")`; the search box is `getByRole("textbox", { name: "Search" })`.

## Evidence

Save task evidence under `.agents/reports/<slice>/` (gitignored). Scripts land in `.verify/` (gitignored): `.verify/shots/*.png`, `.verify/e2e/*.png`. Look at the screenshots; a passing script is not proof the screen looks right. For real-harness changes, quote the bot's reply, the harness it ran on and the time it took.

## Cleanup

`kill <dev pid>` stops the server and Vite (process groups). The server closes the bot Chromes it launched. Before deleting `.chitti-dev/`, check none are left: `ps -axo pid,command | rg "$PWD/.chitti-dev/browsers"`. A bot Chrome whose profile folder is gone can't be adopted by the next server, so stop it by its PID. Browser streams stop when the last visible viewer leaves; a lost controller returns its browser lease after 10 seconds. Native Mac take-over still needs VNC on :5900. Delete `.chitti-dev/` only when you want a fresh seed. Keep `.verify/`.

## Feature map

`features/README.md` lists every user-facing feature and how to prove it.

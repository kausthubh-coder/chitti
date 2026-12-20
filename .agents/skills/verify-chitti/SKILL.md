---

name: verify-chitti
description: "Launch Chitti (Bun server, web app) in this checkout, drive it like Kausthubh does, and capture proof: screenshots at 390 and 1440 wide in light and dark, end-to-end journeys, critly check, real Codex and Claude turns. Use before saying any Chitti change is done."
---

# Verify Chitti

## Launch

1. `bun run doctor`. Fix every FAIL first.
2. Pick the data you need:
   - UI and flows: `rm -rf .chitti-dev && CHITTI_SEED=lab bun run dev`. The seed loads the lab's six bots (school blocked on Duo, infra waiting on a $12.20 payment, inbox asking A to E with an email to approve above it, research working, errands done, cto waiting on a merge). The seed always uses fake harnesses: its chats are made up, so a real model must never act on them.
   - Harness changes: `CHITTI_HARNESS=real bun run dev` on an empty `.chitti-dev/` and make your own bot. This spends real usage (Codex is the friend's plan).
3. Ready when the log prints `chitti listening on http://127.0.0.1:<PORT> (... harnesses fake|real)` and `chitti dev: open http://127.0.0.1:<PORT_WEB>`. Note the dev PID it prints.

## Doctor for a running instance

`curl -s 127.0.0.1:$PORT/api/health` returns `{"ok":true,"version":"dev","seq":<n>}`. `curl -s 127.0.0.1:$PORT/api/state` is the whole read model. The log line says which harnesses are live; check it before every drive.

## Drive

- `bun run e2e [webUrl]` (default `http://127.0.0.1:5465`, pass yours): needs the lab seed. Answers inbox's question, opens a disposable page in school's own Chrome, takes it over through CDP, clicks its button, and gives it back, approves infra's payment, creates a bot from the sheet and chats with it, then searches with Ctrl K. Prints `ok` per step.
- After `bun run build`, run `bun scripts/e2e/first-bot.ts` and `bun scripts/e2e/first-bot.ts firefox`. Both use an empty local store. Check appearance, an editable starter, the first request, primary replacement and the shortcut from Today. The New bot form keeps templates and grants under **First request and access**.
- `node scripts/e2e/memory.mjs <webUrl>` needs the lab seed and a skill in the test library for the picker. Adds, moves, pins and deletes a fact, saves bot instructions and checks AGENTS.md, creates a Study template bot reading school memory. Captures Memory, instructions and the new-bot form at 390 and 1440 in light and dark under `.agents/reports/memory/`.
- `bun scripts/e2e/seed-sign-ins.ts`, then `node scripts/e2e/passwords.mjs <webUrl>`: needs the lab seed. The seed writes session cookies for school and inbox and one fake github.com passkey into `.chitti-dev/` (rerun it before each drive; the drive signs out and removes them). Dev reads the real `agent` vault (list only), so the drive uses `discord.com`, which is in it. It searches, sets school to Allow then Never on one login, tries Add a login with a host the vault has and with "my bank" (both refused before any write, password cleared), signs school out of google.com, removes the passkey, and turns kriyan.app Off then back on, checking `/api/state` and `/api/sign-ins` after each. Captures the page at 390 and 1440 in light and dark under `.agents/reports/passwords/`. A successful save writes to 1Password, so it lives in `apps/server/src/logins/addLogin.test.ts` with the fake `op`.
- `bun run e2e:sessions`: real headless Chrome on a throwaway profile. A local site sets a session cookie; checks the bot shows as signed in with Chrome open, Sign out removes it over CDP, and after Chrome closes the saved Cookies file shows a new sign-in.
- `bun run e2e:uploads` uses local Chrome and ffmpeg. The worker uses browser_computer with no extension to click, type and scroll, rejects stale frames after Take over and selects the exact résumé tab among two visible job drafts. The fixture approves two staged Jobs profile images together and the pickers change style on click. The skill forms check one decision across prepared tabs, refusal and changed options. Upload tests cover visible buttons, inputs created on click, replacements and a picker targeting another form. The contact form checks chat-only review, exact retries, field changes, a new user request and recovery of the reviewed background tab. A worker selects chat attachments and prepares a batch of bot files through the MCP gateway. Chrome uploads the approved banner once and rejects an edited copy. The fixtures check the video bytes, upload progress and failure, separate Confirm and Schedule cards, a native résumé form, same-name replacements, and an interrupted image submission. All fixture requests stay local. Run `bun run e2e:screen-approval` for the surrounding page guards and `bun run e2e:attachments <webUrl>` for the chat composer on a lab seed.
- `bun run e2e:browser-control http://127.0.0.1:<web-port>` on a local lab seed checks the scrolled first frame, zoom, hover, typing, touch and Give back over one viewer connection in Chrome.
- `bun run e2e:browser`: launches disposable Chromes under `.verify/`, sets a persistent cookie in a live shared profile and checks the first bot browser closes it and copies the cookie, then checks separate bot ports, concurrent viewers, input denial while watching, click, typing, Enter, scroll and Back, idle close, controller disconnect, a viewer joining a static page, a new manager adopting a running bot Chrome and malformed input, and cleans up. Needs the Mac Chrome binary; spends no model usage.
- Live browser tiles without model usage: with `CHITTI_HARNESS=fake`, send a bot `browse: 600s`. The turn reports "Used Chrome" and stays open, so the chat shows its live tile. Open a page in that bot's Chrome with `chromium.connectOverCDP` on the `webSocketDebuggerUrl` from `/api/browsers/<botId>/cdp/json/version`.
- Handoffs without model usage: with `CHITTI_HARNESS=fake`, turn on the Handoffs plugin and give it to a bot, then send that bot `handoff: <other bot> | <task>`. The fake bot calls `ask_bot`, the other fake bot answers with `reply_bot`, and both chats show the handoff line. Start the task with `late:` and the other bot stays quiet until Chitti reminds it, then answers. Start it with `silent:` and it never answers, so after the reminder the handoff closes and both chats show "didn't answer". For the "Talking to" state, append only `handoff.asked` to `.chitti-dev/events.sqlite` with `openEventLog` before starting the server.
- `bun run shots <webUrl> /b/school /b/inbox /`: screenshots every path at 1440×900 and 390×844, light and dark.
- `bunx @kausthubh/critly check <webUrl>/b/school <webUrl>/b/inbox <webUrl>/`: must end `0 errors`.
- Subscription fallback: run `bun test apps/server/src/bots/crew.logic.test.ts apps/server/src/app.test.ts` and `bun test apps/server/src/harness/codex/codexHarness.test.ts`. The app tests send messages through HTTP with fake harnesses. Check the manager and worker in each subscription state, the known reset and automatic queue recovery, and the text shown in chat. Real-harness checks use a disposable bot in a worktree. Use the fake harnesses to force limits and outages. Run `bun run build` and `bun scripts/e2e/subscription-stop.ts` to check that Stop clears waiting messages in the web app.
- Commands without a browser: `curl -s -XPOST 127.0.0.1:$PORT/api/commands -H 'content-type: application/json' -d '{"commandId":"<uuid>","command":{"type":"chat.send","botId":"<id>","text":"..."}}'`, then read `/api/state`.
- Selectors: options are `.opt` with the label text; approval buttons by exact name (`getByRole("button", { name: "Pay $12.20", exact: true })`); the composer is `getByLabel("Message <bot>")`; the search box is `getByRole("textbox", { name: "Search" })`.

## Public device sign-in

Run `bun run build` and `bun run e2e:devices`. The script starts two isolated lab servers behind local HTTPS proxies, one with a locally signed Access assertion. Chrome uses virtual passkeys. Each run enrolls from trusted Settings (a wrong code first when typed by hand), clears its device cookie, signs in again after a refused passkey, sends a chat message, removes the device after the confirm step and lets a second code expire. Check that the open chat lands on "This phone was removed". A Firefox pass at 390 shows sign-in, enroll, the code card and Wait times with bubble glass on. Screenshots in `.agents/reports/devices/` are named `<mode>-<width>-<theme>-<state>.png` (states: sign-in, sign-in-waiting, sign-in-error, enroll-empty, enroll-wrong-code, enroll-qr, enroll, enroll-waiting, removed, devices-empty, devices-code, devices-list, devices-remove-confirm, devices-expired, usage-waits) and mask the codes and QR images. Run `bun test apps/server/src/http/accessWhoIs.test.ts` for expiry, replay, counters, rate limits and the Android server contract. The Android server tests use a local P-256 fixture.

## Private sign-in cards

Export `PORT` and `CHITTI_HOME` from `.env.local`. Run `bun run build`, then `CHITTI_VAULT_PROOF=0 bun run e2e:signin`. It runs the built web app, fake models, a throwaway site on `signin<n>.localhost` and headless Chrome. It calls `sign_in` over each bot's MCP endpoint.

- Check that the new-login form defaults to one use. Select Save, deselect it to clear the setup key, then select Save explicitly. Check, the masked SMS field, an automatic authenticator code, Once for a second bot and the private account picker. Closing the picker removes access to its labels. Not now stops a repeated request. A forged `saved` answer fails.
- Check that the number-match card clears itself, picking a tab leaves its sibling untouched and a same-address reload invalidates the request. A payment form, newsletter, competing logins and cross-host form must stay empty. A framed form needs Take over.
- Confirm the random password never appears in `.chitti-dev/` or the evidence folder. Review the 390 and 1440 screenshots for both themes in `.agents/reports/signin/`.
- The vault is the real vault code with a fake `op` CLI (`logins/fakeOp.ts`). `CHITTI_VAULT_PROOF=1` uses the real `agent` vault instead: one create through the shipped `op item create --template /dev/stdin`, a check of the item's `chitti` tag, website and password field, reuse by a second bot, then one delete. That is two 1Password writes; run it only when Kausthubh has said yes.
- `CHITTI_PROOF_HOLD=1` keeps the server up after the checks, with a login card on inbox, a code card on school and a login picker on study. On Android, open study, select Course account and tap Use once. Check that the card closes. Stop it with the PID it prints.
- On the shared Mac, reserve an Android copy with `s=$(emu get --who "chitti/$(git branch --show-current)")`. Install the debug APK and connect it to this worktree's server and Metro ports. Use the Device panel to check that Use once needs a selection and Not now closes the login and code cards. Remove your port forwards and run `emu done "$s"` when finished.

## Flow models

A change to the runner, cards, signals, routines, handoffs, push or reconnect also runs `verify-models`: its TLA+ models must still hold.

## Evidence

Save task evidence under `.agents/reports/<slice>/` (gitignored). Scripts land in `.verify/` (gitignored): `.verify/shots/*.png`, `.verify/e2e/*.png`. Look at the screenshots; a passing script is not proof the screen looks right. For real-harness changes, quote the bot's reply, the harness it ran on and the time it took.

## Cleanup

`kill <dev pid>` stops the server and Vite (process groups). The server closes the bot Chromes it launched. Before deleting `.chitti-dev/`, check none are left: `ps -axo pid,command | rg "$PWD/.chitti-dev/browsers"`. A bot Chrome whose profile folder is gone can't be adopted by the next server, so stop it by its PID. Browser streams stop when the last visible viewer leaves; a lost controller returns its browser lease after 10 seconds. Native Mac take-over still needs VNC on :5900. Delete `.chitti-dev/` only when you want a fresh seed. Keep `.verify/`.

## Feature map

`features/README.md` lists every user-facing feature and how to prove it.

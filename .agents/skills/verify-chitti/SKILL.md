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
- Fixture drives need `bun run build` first. Each starts its own fake-harness server on a free port with a temporary home, so it needs no dev server. Each runs Chrome by default and Firefox when you add `firefox`, at 390 and 1440 in light and dark. Screenshots land in `.agents/reports/grok-runtime/<suite>/`. Run both engines:
  - `bun scripts/e2e/first-bot.ts` creates the first bot on an empty store. It checks color, shape, the primary checkbox, Work together and Set a rule, a name that is taken, Add a first request with Create and send, Memory and Downloads choices, and Make primary then Replace primary bot. The form has no Template picker.
  - `bun scripts/e2e/voice-settings.ts` saves Vale and a persona for school, checks Cancel, then pages 22 calls in Calls and assistant with Show more and Older calls.
  - `bun scripts/e2e/permissions.ts` checks Once, Always and No on login and phone-access cards, a website approval's site, screenshot, Allow once, Always allow and the grant it saves, a payment without Always allow, an expired approval and question keys. It also checks the Sign in needed card: Take over is shown and Not now closes it.
  - `bun run e2e:activity` checks the Activity panel: Stop Sol, Stop this assignment, a question answered from the panel, and the helper report.
  - `bun run e2e:work-log` checks a worker report in Memory: the original reply, search, pin, the move warning, a correction, unlink and Forget.
  - `bun scripts/e2e/delivery.ts` checks Copy code, Copy table and manual copy in replies. `reload-delivery.ts` checks Check and Retry for a message whose delivery is unknown after a reload. `exchange.ts` checks View exchange between two bots and the Bot inbox senders. `prompts.ts` checks a dynamic card with required answers, its review and Not now.
- `node scripts/e2e/memory.mjs <webUrl>` needs the lab seed and a skill in the test library for the picker. Adds, moves, pins and deletes a fact, saves bot instructions and checks AGENTS.md, and creates a bot that reads school memory without a template. Captures Memory, instructions and the new-bot form at 390 and 1440 in light and dark under `.agents/reports/memory/`.
- `bun scripts/e2e/seed-sign-ins.ts`, then `node scripts/e2e/passwords.mjs <webUrl>`: needs the lab seed. The seed writes session cookies for school and inbox and one fake github.com passkey into `.chitti-dev/` (rerun it before each drive; the drive signs out and removes them). The lab has a made-up 1Password with two vaults (`labVault` in `fakeOp.ts`). The drive opens the 1Password row, disconnects, is refused with a bad token and connects with a good one. It then searches, sets school to Allow then Never on one login, tries Add a login with a host the vault has and with "my bank" (both refused before any write, password cleared), signs school out of google.com, removes the passkey, and turns kriyan.app Off then back on, checking `/api/state` and `/api/sign-ins` after each. Captures the page at 390 and 1440 in light and dark under `.agents/reports/passwords/`. A successful save writes to 1Password, so it lives in `apps/server/src/logins/addLogin.test.ts` with the fake `op`.
- `bun run e2e:sessions`: real headless Chrome on a throwaway profile. A local site sets a session cookie; checks the bot shows as signed in with Chrome open, Sign out removes it over CDP, and after Chrome closes the saved Cookies file shows a new sign-in.
- Approvals with a real model: `CHITTI_HARNESS=real CHITTI_CLAUDE_CONFIG_DIR=<signed-in profile> bun scripts/e2e/confirm-action.ts opus` (after `bun run build`). It uses a disposable Chitti home and local sites. The bot fills a job form, attaches a résumé, asks with `confirm_action` and submits after Allow once. It sends one email after Always allow and a second on that saved approval, leaves a record alone after Deny, connects a fake 1Password on the Passwords page, picks one of two saved logins with Always, signs in with username, password and code on that one answer, signs in again from a routine with no card, and waits while the script signs in through Take over. The sites record what reached them. The transcript and the cards at 390 and 1440 land in `.agents/reports/confirm-action/`. Run `bun run e2e:attachments <webUrl>` for the chat composer on a lab seed.
- `bun run e2e:browser-control http://127.0.0.1:<web-port>` on a local lab seed checks the scrolled first frame, zoom, hover, typing, touch and Give back over one viewer connection in Chrome. It also checks one-tap Give back and both outcomes in More ways to return control: "I finished this step" and "I'm stuck".
- Live manager check on the Mac. Run `CHITTI_HARNESS=real bun run e2e:agent astra` and repeat with `opus`. This uses the signed-in subscriptions in a disposable Chitti home. Leave `CHITTI_SEED` unset. Both turns use one local Rail finder site. The first answer needs this bot’s departure city and arrival cutoff. The second must use the same results and the updated deadline. The check fails on a reservation, an extra search or a request for help. Add `long` after the manager name to place the results table below the fold.
- Whole chores with real models: `CHITTI_HARNESS=real bun run e2e:chores opus long`, then `astra long`. A disposable Chitti home and a local signed-in site. Seven tasks: a supply order saved as a CSV, that file edited in the next turn and downloaded over HTTP, a fact recalled with its source, a form filled from memory and never submitted, one answer changed next turn, two helpers in parallel, and a helper that resumes its own thread after a restart. It prints pass or fail, manager turns, assignments and seconds for each. The transcript goes to `.agents/reports/chores/`. Without `long` it runs the first three. To compare with main, run the same script in a worktree of `origin/main`.
- Multi-page browser check: `CHITTI_HARNESS=real bun scripts/e2e/homes.ts opus` (or `astra`). A local Homes site puts a cookie banner over the page, filters through a custom dropdown, splits results over two pages and keeps pet rules, monthly fees and the listing reference on each home's own page. The bot must name the cheapest 2-bedroom for one cat with fees counted, its total and its reference. The check fails on an application, a card asking for help or a wrong total. It prints each `browser_computer` call with its status.
- For the two-worker check, use `CHITTI_HARNESS=real bun scripts/e2e/worker-team.ts astra` or replace `astra` with `opus`. It uses the same model subscriptions with two disposable stock sheets. It checks for two separate answers to the manager and a single reply to you with your revised total.
- Chrome reads and edits: `bun apps/server/src/screen/browserComputer.e2e.ts` runs `browser_computer` over the worker MCP endpoint against headless Chrome and a local fixture. It checks a first `fill` on a page that never had focus, visible text without a screenshot, `fill` replacing a field with `retained` true and the typed text kept out of the result, `select` by exact option label, a grouped `form` edit that inspects all targets before typing and reports which edits stuck, pending and delayed results, jumping to a section or control with `find`, table rows and headings, stale refs, overlays, popups and two tabs on one site needing a tab ID. `bun run e2e:screen-steps` checks grouped `screen_steps` in an isolated Chrome. No model usage.
- Native Mac apps: `bun test apps/server/src/harness/macApp.logic.test.ts apps/server/src/harness/claude/claudeHarness.run.test.ts`. A real-harness check is in `features/chat.md`.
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

## Sign-in

`bun run e2e:signin` runs the real vault code with a fake `op` CLI (`logins/fakeOp.ts`), real headless Chrome and the local test site in `apps/server/src/logins/signInFixture.ts` (email page, password page, then Welcome; `/captcha`, `/2fa`, `/sms` variants, plus a form-less script page, a form with unnamed fields and no method, and frames on the same host, a subdomain and another site). It names fields from the listing the way a bot does, calls `sign_in` directly and needs no server.
- Check that it fills the two-step login, a TOTP code, the account picker, the framed and script forms; that an already signed-in tab says so; that the captcha page shows one Sign in needed card, Take over returns the takeover line, and Give back queues "Kausthubh signed in himself"; that a code texted elsewhere puts "•••-4282" on the card; that Not now stops the bot; that a second bot gets the login permission card first; and that the password never reaches the event log files.
- Real model proof (Claude or Codex, never `CHITTI_SEED=lab`): start the test site with `SIGNIN_SITE_PORT=<port> bun apps/server/src/logins/signInFixture.ts`, start `bun run dev` with a real harness, and open `http://127.0.0.1:<port>/captcha/login` in the bot's Chrome over CDP (`Target.createTarget` on the bot's debugging port, as `scripts/e2e/homes.ts` does; `browser_computer` only opens https). Ask the bot to sign in there. Check that the Sign in needed card appears, Take over in the web app, type the email and password and tick the box through the viewer, Give back, and that the bot quotes the Welcome page. Save the transcript and the card at 390 and 1440 in both themes under `.agents/reports/signin/`, and search `.chitti-dev/` and the transcript for the password.

`bun run e2e:cards` does the same for `fill_card` with a made-up card and the checkout in `logins/checkoutFixture.ts`: one form that adds its own spaces, month and year dropdowns, and one frame per field on another site. It checks that filling buys nothing, that every card field is marked for hiding, that a field the card doesn't fit goes to him, and that No is remembered. For a real model, run `confirm-action.ts opus pay` (or `sign-in` for only the sign-ins): the bot fills the card he picks, asks before it pays, and the card number is in none of its session files.

## Android device

`features/android.md` has the screens and steps. The device steps:
1. Reserve the shared AVD in the background: `s=$(emu get --who "chitti/$(git branch --show-current)")`. Never start the AVD by hand or make your own AVD.
2. In T3, call `device_list`, then `device_open` with that host and device. It returns a bound `agent-device` command. Use it for every app launch, deep link (`chitti://b/<bot>`), tap, text entry, alert, snapshot and screenshot. Call `device_screenshot` to look at the screen.
3. Use `adb -s "$s"` only for what `agent-device` can't do: install the APK, `reverse` the server and Metro ports, `logcat`, `dumpsys notification` and the `run-as` Metro host setting. Code texts go through `agent-device telephony sms`.
4. Remove your reverses and run `emu done "$s"` when finished.

`scripts/e2e/adb.sh` and `scripts/e2e/bubble-android.mjs` tap and launch through adb. In T3, run them only when Kausthubh asks.

## Mac and Windows

The verify flow runs on the Mac mini. These checks need it: real harness turns, `mac_app` and Screen Sharing take-over, bot Chrome (`e2e:browser`, `e2e:sessions`, `confirm-action.ts`), `e2e:call` and `e2e:voice` (they record questions with macOS `say` and ffmpeg), 1Password (`scripts/e2e/passwords.mjs`), the doctor's Tailscale tag check, and the Android emulator. On the Windows laptop, only look at the web app in Zen or Firefox. Don't report a Mac check from Windows.

## Flow models

A change to the runner, cards, signals, routines, handoffs, push or reconnect also runs `verify-models`: its TLA+ models must still hold.

## Evidence

Save task evidence under `.agents/reports/<slice>/` (gitignored). Scripts land in `.verify/` (gitignored): `.verify/shots/*.png`, `.verify/e2e/*.png`. Look at the screenshots; a passing script is not proof the screen looks right. For real-harness changes, quote the bot's reply, the harness it ran on and the time it took.

## Cleanup

`kill <dev pid>` stops the server and Vite (process groups). The server closes the bot Chromes it launched. Before deleting `.chitti-dev/`, check none are left: `ps -axo pid,command | rg "$PWD/.chitti-dev/browsers"`. A bot Chrome whose profile folder is gone can't be adopted by the next server, so stop it by its PID. Browser streams stop when the last visible viewer leaves; a lost controller returns its browser lease after 10 seconds. Native Mac take-over still needs VNC on :5900. Delete `.chitti-dev/` only when you want a fresh seed. Keep `.verify/`.

## Feature map

`features/README.md` lists every user-facing feature and how to prove it.

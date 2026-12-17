# Plan: sign-ins and long unattended browser jobs

Asked on 2026-12-17: make Chitti better at sign-ins and autonomous work so the outreach threads (`~/dev/outreach`) can get signed-in browsing done on Wellfound, LinkedIn, X and company sites. This is a plan. Nothing here is built yet.

## The short answer

Chitti already has most of the sign-in machinery: a persistent headful Chrome per bot, `sign_in` with 1Password, a live screen with Take over on the phone and the web, and cookie-based "signed in to" tracking. What it lacks is the job layer. A bot turn can't run through 200 listings without filling its context, it gives up on a captcha after 25 minutes, it stops on a usage limit and doesn't come back, and a T3 thread can only reach the CTO bot and get one block of text back.

Recommendation, in build order:

1. **Jobs.** A job is a brief plus a list of items, stored by Chitti, that a bot works through a batch per turn until the list is done. Results go to a JSONL file. The job survives captchas, restarts and usage limits by parking and resuming, not by keeping a turn alive.
2. **`read_page` for workers.** A tool that loads a URL in the bot's own signed-in Chrome and returns the page's text and links, with per-site pacing. List-shaped work then costs one tool call per listing instead of many browser-use clicks.
3. **Threads can start jobs.** Open `/mcp/t3` to any bot that allows it (not only the CTO), with `start_job`, `job_status` and `job_results`. The thread gets a message when the job finishes.

Sign-ins stay where they are: in one bot's Chrome (a `research` bot already exists). He signs in once per site from his phone through a new "Sign in here" button that opens that site in the bot's Chrome with Take over. Other agents borrow the session by asking that bot for work, never by getting cookies or a debugging port.

Added the same day, after he asked for account creation and sign-in to "be seamless", with better cards, and for bots to run them on their own. See "Accounts: create, sign in, and the cards". In short: he says "go through Wellfound" and the bot signs in or creates the account by itself. He sees one card per site only when a step really needs him: approving a new account, or a captcha, SMS code or Duo. Each card shows the whole sign-in so far, not just the current step.

## What Chitti does today

### Chrome and sessions

- Each bot has its own Chrome profile at `<CHITTI_HOME>/browsers/<botId>` (`apps/server/src/screen/browsers.logic.ts:9`). Chitti launches it headful at 1280x800 with `--disable-blink-features=AutomationControlled` so Google sign-in works, and a debugging port Chrome picks itself (`apps/server/src/logins/chittiChrome.ts:86-101`). Headless is refused by Google because the user agent says HeadlessChrome (build brief, "Browser and computer use").
- Chrome closes after 5 minutes with no turn and nobody watching (`BROWSER_IDLE_MS`, `apps/server/src/screen/browsers.logic.ts:4`). Cookies stay on disk, so sessions survive the close and a server restart. After a restart Chitti adopts a running Chrome once the PID checks out over CDP (`chittiChrome.ts:60-78`).
- A new bot's profile is a one-time copy of the old shared `<CHITTI_HOME>/chrome` profile (`apps/server/src/screen/browsers.ts:8`, `:64`). After that, profiles never share cookies.
- Workers drive Chrome with ChatGPT's browser-use extension through a `chitti_chrome` MCP server pinned to the bot's Chrome. Each browser call has a 45 second cap (`apps/server/src/harness/screenMcp.ts:29`). Claude workers get the same server through a shim.
- Chitti reads each bot's session cookies every 10 seconds while its Chrome runs and lists "signed in to" sites on the Passwords page (`apps/server/src/logins/siteSessions.ts`, `apps/server/src/logins/sessions.logic.ts`). It only looks at cookie names and expiry.

### Sign-ins

- Order: saved session, Chitti's own passkey (CDP virtual authenticator), a 1Password login typed by `sign_in(site)`, an emailed code read through Executor's Gmail. Only SMS, Duo and captchas need him (build brief, "Logins").
- `sign_in` lives in `apps/server/src/logins/loginTools.ts:275`. Passwords never reach a model. With no saved login he gets a private new-login card. Allow, Ask or Never is per bot and per 1Password item.
- Captchas, frames, OAuth buttons and unknown pages get the Take over card. `need_you` (`apps/server/src/cards/cards.ts:266`) posts a live-screen card and a phone notification. Take over holds the lease `browser:<botId>`, pauses only that bot, and sends his taps as CDP `Input.*` events (`apps/server/src/screen/browserStream.ts`). Both the web app and the Android app have the viewer (`apps/web/src/features/screen/Viewer.tsx`, `apps/android/src/features/screen/ScreenViewer.tsx`), and the public workers.dev link works away from home.

### What the Mac shows (read-only, 2026-12-17)

- Four bot profiles exist: `jarvis`, `potibo---cto`, `research`, `school`. No bot Chrome was running.
- Session cookies by profile: `school` has Google, Microsoft, NCSU Shibboleth and Moodle. `research` and `potibo---cto` have Google, Microsoft and YouTube. `jarvis` has none.
- **No profile on this Mac has a LinkedIn, Wellfound, X or Otta session.** That includes the Mac's own Chrome profiles (`Default`, `Profile 3`). So every outreach site needs a first sign-in by him.
- A Chrome from a sign-in test has run for 9 days on a temp profile (`/var/folders/.../chitti-logins-DUYIfj/chrome`, PID 33699). I left it alone; whoever started it should close it.
- The Mac has a 1920x1080 display online, so headful Chrome has a screen to draw on.

### Long work

- A manager hands work to workers with `work` (`apps/server/src/bots/botTools.ts:41`). A worker report comes back as chat text. The `workers` skill says to split only when parts are independent and that workers share one Chrome.
- A card a tool waits on closes after 25 minutes without an answer (`CARD_WAIT_MS`, `apps/server/src/cards/cards.ts:18`). The phone reminder for an open card fires after 60 minutes (`apps/server/src/push/push.ts:10`), so it never fires for these cards.
- If the manager hits a usage limit after work has started, the turn ends with an error and nothing resumes it (`apps/server/src/bots/runner.ts:1121-1160`). Before work starts, Chitti waits for the limit to reset and retries.
- After a server restart, an interrupted bot gets a new turn telling it to check where things stand.
- Routines run turns on a schedule, a Gmail or phone watch, or a webhook. None of them carry progress through a list.

### How other threads reach Chitti

- `/mcp/t3` (`apps/server/src/http/server.ts:362`) serves exactly two tools: `ask_cto` and `cto_answer` (`apps/server/src/cto/ctoTools.ts`). Only the bot with the CTO plugin answers. The ask is a handoff; the answer comes back as text via `t3 thread send`, or by waiting on `cto_answer` outside T3. At most 3 open asks per thread.
- There is no way for a thread to ask the `research` bot, start something long, or get structured results.

## Blockers for "go through 200 Wellfound listings and save the ones that sponsor visas"

| # | Blocker | Where | Fix |
| --- | --- | --- | --- |
| 1 | Not signed in to Wellfound, LinkedIn or X anywhere | cookie check above | He signs in once per site in one bot's Chrome (sign-ins, below) |
| 2 | One turn holds the whole list in model context; 200 pages of text overflow it, and compaction loses its place | runner and harness have no item ledger | Jobs: Chitti keeps the list and hands out batches |
| 3 | A captcha at 2 a.m. closes after 25 minutes and the worker stops | `cards.ts:18` | Jobs park on a blocked card instead of holding a turn; the card stays open until he handles it |
| 4 | A usage limit mid-job ends the turn with no retry | `runner.ts:1121-1160` | Jobs resume when the crew is back (`selectCrew` already knows `retryAt`) |
| 5 | Browser-use clicking costs many model steps per listing | `screenMcp.ts` | `read_page`: one call returns the page's text and links from the signed-in Chrome |
| 6 | Results come back as one chat message | `work` reports, `reply_bot` | Jobs write `results.jsonl` the caller reads with a cursor |
| 7 | A thread can't ask any bot but the CTO | `ctoTools.ts` | Thread job tools on `/mcp/t3` |
| 8 | Sites ban accounts that load too many pages too fast (LinkedIn's terms forbid scraping) | nothing paces today | Per-site pace and daily cap in `read_page`, defaulting low for LinkedIn and X |

Blockers 2 to 4 share one cause: progress lives in a model turn. Move it into Chitti's event log and each of them becomes "resume the next batch".

## Sign-ins: options

### A. Sign in once in the research bot's Chrome, from his phone (recommended)

Add "Sign in to a site" on the Passwords page, per bot. It opens the site's sign-in page in that bot's Chrome and opens the live viewer with Take over already held. He types or taps through 2FA and captchas himself, then taps Done. Chitti then reads the cookies and the site shows under "signed in to".

- Reuses Take over, the viewer on both clients, and `siteSessions`. No new secret path.
- Works for sites where `sign_in` can't help: Google OAuth buttons, X's captcha, LinkedIn's email PIN, magic links.
- A saved 1Password login still lets `sign_in` handle routine re-logins without him.
- Cost: typing on a phone through a 1280x800 live view is fiddly. The laptop web app is easier.

### B. Copy cookies from a browser he signs in to elsewhere

He signs in on his laptop's browser, exports cookies (or a Playwright `storageState`), and Chitti imports them into a bot profile.

- Fast for many sites at once.
- Sites bind sessions to device signals. LinkedIn and Google often log a copied session out or challenge it. Raw cookies would pass through a file or form, which the safety rules try to avoid.
- Not recommended except as a fallback for a site that refuses Chitti's Chrome.

### C. One shared "identity" Chrome that every bot leases

Keep job-site sessions in a single profile and let bots take a `site:<host>` lease to use it.

- One place to sign in, and every bot can use LinkedIn.
- Chrome allows one process per profile, so bots would queue for it, and the Take over and live-tile code assumes one Chrome per bot. Leases today cover only `browser:<botId>`, apps and the desktop (`apps/server/src/leases/leases.logic.ts`).
- Not needed: other bots and threads can ask the research bot instead.

### Keeping sessions alive

- `siteSessions` already knows each session cookie's expiry. Add an `account.health`-style "signed out of LinkedIn in research's Chrome" notice when a watched site's cookie disappears or will expire within a day, so he re-signs in before a job hits it instead of during it.
- Gmail stays on the Executor Gmail account (API), not the browser.

### How other agents borrow a session

Only by asking the bot that holds it. Never hand out cookies, a profile copy or the debugging port.

One gap to close later: every bot Chrome listens on a localhost debugging port with `--remote-allow-origins=*` (`chittiChrome.ts:92-93`), and the port is written to `DevToolsActivePort` in the profile. Any process on the Mac running as `dabot`, including any T3 thread, can attach and read every cookie. Chrome's `--remote-debugging-pipe` would close it, but Chitti's adoption-after-restart depends on the port, and the ChatGPT extension's own channel is separate. Treat this as a hardening step after the job work, sized medium, and say so in the outreach repo's AGENTS.md meanwhile ("never attach to Chitti's Chrome").

## Accounts: create, sign in, and the cards

He wants to tell a bot the work ("go through Wellfound and save the startups that sponsor visas") and have it deal with the account on its own. If he has an account, it signs in. If he doesn't, it makes one. It shows him clear cards only when it needs him.

### What happens today, step by step

- **Existing account, saved password.** Works without him: `sign_in` types the 1Password login (`apps/server/src/logins/loginTools.ts:275`).
- **Authenticator code.** Works without him: Chitti reads the 1Password one-time code.
- **Emailed code.** The build brief says Chitti reads it through Executor's Gmail. The code doesn't: `sign_in` finds a code field and shows him a `login-code` card to type the code (`loginTools.ts:347`, `:380`, `packages/core/src/protocol.ts:254`). LinkedIn's sign-in PIN and most "check your email" sites stop here.
- **Magic link.** No handling. The bot gets stuck or calls `need_you`.
- **"Continue with Google".** It counts as an OAuth button, so `sign_in` shows a blocked card and he has to take over (`loginTools.ts:321-334`). The `research` and `potibo---cto` Chromes already hold a Google session, so most of the time this is just clicking his account on Google's chooser page.
- **Captcha, SMS, Duo, Google prompt.** He has to do these. Each is its own card.
- **New account.** No flow at all. There is no tool, no card and no password generator. The new-login card saves a login he types himself (`protocol.ts:285-297`), but nothing helps a bot sign up.
- **Cards.** One sign-in can raise up to four separate cards in turn: permission, login, code, then blocked or "Approve on your phone". Each card shows only its own step, and each closes after 25 minutes. He can't see which account a bot is using, what Chitti already did, or what happens after he answers.

### Make signing in to an existing account hands-free

1. **Read emailed codes and magic links.** When `sign_in` lands on a code page that says the code went to email, Chitti watches the bot's Gmail account through Executor for up to 5 minutes. It only accepts a message sent after the request, from the site's own domain (the same Public Suffix List rule `sign_in` uses for hosts). It types the code itself, or opens the link in the same tab, and the bot gets only "typed" or "failed". The model never sees the email. If nothing arrives, he gets the code card as today. Size: medium. The Gmail watch in `apps/server/src/signals/gmail.ts` and the Executor account tools already exist.
2. **"Continue with Google" for a known account.** Add a per-site setting, "Sign in with Google as <account>". When the bot reaches `accounts.google.com` from that site, Chitti clicks the matching account on Google's chooser. A first-time consent screen ("Wellfound wants to see your email") becomes an approval card the first time, and later sign-ins skip it. Microsoft gets the same treatment. Size: medium. Google changes its chooser page, so this needs a fallback to Take over.
3. **One record per site account.** For each bot, Chitti keeps site, account (email or username), sign-in method (password, Google, passkey or emailed code), the 1Password item ID, and when it last worked. The Passwords page shows these records. The bot reads them, so it never has to guess which account to use. This extends the "signed in to" list Chitti already builds from cookies. Size: small.
4. **Sign in before the long job starts.** At the start of a job, the bot checks each site the job needs (from step 3 and the cookie list) and signs in to every one before item 1. Anything that needs him then comes as one card up front ("Before I start: LinkedIn wants a captcha, X wants an SMS code"), not at 2 a.m. halfway through. Size: small once jobs exist.

### Create accounts

A new tool, `create_account(site)`, that a bot calls when step 3 has no account for the site and the site's sign-in page offers sign-up.

1. If the site offers "Sign up with Google", the bot uses it. There's no new password, and the consent card covers it.
2. Otherwise the bot fills the sign-up form from what Chitti knows about him: name, email, school, location and links, from the Everyone memory. Chitti generates the password with 1Password (`op item create --generate-password`). It saves the item tagged `chitti` before submitting, so a crash can't lose it, and types the password itself, as `sign_in` does.
3. Creating an account is a submission, so it always waits for an approval card first. The card shows: site, the email it will use, the fields it filled (but not the password), whether it's Google sign-up or a new password, and the site's terms link. He taps Create or Not now.
4. Chitti then reads the email verification code or link on its own, as in step 1 above.
5. Onboarding questions ("What roles are you looking for?", "Open to relocation?") come from memory. The bot asks him only about fields memory doesn't cover, in one question card with all of them, not one card per field.
6. When it's done, Chitti writes the site account record and posts one quiet line in chat: "Made a Wellfound account as <email>, saved to 1Password."

Rules that stay. Bots never accept a paid plan, a trial that needs a card, or a recruiter-visible "open to work" switch without a separate approval. A site where he already has an account (Chitti finds the email in the site account records or the sign-in page says the account exists) gets a sign-in, never a second account. Size: medium to large, mostly the form filling and the card.

One decision for him: which email new accounts use. The recommendation is his personal Gmail, because outreach replies and recruiter messages should reach him, and Chitti already reads that inbox through Executor.

### Better cards

Replace the separate permission, login, code, phone and blocked cards for one sign-in with **one sign-in card that updates in place**:

- At the top: the site's icon and name, the account (email or username), and the goal from `reason` ("to check 200 Wellfound listings").
- A short step list, filled in as it goes: "Password typed", "Code read from Gmail", then the one step that needs him now, highlighted ("Solve the captcha", with the live screen and Take over; or "Type the SMS code sent to •••-4282", with the field inline).
- After he acts: "Back to research. Signing in…", then the card collapses to a one-line note "Signed in to Wellfound as <email>".
- On the phone, the push says the site and the one thing needed ("Wellfound needs a captcha"). Opening it lands on the card with the screen already open.

A job gets a **progress card** that stays in chat while it runs: "Checked 84 of 200, 12 sponsor visas, 2 couldn't load". It has a small table of the latest matches (the `show_card` blocks already support tables), Pause and Stop buttons, and, when parked, the reason and the button that fixes it. When the job ends, the card turns into the result: the table of matches with links and a link to the full results.

These reuse the card ledger from `audit-state-cards-push-browser-dec.md` §3.1: one card ID for the whole sign-in or job, updated by events, closed once. The audit counted four of the last 80 PRs as fixes for stale or duplicate cards, so fewer cards per sign-in also means fewer of those bugs. Size: medium for the sign-in card, medium for the job card, both on web and Android.

### Running on its own

Together with jobs, this means:

| Situation | Needs him? |
| --- | --- |
| Saved password, authenticator code, passkey | No |
| Emailed code or magic link | No (after step 1) |
| Google or Microsoft sign-in to an approved account | No (after step 2; first consent once) |
| New account | One approval card, then nothing |
| Captcha, SMS code, Duo, security key | Yes: one card, the job parks until he's done |
| Paid plan, application, message to a person | Yes: approval card, as today |

## Autonomy: options

### A. Jobs in Chitti's event log (recommended)

A job has a bot, a brief, an item list (URLs, or a search the first batch expands into items), an output shape, per-site pace, and a status. Events: `job.started`, `job.items.added`, `job.item.done` (with the result row), `job.parked` (blocked card or usage limit), `job.resumed`, `job.finished`, `job.stopped`.

- Chitti runs one worker turn per batch of, say, 10 items. The brief says: here are 10 items, return one result per item with `job_result`. A fresh worker each batch keeps context small.
- On a blocked page, the worker calls `need_you` as today. For a job, the card doesn't close at 25 minutes. The job parks, the turn ends, and the card stays open with a phone reminder until he takes over and gives back. Then the job resumes with the item that blocked.
- On a usage limit, the job parks with `retryAt` and resumes when `selectCrew` says the crew is back.
- On a restart, replay rebuilds the job from events and the next batch starts from the first item not done.
- Results go to `<CHITTI_HOME>/jobs/<id>/results.jsonl` and to a small chat card ("research: 200 checked, 31 sponsor visas, 4 couldn't load").
- Size: large. It touches the runner, cards, push, a new `jobs` feature folder, a protocol schema, and a statechart (`docs/statecharts/`), because parking and resuming is the kind of flow that has had card and handoff bugs before.

### B. Routines with a progress file

Let a routine rerun every few minutes and tell the bot to keep its place in a file in its folder.

- Small: no new runner code.
- The model owns the bookkeeping, so it skips or redoes items, and a captcha still closes after 25 minutes. Fine for a one-off, not something to build on.

### C. Hand long jobs to a cloud browser service

Browserbase, Steel, Browser Use Cloud, Anchor or Kernel run Chrome elsewhere with saved profiles and a live view for handoff.

- They handle scale and parallel sessions.
- Sessions would live on someone else's machine, logins would come from a datacenter IP that LinkedIn and Google challenge more, and it adds a paid account. Chitti's Mac Chrome with his home IP is the better place for his own accounts.

### `read_page` (pairs with A)

A worker tool: `read_page(url)` opens a background tab in the bot's Chrome, waits for load, returns the readable text (capped, say 12k characters like `MAX_RESULT` in `connections/gatewayTools.ts:30`) and the page's links, then closes the tab. It checks a per-site pace (default one page every 8 seconds, LinkedIn and X slower, with a daily cap) and refuses non-HTTPS and Chitti's own hosts. Clicking, forms and anything that changes state stay on browser use. Size: small to medium: Chitti already has CDP, `pageFor`, `textOf` (`chittiChrome.ts:198-217`) and the recovery code.

## How other threads use it: options

### A. Thread job tools on `/mcp/t3` (recommended)

Add tools next to `ask_cto`:

- `start_job({ bot, brief, items?, output })` returns a job id. `output` names the fields for each result row, for example `{ company, url, sponsors_visa, evidence }`.
- `job_status({ id })` returns counts and whether it is parked waiting on him.
- `job_results({ id, after? })` returns result rows from a cursor, so a 200-row result doesn't land in one message.
- In a T3 thread, Chitti sends "[Chitti] Job 12 finished: 200 checked, 31 matches. Call job_results." with `t3 thread send`, as `ask_cto` answers do today.

A bot takes jobs from threads only with a per-bot rule "Take jobs from coding threads" (Allow or Ask), like the CTO plugin's rule. A thread is never him: it can't approve a card, submit, apply or send. The outreach repo's own rule "never apply to a job" matches.

Since the files live on the same Mac, a thread could read `results.jsonl` directly, but the MCP tool keeps the rules in one place and works for the laptop too.

Size: medium, after jobs exist.

### B. Generalize `ask_cto` into `ask_bot` for threads

Let a thread name any bot that allows it. The answer comes back as text.

- Small, and useful now for short signed-in lookups ("is this founder's LinkedIn headline still X?").
- Not enough for 200 items: one text answer, no progress, no cursor.
- Worth doing first as a stepping stone, because jobs reuse its "which bot takes thread requests" rule.

### C. Give threads a browser tool backed by a bot's Chrome

`/mcp/t3` exposes `read_page` itself, so a thread can read a signed-in page directly.

- Fastest for a thread doing its own research.
- The thread's model then drives his LinkedIn session without the bot's rules, pace or memory, and Chitti can't tell which thread did what in the bot's chat. Hold off until A shows real gaps.

## How other agent browsers do it

From my knowledge, not rechecked on the web this session. `docs/research/research-chrome-tailscale.md`, `research-codex-browser.md` and `research-open-alternatives-dec.md` cover the Chrome side with sources.

- **Persistent profiles.** Browserbase (contexts), Steel, Browser Use Cloud, Anchor and Kernel all save a profile per identity and reuse it across sessions. Playwright's `storageState` and `launchPersistentContext` are the local form. Chitti's per-bot `--user-data-dir` is the same idea, kept on his Mac.
- **Handoff.** OpenAI's agent and Operator pause on sign-ins and captchas and let the user take over the remote browser, then resume. The cloud services expose a live-view URL for the same thing. Chitti's Take over card is this already; what it lacks is waiting longer than 25 minutes without holding a turn.
- **Captcha solving.** Several cloud services offer automatic captcha solving. Chitti shouldn't: it fights the sites he needs to stay in good standing with, and he can tap the captcha.
- **Long jobs.** Browser Use and the cloud services leave batching to the caller. Agent products that run long tasks (OpenFuse in the alternatives note) resume from saved receipts, which is option A here.

## Build order

| Step | What | Size | Depends on |
| --- | --- | --- | --- |
| 1 | Site account records (site, account, method, 1Password item, last worked), shown on the Passwords page | small | none |
| 2 | "Sign in to a site" button per bot on the Passwords page, opening Take over on that site (web and Android) | small | none |
| 3 | He signs in to Wellfound, LinkedIn and X in the `research` bot's Chrome; save the logins to 1Password when the site allows | his time, 15 minutes | 2 |
| 4 | Emailed codes and magic links read from Gmail by Chitti, not by the model | medium | none |
| 5 | "Continue with Google" for an approved account, with a consent card the first time | medium | 1 |
| 6 | One sign-in card that updates in place, web and Android, on the card ledger | medium | none |
| 7 | Session-expiry notice from `siteSessions` for watched sites | small | 1 |
| 8 | Thread `ask_bot` on `/mcp/t3` with a per-bot "take requests from threads" rule | small | none |
| 9 | `read_page` worker tool with per-site pace and daily cap | small to medium | none |
| 10 | Jobs: events, batches, sign in to every site up front, parking on cards and limits, `results.jsonl`, TLA+ model of park and resume | large | 9 |
| 11 | Job progress and result card, web and Android | medium | 6, 10 |
| 12 | `create_account`: Google sign-up first, else generated 1Password password, approval card, email verification, onboarding from memory | medium to large | 1, 4, 5, 6 |
| 13 | Thread job tools `start_job`, `job_status`, `job_results` | medium | 8, 10 |
| 14 | Close the localhost debugging port exposure (`--remote-debugging-pipe` or a per-launch origin allowlist) | medium | none |

Steps 1 to 9 make sign-ins mostly hands-free and give the outreach threads short signed-in lookups. Steps 10, 11 and 13 are the 200-listing job. Step 12 comes after the sign-in pieces it reuses. Before step 12 he signs up to new sites himself through step 2.

## Proving each step

- Step 1: in a worktree with `CHITTI_HARNESS=fake`, open a bot's Passwords entry, start a sign-in to a test page on the dev server, take over from the 390-wide web view and the Android emulator, give back, and see the site listed. I didn't sign in to anything for this plan, so a real Wellfound sign-in is his step 2.
- Steps 5 and 6: a local fixture site with 50 listing pages, one of which shows a fake captcha page. The job should park on that page, keep the card open past 25 minutes (with a shortened clock in the test), resume after Give back, and finish with 50 rows. A restart mid-job should not redo finished rows.
- Step 7: from a T3 thread in a throwaway T3 (`CHITTI_T3_BASE_DIR`), start a job, receive the finished message, page through `job_results`.

## What I couldn't check

- Which Google account the `research` and `potibo---cto` Chromes are signed in to. I only read cookie names, not values.
- How Wellfound, LinkedIn and X send sign-in codes today (email, SMS or app), which decides how much step 4 covers.

- Whether Wellfound, LinkedIn and X accept a sign-in from Chitti's Chrome with `AutomationControlled` turned off, and how often they challenge it. That needs a real sign-in, which this task ruled out.
- Which of these sites are in the 1Password `agent` vault. I didn't read the vault.
- How many pages per hour each site tolerates before it challenges or restricts the account. The pace numbers above are cautious guesses.
- Whether the ChatGPT browser-use extension and a `read_page` tab in the same Chrome interfere with each other. A smoke test on a dev bot would show it.
- The cloud browser services' current features and prices; that section is from memory.

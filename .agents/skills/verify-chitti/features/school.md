# School and study bots

## Sub-features

- Templates are API only; the New bot form has no picker. `bot.create` with `template: "school"`, `"study"` or `"research"` writes `apps/server/src/bots/templates/<name>/AGENTS.md` into the bot folder, and rewrites it whenever the template changes. A template's `skills/<name>/` folders are copied into the bot's `.agents/skills/` the same way (school's `coursework` skill: how to do and audit each kind of assignment); check with a real turn that asks Sol to read a line from the skill. `memoryFrom: ["school"]` lets study read school's facts.
- Chrome for bots: real-harness turns get the `chitti_chrome` MCP server, which is Codex browser use (ChatGPT's `cua_repl` with only the browser surface) pinned to the bot's own Chrome. When a browser tool first needs it, Chitti starts that Chrome, loads ChatGPT's Chrome extension into it over CDP (downloaded from the Web Store into `<home>/extensions/chatgpt/<version>`), and points `/tmp/chitti-browsers-<hash>/<botId>.sock` at the socket the extension's native host opened in `/tmp/codex-browser-use`. That host only accepts OpenAI-signed processes, so the link is a symlink, never a relay. Claude reaches the same server through `harness/screenMcp.ts`, which adds Codex's turn metadata and answers the site prompts. Each bot Chrome has the profile `.chitti-dev/browsers/<botId>`. Steps show "Used Chrome", and the turn's first one adds a live tile to the chat. Check with two real bots at once: each answer comes from its own Chrome (`curl <port>/json/list` per profile) and no step says "Used the Mac".
- `browser_computer` reads and edits the bot's Chrome with or without the extension. `{type:"look"}` returns visible text and controls with refs (`screenshot:false` skips the image). `{type:"fill",ref,text}` replaces a fillable field and reports `retained` without echoing the text. `{type:"select",ref,option}` takes an exact option label. Every input sends the latest `frame`, and a stale frame, a covered target or a changed page returns fresh controls without acting. Two visible tabs on one site need `tabId`. The bot asks with `confirm_action` before a final control, and secrets go to `sign_in`. Proof: `bun apps/server/src/screen/browserComputer.e2e.ts` (see `SKILL.md`).
- `sign_in`: types a 1Password login only when one of the item's websites is the page's exact host, and only with that bot's permission for that item (Allow/Ask/Never; Ask posts an Allow card). No match opens the new-login card. Call it again on the password page and each second step (authenticator, SMS, phone approval). NC State: the `shib.ncsu.edu` item lists both `shib.ncsu.edu` and `login.microsoftonline.com`, so it matches both pages. The `gmail` items list only `google.com`, so `accounts.google.com` gets the new-login card the first time.
- Duo card: `need_you` with `until_left: "duosecurity.com"` watches the Duo tabs open when it was posted. It clears when one of them shows Duo's success or "Is this your device?" screen, or leaves Duo. Other tabs, a closed tab, or a failed read of Chrome's tab list keep it waiting.
- Kriyan: `planner_connect` opens kriyan's OAuth sign-in (PKCE, Clerk) in Chitti's Chrome with the callback on the Mac (`http://127.0.0.1:<PORT>/api/kriyan/callback`). The bot signs in to Google (saved session, `sign_in` on `accounts.google.com`), posts `need_you` only for what needs him, and clicks Allow. Token in `<home>/kriyan-oauth.json`. `planner_sync` upserts assignments and exams by key (links in `<home>/kriyan-links.json`) and refuses class items; class meetings are one weekly repeating event per course, changed with `planner_class_change` (cancelled or moved: that meeting only, once it's the series' next; permanent: the series), and `planner_remove` refuses a repeating class. `planner_done` needs a receipt, `planner_read` reads. Connections shows the status.
- Pages: `GET /api/bots/<id>/page/<path>` serves a bot's files under a sandbox CSP that blocks network calls. A folder holding an `OPENS` file (a date) answers 403 until that day. `[Title](page:lessons/x.html)` in a reply opens the viewer at `/b/<bot>/page/<path>`; Android opens it in the browser.
- Uploads: `POST /api/bots/<id>/files?name=<folder/path>` writes into that path; a bare name goes to `files/`, as `name-2.ext` and so on when that name is taken, so chat attachments never overwrite each other.

## How to get to it (user POV)

The school and study bots in the sidebar. The morning check runs at 8:00 and the study block at 8:45 as routines.

## Driving it

- Private cards and second steps: `bun run e2e:signin` (see the Private sign-in cards section of `SKILL.md`).
- Login flow without a real site: `bun run e2e:logins` (single page, two-step, named submit button).
- Duo card on real Chrome: `bun run e2e:duo` (opens 8 other tabs while the card waits, then shows a success screen).
- Kriyan without his account: `bun test apps/server/src/planner` (fake MCP and fake OAuth servers), and `bun run e2e:kriyan` against the real kriyan with its public test account: `planner_connect` opens the sign-in in a headless Chitti Chrome, the script signs in and approves like the bot would, the callback says "Kriyan is connected", and `planner_read` reads over MCP.
- Real Chrome: `CHITTI_HARNESS=real bun run dev`, create the school bot (`{"type":"bot.create","id":"school","about":"...","apps":[],"template":"school"}`), send it a read-only browsing task on a public page and look for "Used Chrome" steps and the answer.
- Viewer: upload an HTML file to `lessons/...`, send `[Lesson](page:lessons/...)` to a fake-harness bot (it echoes the link), click it, check the iframe renders and `/b/<bot>/page/...` is the URL.

## Gotchas

- A real NC State sign-in reaches Duo, which pushes by itself to the device Duo calls "Android" (•••-4282). Warn him before testing it, and check that device is the one he carries.
- Codex runs a long tool call (`need_you`, `planner_connect`) in the background and keeps working. The school instructions tell it to wait; check its steps if a card clears early.
- Bot Chrome is headful and closes after five idle minutes with no turn or viewers. Stopping the dev server closes its Chromes. Use `bun run e2e:browser` for lifecycle proof.
- Dev and production keep separate Chrome profiles and separate kriyan tokens, so each needs its own sign-in.

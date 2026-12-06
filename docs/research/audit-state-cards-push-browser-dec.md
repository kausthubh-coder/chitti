# Audit: state, cards, alerts, push, browser and computer use (Dec 2026)

Written 6 Dec 2026 from `main` at `b71b8b7` (#131). Planning only: nothing here is built. Paths start at `apps/server/src/` unless they start with `packages/`, `apps/` or `docs/`.

**Short version.** The event log is sound and stays. What hurts is everything built on top of it without its own state:

- A card has no status of its own. "Open" means `answer === null` on a chat item, and nine code paths close cards by writing a fake answer (`dismissed`, `handled`).
- "Does he need to know?" is worked out in five places: the server's push switch, the Android JS, the Kotlin module, the sidebar summary and the away-push watcher.
- Leases are checked after the fact. A bot takes the Mac's apps lease only after a step labelled "Used the Mac" has already run.

Four of the last 80 PRs fixed stale or duplicate cards. Seven fixed pauses, restarts and handoffs. #126, which added away pushes, touched 38 files and needed five reviews.

The target is one card ledger with explicit statuses, one attention model that every surface reads, one notice outbox for the phone, and one lease-fenced driver per bot's Chrome and the Mac's apps.

---

## 1. How each area works today

### 1.1 State

- **Event log.** `events/eventLog.ts`: SQLite `events` table (seq, type, bot_id, payload) plus `receipts` keyed by command id. `commit(commandId, decide)` runs a command once. A retried id gets the stored receipt back, failures included. `append()` writes events with no command id. The log also keeps the reduced state in memory and fans events out to subscribers in order through an outbox.
- **Reducer.** `packages/core/src/state.logic.ts` `applyEvent`, shared by the server and both apps. `AppState` (`protocol.ts:880`) holds bots, items (the last 300 per bot, `ITEMS_KEPT`), facts, routines, leases, rules, devices, handoffs, signals, `activity` (500 tool uses) and `signalsSeen` (1,000 ids).
- **Derived views** in core: `summarize()` (status line, need/work/done), `openCard()`, `endedCards()` (which cards should close), `activity()` (the "browsing…" words), `notify.logic.ts` (alerts, the live notification, away-push turn watch).
- **Commands.** `commands/commands.logic.ts` `decide()`. Side effects then run in `app.ts` `dispatch()`, one switch per command type.
- **Clients.** `packages/core/src/client.ts`: one WebSocket. `hello {after}` gets a `catchup` (500 events or fewer) or a full `snapshot` of `AppState`, then live `event`s, `live` text, `caption`, `phone`, `notify`. Commands are held in memory and re-sent with the same id after a reconnect. The web store (`apps/web/src/lib/store.ts`) and the Android store (`apps/android/src/lib/store.ts`) wrap it with `useSyncExternalStore`. Other pages poll REST every 30 to 60 s (`useApi`, `useConnections`, `UsagePage`).
- **Runner state that is not in the log.** `bots/runner.ts` keeps `busy`, `paused`, `seen`, `holdTimers`, `idleTimers`, `compacting`, `sideThreads` and `astraSessions` in memory. #116 moved the queue, held reports and cut-off tasks into the log. Pauses are logged (`bot.paused`/`bot.resumed`), but the runner's `paused` map is what it actually acts on, and startup writes `bot.resumed` for every bot.

### 1.2 Cards and alerts

- **A card is a chat item**: `{kind:"card", card, answer: CardAnswer|null, waits?}` (`protocol.ts:577`). There are ten card types: question, approval, blocked, watch (the live browser tile), login, login-code, login-phone, login-permission, phone-access and dynamic.
- **Posting.** `cards/cards.ts`. `ask()` posts a waiting card (`waits: true`) and parks a promise in three in-memory maps (`waiters`, `owners`, `releases`), with a 25-minute timer and, for Duo-style cards, a 3-second poll of Chrome (`leaving.logic.ts`). `show()` posts a card that doesn't wait (question, request_approval, show_card).
- **Closing**, which means appending `card.answered` with an answer, happens in all of these places:
  1. his answer: `decide` case `card.answer`
  2. timeout and abort: `cards.ts` `close()`, answer `dismissed`
  3. Stop: `cards.release(botId, true)`
  4. take-over and give-back: the in-memory `takeOvers` map in `app.ts:162`, then `handled` or `dismissed`
  5. startup: every waiting card is dismissed (`app.ts:117`)
  6. `endedCards()` after every `item.added` and `turn.ended`: a watch tile whose turn ended, a question he answered by typing, an older copy of the same ask
  7. `signedInElsewhere()` for link cards
  8. the Duo poll, through `dispatch('watch:…')`
  9. calls, which settle approvals by voice
- **Routing his answer** in `dispatch` `card.answer` tries four handlers in order: `cards.deliver()` (a waiting tool call), then `phone.answered()`, then `calls.takesAnswer()`, then `runner.send(answerForModel(...))`.
- **Web UI**: `apps/web/src/features/chat/Cards.tsx`, `DynamicCard.tsx`, `SignInCard.tsx`. **Android UI**: `apps/android/src/features/chat/Cards.tsx`, `DynamicCard.tsx`, `SignInCard.tsx`.
- **Other alerts**: handoffs are their own events (`handoff/handoffTools.ts`) shown as note lines. Signals (`signals/signals.ts`) wake bots and show up only as the bot's reply. Routines run from `scheduler/`.

### 1.3 Notifications

- **Server push.** `push/push.ts` `startPush()` sends FCM data messages directly (`push/fcm.ts`), one `if` per kind: `message` (away push, from `watchTurns()`), `alert` (on `item.added` of a card), `alert-closed` (on `card.answered`), `activity` (the live notification, debounced 2.5 s), and `call`, `call-answered` and `call-ended`. Only `message` checks presence (`push/presence.ts`, 30 s renew, 75 s expiry) and carries the event seq.
- **Android JS.** `apps/android/src/features/notifications/notifications.ts` also builds alerts and the live notification from the socket state (`newAlerts`, `activityFor`) while the app is alive.
- **Kotlin.** `apps/android/modules/chitti-notifications/.../ChittiNotifications.kt` `receive()` dispatches on `chitti_kind`. Messages go through `ChittiInbox.kt` and `ChittiMessageWorker.kt`: ordered by seq, kept in SharedPreferences, one WorkManager worker per bot. Alerts go into an in-memory `shownAlerts` map keyed by `itemId.hashCode()`. Answering from a notification POSTs `/api/commands` with `commandId = "notif-<random UUID>"`.
- **Web** has no push. It shows a count in the tab title (`App.tsx:68`) and the sidebar dot.

### 1.4 Browser and computer use

- **Chrome per bot.** `screen/browsers.ts` (launch, adopt after a restart, close after 5 idle minutes), `logins/chittiChrome.ts` and `logins/cdp.ts` (CDP over `/json` plus a WebSocket).
- **Bot driving.** Codex browser use: ChatGPT's extension is loaded over CDP (`screen/chatgptExtension.ts`), and the `chitti_chrome` server is `cua_repl` with only the browser surface, pinned to that Chrome by a symlinked socket (`screen/browserUse.ts`, `harness/browserUse.logic.ts`). Claude reaches it through a stdio shim (`harness/claude/codexBrowser.ts`, `throughShim`). Mac apps use `cua_repl` with only the computer surface (`harness/codex/codexHome.logic.ts`).
- **Other CDP users of the same Chrome**: `sign_in` typing (`logins/loginTools.ts`), the Duo "leaving" poll (`cards.ts`, every 3 s), cookies and sign-out (`logins/cookies.ts`), and the live stream (`screen/browserStream.ts`: screencast JPEGs, a 1 s `/json` tab poll, take-over input checked against the `browser:<bot>` lease epoch, and a 10 s grace before giving control back).
- **Leases.** `leases/leases.ts` and `leases.logic.ts` cover three resources: `apps`, `desktop` and `browser:<bot>`. The runner takes `apps` in `claimScreen()` (`runner.ts:282`) when a step's label is "Used the Mac". Only he ever holds `browser:<bot>`. Taking over pauses the bot by aborting its manager and workers (`pauseForHuman` → `waitForMac` → `abortAll`).

---

## 2. What hurts, ranked by harm to him

The ranking uses his two goals: bots that finish chores without babysitting, and an app that feels fast and live.

### P1. A card's lifecycle lives in nine places, and its status is never written down

- **Evidence, PRs.** #63: school's status said "Duo says Sent to Android" after he approved it. #67: "WebAssign: what next?" showed from Oct 25 to Oct 29, a Cengage card said "needs you" from 06:08 to 13:37, and jarvis's reCAPTCHA card stayed up 8 hours. #113: give-back from Watch, and approvals left open across a restart. #129: a re-asked card left the old copy asking (rule `OnlyNewestCopyAsks`, CH-007). Four fixes in 80 PRs, each adding another closer.
- **Evidence, the model.** `docs/statecharts/card/CardLife.tla` has `status ∈ {open, answered, closed}`. The code has nothing to map that to except `answer === null`. `dismissed` means "he tapped Not now" in one place and "Chitti withdrew it" in five others, so the bot, the UI and the notification can't say why a card went away.
- **Smells.** Two sources of truth: the log's card item and `cards.ts`'s in-memory `waiters`, `owners` and `releases`, plus `app.ts`'s `takeOvers` map. A restart mid-take-over loses which cards the take-over held. `endedCards()` rescans every item on every `item.added`. Answer routing is a four-way "try this, else that" chain (§1.2).
- **Latent.** Cards live inside `items`, and `items` keeps 300 per bot. An open approval that scrolls past 300 items disappears from `openCard()`, so his status drops it, and answering returns "That card is gone." (`commands.logic.ts:117`). I didn't find this in the git history. A busy signal bot makes it reachable.

### P2. Five producers decide what deserves his attention

- **Who produces what:** `summarize()`/`openCard()` (sidebar, title, header), `startPush()` (alert, alert-closed, activity), the Android JS (`newAlerts`, `activityFor` on socket state), `watchTurns()` (away push), and Kotlin (`shownAlerts`, the inbox).
- **Evidence.** #124: a card closed while he was away still buzzed, and the old one-by-one replay missed fresh cards. #69: an alert answered from the shade stayed up on Android 16. #126: 2,021 lines and five review rounds, and it found that push started after a restart had already resumed a bot. #101: an emulator became "the phone". The away-push model explicitly leaves out "card alerts and the live notification" (`docs/statecharts/README.md`).
- **Concrete gaps today:**
  - Card alerts carry no seq. FCM doesn't order messages, so an `alert-closed` that arrives before its `alert` leaves a dead alert in the shade. Messages got seq ordering in #126; alerts didn't.
  - The same card can buzz twice. The server sends an FCM `alert`, and the Android JS posts one from the socket while the app is alive. The first `notify` in `showAlert()` has no `setOnlyAlertOnce` (`ChittiNotifications.kt:131`). I inferred this from the code and did not reproduce it on a device.
  - Alerts ignore presence. A card alert buzzes the phone while he is answering that card on the laptop.
- **Harm.** Missed or extra buzzes make him check the app by hand, which is the babysitting he wants gone.

### P3. Leases don't gate actions; they react to them

- **Evidence, code.** `claimScreen()` takes `apps` only after Codex reports a `cua_repl` step (`runner.ts:282`, matched against `harness/steps.logic.ts:16`). By then the click has already happened. On a conflict the bot is aborted mid-work and its job is cut off.
- **More evidence.** Bots never hold `browser:<bot>`, so between his Take over and `abortAll()` an in-flight browser call can still land. `sign_in`'s CDP typing and the Duo poll don't check the lease.
- **Evidence, PRs.** #121 (take-over right after give-back unpaused the bot and drained his message while he held the browser), #116 (pause, Stop and restart lost messages), #113 (take-over from Watch).
- **Harm.** The bot fights him for the screen, and two bots on the Mac's apps cut each other off instead of queueing.

### P4. Pause, restart and handoff correctness hangs on in-memory maps

- **Evidence.** #62, #116, #120, #121, #122 and #114: six PRs in 80. The statechart README credits nine bugs to the models (#113, #114, #116) plus three found in review (#120 to #122).
- **The smell.** The runner's `paused` map and the logged `bot.paused` are two sources for one fact, and startup reconciles them by writing `bot.resumed` for every bot. `takeOvers` and the card waiters work the same way. Every restart path needs its own hand-written reconciliation in `app.ts`, and each one is a place to forget something.
- **Harm.** A deploy cuts bots off, and a handoff shows "Talking to school…" with nothing behind it.

### P5. No recovery when a page or Chrome gets stuck

- **Evidence.** Nothing listens for `Inspector.targetCrashed`, JS dialogs (`Page.javascriptDialogOpening`, beforeunload), an unresponsive renderer, or Chrome exiting mid-turn. I searched `logins/chittiChrome.ts`, `logins/cdp.ts` and `screen/*` for crash, dialog, unresponsive and hang handling and found none.
- **What happens instead.** When something goes wrong, the bot posts `need_you` and waits up to 25 minutes (the 8-hour reCAPTCHA and Cengage cards in #67). #75 and #97 crashed the live view and blanked the whole app.
- **Smells.** Four CDP users on one Chrome (stream, sign_in, leaving poll, cookies), each with its own connection and timeouts. The tab list is polled every second while someone watches (`browserStream.ts:228`), and the leaving poll runs every 3 s.
- **Harm.** Chores stop on things a script could fix, and he gets paged for them.

### P6. Clients get the server's whole internal state, and the rest is polled

- **Evidence.** A snapshot ships the whole `AppState`, including runner internals (`queue`, `reports`, `cutOff`, `signals.pending`, `sessions`, 1,000 `signalsSeen`, 500 `activity` rows). Perf fixes: #73 (compression, 2.37 s to 0.96 s reload), #105 (a long chat opens in a fifth of the time), #109 (redraws). Connections, Usage and Sign-ins poll every 30 to 60 s.
- **Harm.** The app feels slow on the phone, and every internal field becomes a wire contract that old logs and old apps must keep replaying.

### P7. Idempotency stops at the server

- Server-made answers already use stable ids (`watch:<item>`, `secret:<item>`, `call-answer:<item>`).
- His surfaces don't. The web uses a random id per click, and a notification answer uses `notif-<random UUID>` (`ChittiNotifications.kt:514`). If the response is lost and he retries, the second try gets "That card was already answered.", and the notification shows a failure for an answer that went through.
- Which answers a card accepts is written three times: `decide` (`commands.logic.ts:121`), `notify.logic.ts` `cardAlert()`, and each app's `Cards.tsx` (web 312 lines, Android 435; `DynamicCard` 348 and 549).

---

## 3. Target design

**Keep the event log.** It is the reason the models could find bugs, the reason replay works, and the reason both apps agree. Nothing found here argues for replacing it.

The change is to give each concept its own state in the reducer instead of deriving it by scanning chat items, and to make each side effect read that state.

### 3.1 Card ledger (extends the log, replaces scattered closers)

New reducer slice `state.cards: Record<itemId, CardState>`. It is not capped like `items`, and it is pruned 7 days after a card closes. The chat item keeps only the display.

```ts
type CardStatus = "open" | "answered" | "expired" | "superseded" | "withdrawn";
type CardState = {
  id: string; botId: string; turnId: string | null; postedSeq: number;
  owner: { kind: "tool-wait"; turnId: string }   // need_you, sign_in, cards.ask
       | { kind: "message" }                      // ask_question, request_approval, show_card
       | { kind: "phone-action"; requestId: string }
       | { kind: "none" };                        // display-only dynamic card
  status: CardStatus;
  closed?: { seq: number; by: "you" | "chitti"; via: "web" | "android" | "notification" | "call" | "auto";
             why: "answer" | "typed" | "timeout" | "stopped" | "turn-ended" | "restart" | "newer-copy" | "signed-in" | "took-over";
             answer?: CardAnswer; supersededBy?: string };
  expiresAt?: number;
};
```

- **One new event**, `card.closed {itemId, status, closed}`, replaces `card.answered` going forward. The reducer still reads old `card.answered`: `dismissed` becomes `withdrawn`, `handled` becomes `answered` with `why: took-over`, anything else becomes `answered`. Old logs replay unchanged.
- **One server function**, `closeCard(itemId, status, closed)`, commits through `log.commit("close:<itemId>")`, so a card gets exactly one close event however many closers race. All nine paths in §1.2 call it.
- **Superseded is decided when the newer card is posted.** The `item.added` for a re-asked card carries the older id, so `endedCards()` stops rescanning history.
- **Answers are routed by owner**, not by trying handlers. A `card.closed` subscriber looks at `owner`: resolve the waiting promise (`cards.ts` keeps its waiters, but only as a cache keyed by the event), run the phone action, or tell the bot. Calls answer through the same command. The four-way chain goes away.
- **Take-over becomes events** (`takeover.started {resource, epoch, cards[]}`, `takeover.ended`), not a `Map`, so a restart closes the cards it held by rule.

```mermaid
stateDiagram-v2
  [*] --> open: item.added (card)
  open --> answered: his answer / typed reply / took over and gave back / signed in elsewhere
  open --> expired: 25 min with a tool waiting
  open --> superseded: same ask posted again
  open --> withdrawn: Stop / turn ended (tile) / restart / tool call cut off
  answered --> [*]
  expired --> [*]
  superseded --> [*]
  withdrawn --> [*]
```

`CardLife.tla` already has this shape. The change makes its `status` match a real field, which lets a rule like "exactly one close event per card" be checked against the code.

### 3.2 Idempotent commands from every surface

- **Stable ids.** Each surface derives its command id from the thing being answered: `card:<itemId>:<hash(answer)>`. The web, the app, the notification action, a call and the Duo watcher all compute the same id for the same answer, so a retry gets the first receipt.
- **A closed card isn't an error.** `decide` returns a result instead of throwing: `{ok: true, applied: false, card: {status, closed}}`. Every surface can then say "Already answered on your phone at 9:41" or "This expired", not "That card was already answered."
- **The rule lives once.** "Which answers fit this card" moves into `packages/core/src/cardView.logic.ts`, which returns the card's title, body, buttons with their answers, and whether it needs a fingerprint. `decide`, `notify.logic.ts` and both `Cards.tsx` read it. This is stage 8, optional.

### 3.3 One attention model (replaces five producers)

Pure functions in core, computed from the card ledger, calls, handoffs and turns:

```ts
type Attention = {
  id: string; botId: string; seq: number;          // the seq that opened or last changed it
  kind: "card" | "call";
  urgency: "now"      // blocked, sign-in, ringing call: the bot is stuck on him
         | "soon"     // pay/submit/send approval
         | "whenever";// question, form
  title: string; body: string; actions: NotifyAction[]; fingerprint: boolean;
};
attentionOf(state): Attention[];          // sorted: urgency, then age
botPhase(state, botId): { phase: "needs-you" | "working" | "paused" | "talking" | "on-call" | "idle";
                          line: string; since: number; attentionId?: string };
```

- `botPhase` replaces `summarize()`, `openCard()` and the card part of `activity()`.
- `attentionOf` replaces `newAlerts()`, the card part of `watchFrom` and `watchTurns`, `alertFor()` and the "needs you" half of `activityFor()`.
- The surfaces it drives, all from the same list:

| Surface | Reads |
| --- | --- |
| Sidebar order and dot, header status | `botPhase` |
| Web tab title count, in-app banner when another bot needs him (new) | `attentionOf` |
| Android live notification | `attentionOf` + `botPhase` |
| Per-card phone alert and its removal | `attentionOf` (diffed, §3.4) |
| Away push "turn ended while its card still waits" | `attentionOf` |

- **His words stay the same:** "school needs you", "paused while you have the Mac". The copy moves into one place, and bots are still named, never models.

### 3.4 One notice outbox (replaces `startPush`'s if-chain and the Android JS producers)

- **A pure diff on the server** turns each event into a list of notices: `notices(prev, next, presence) → Notice[]`, where a notice is `{key, seq, op: "show" | "update" | "close", kind: "alert" | "message" | "live" | "call", data}`. `key` is the attention id, the message's bot, `live`, or the call id. `seq` is the event seq. Presence applies to alerts too: no buzz for a card he is looking at on another device.
- **Both transports send the same notice**: FCM for a phone that is asleep or killed, and the socket's `notify` while the app is alive. The Android JS stops building alerts and the live notification itself; it only forwards `notify` to Kotlin, as it already does for messages.
- **Kotlin follows one rule for every kind**: keep the newest seq per key, drop anything older, and never re-alert a key already showing. That is `ChittiInbox` generalised from messages to alerts and the live notification. An `alert-closed` that arrives before its `alert` then wins, because its seq is higher.
- **Model change.** The away-push model grows a card alert and the live notification (they are "not covered" today), with rules like `ClosedAlertNeverShows` and `OneBuzzPerAlert`.

### 3.5 Bot phase in the log, not in runner maps

- `bot.paused` carries `{blockers: string[], human: boolean, wake: boolean}`, and the runner reads `state.bots[id].paused` instead of keeping its own map. A restart then needs no reconciliation for pauses: a paused bot is still paused, and its leases come back from the log.
- The rest of the runner's maps (`busy`, timers, live sessions) are process-only by nature. That's fine, as long as nothing the user sees or the model checks depends on them.

### 3.6 One lease-aware driver per bot (extends `leases/`, replaces `claimScreen`)

- **Fence before acting.** Chitti owns a stdio MCP proxy in front of `cua_repl` for both surfaces. The same pattern already exists as `throughShim` for Claude. Before forwarding a call, the proxy asks the server (local socket) for the lease:
  - Computer surface: acquire `apps` for the bot. If someone else holds it, return "waiting for school to finish with the Mac's apps" as the tool result, without aborting the turn.
  - Browser surface: the bot holds `browser:<bot>` for the whole turn (taken at turn start, where the runner already opens Chrome). Every call carries the epoch. When he takes over, the epoch bumps, and the next bot call is refused with "He has the browser". The abort becomes a backstop instead of the mechanism.
  - `sign_in` typing, the Duo watcher and cookie sign-out go through the same Chrome hub (§3.7), which checks the same epoch.
  - **Open question for a spike:** can a proxy see and hold `cua_repl` calls, including its hooks, without breaking Codex's turn metadata? `throughShim` suggests yes for the browser surface. Computer use's hooks need checking.
- **One take-over path** for tab and desktop: `takeover.started` and `takeover.ended` (§3.1), with the 10 s grace from `browserStream.ts` unchanged.

### 3.7 Chrome hub with a recovery ladder (extends `screen/`, `logins/chittiChrome.ts`)

- **One hub per bot Chrome** owns the process (what `browsers.ts` does now), one browser-level CDP session with `Target.setDiscoverTargets` events, a lease fence, and a health watchdog.
- **The stream, `sign_in`, the Duo watcher and cookies all borrow from the hub.** The tab list and "Duo tab left" become target events instead of 1 s and 3 s polls.
- **Recovery ladder.** Each rung tells the bot in one line and logs `browser.recovered {botId, what}`:
  1. JS dialog open: accept beforeunload; report the text of alert and confirm dialogs to the bot.
  2. Renderer crashed: reload the tab at its URL.
  3. Renderer unresponsive (`Runtime.evaluate` times out after 10 s): open a new tab at the URL and close the hung one.
  4. Chrome or CDP gone: relaunch on the same profile (adopt exists), reload the extension (`socketFor` already does on a pid change).
  5. Only then a `blocked` card: "Chrome is stuck on <host>", with Take over.
- **The live tile** stops being a card (`watch`). It becomes its own item kind, `screen`, closed by the reducer on `turn.ended`, with no server event. It shows "recovering…" from the hub's health on the `live` channel.

### 3.8 Client projection (extends the protocol)

- **Wire contract.** The server sends `ClientState = project(AppState)` without runner internals. Catch-up still sends events, but the client reduces only the events it projects.
- **Pages push instead of polling.** Connections, Usage and Sign-ins get an `invalidate {topic}` message instead of being polled every 30 to 60 s.
- **Why.** Snapshots shrink, old fields stop being contracts, and §4's transport choice becomes an adapter.

### What extends and what replaces

| Area | Extends | Replaces |
| --- | --- | --- |
| Event log, receipts, reducer | ✓ (new slices `cards`, takeover events, `card.closed`) | none |
| Card closing | `cards.ts` waiters kept as a cache | the nine ad-hoc closers, `endedCards()` scanning, the `takeOvers` map, `dismissed` as a close reason |
| Answer routing | `answerForModel` | the four-way chain in `dispatch` |
| Attention | `notify.logic.ts` words and actions | `summarize`/`openCard` as status source, `newAlerts`, Android JS alert and live producers |
| Push | `fcm.ts`, `presence.ts`, `ChittiInbox` | `startPush`'s per-kind if-chain, `shownAlerts` |
| Leases | `leases.ts`, epochs, `browserStream` input check | `claimScreen()` by step label |
| Browser | `chittiChrome`, `browsers.ts`, screencast | separate CDP users, 1 s and 3 s polls, the `watch` card type |

---

## 4. What the design needs from the transport

The design needs six things from whatever connects the apps to the Mac:

1. **An ordered event stream with a resume point.** Events carry a monotonically increasing seq, and the client resumes from its last seq. The reconnect model rules (`NothingLost`, `ShowsLiveStateOnOpen`) assume read-then-subscribe happens as one step.
2. **A command channel with client-chosen ids and stored receipts**, so §3.2 works across retries and devices.
3. **A wake path for a killed phone** that carries ids only. FCM stays whatever the transport is.
4. **Identity that a program on the Mac can't forge.** Today that is the Tailscale header checked against the tailscaled process (#115).
5. **Low-latency binary channels kept on the Mac**: screencast frames, VNC, and WebRTC call setup.
6. **Phone routes** (`/api/phone/*`, notice fetch) reachable from a background worker without a UI login.

**If clients used Cloudflare Tunnel:**

- The design is unchanged. WebSockets go through the tunnel.
- Identity changes. `cloudflared` is a local process, so the "peer is tailscaled" check can't work. The server must verify the Cloudflare Access JWT (`Cf-Access-Jwt-Assertion`) on every request and socket.
- The phone's background routes need an Access service token. Today they ride the tailnet.
- Screencast and take-over input gain a round trip through Cloudflare, so measure frame latency before committing.
- Nothing in §3 needs to move.

**If clients got state through Convex:**

- The Mac stays the authority. The event log, leases, Chrome and the harnesses can't move.
- Convex becomes a mirror of the projection (§3.8: `ClientState`, `attentionOf`, `botPhase`, chat items) plus a command inbox table that the Mac drains through `log.commit`.
- §3.2's client-chosen ids map directly onto a unique index in that table.
- Costs:
  - Chat text, card contents and approvals would live in a cloud database. Today only ids leave the Mac (through FCM), and the brief says "No Convex … the data … live on the Mac".
  - Seq ordering must survive the mirror, because the notice rule (§3.4) and the reconnect model depend on it.
  - The live channels (frames, VNC, calls) still need a direct path, so there would be two transports.
- **Stage 7 is the precondition either way.** A small projection makes both options possible. Shipping the whole `AppState` makes Convex expensive and leaky.

---

## 5. Staged plan

Each stage ships alone, keeps old logs replaying, and changes the matching TLA+ model in the same PR.

**Order.** Stages 1 → 2 → 3 → 4 in sequence. Stages 5 and 6 can run in parallel with them. Stage 7 comes after 3; stage 8 is optional.

**Owners.** Sol means a GPT Sol worker doing pure implementation from a written spec. Opus means architecture or UI/UX judgment.

| # | Stage | What ships | Proof | Owner |
| --- | --- | --- | --- | --- |
| 1 | **Card ledger** | `state.cards`, `CardStatus`, `card.closed` (old `card.answered` still reduces), `closeCard()` with `close:<id>` commits; all nine closers call it; superseded decided at post time; `takeover.started/ended` events. No UI change. | `state.logic.test.ts` replays a fixture log written in the old shape and gets the same open set; CardLife maps 1:1 to `status`, adds `OneCloseEvent`, and each rule breaks under its scratch edit; `bun run check`; verify-chitti with `CHITTI_SEED=lab`: answer, re-ask, Stop, restart, take over from Watch | Opus writes the schema and model; Sol moves each closer |
| 2 | **Answer routing + idempotent commands** | `owner` on cards; one `card.closed` subscriber replaces the deliver→phone→calls→runner chain; `card:<item>:<hash>` ids from web, Android, notification actions and calls; "already closed" is a result, not an error, and the UI says why | Double-submit test per surface; a Kotlin unit test for the notification answer id; CardLife gains a lost-response retry; verify-chitti on the emulator: answer from the shade, retry offline, and see "Already answered" | Sol, with Opus reviewing the copy |
| 3 | **Attention model + bot phase** | `attentionOf()` and `botPhase()` in core; sidebar, header, title count and live notification read them; `summarize`, `openCard` and `newAlerts` are deleted; a web in-app banner when another bot needs him | A parity test table (old outputs = new outputs for every lab-seed state) before deleting; reconnect model rules still hold; verify-chitti screenshots at 390 and 1440 wide, light and dark | Opus for the model and the banner UX; Sol switches the readers |
| 4 | **Notice outbox** | `notices(prev, next, presence)` on the server; FCM and socket send the same notices; Android JS stops producing alerts and the live notification; Kotlin keeps the newest seq per key for every kind; alerts respect presence | Away-push model extended with a card alert and the live notification (`ClosedAlertNeverShows`, `OneBuzzPerAlert`, each with a break row); `push.test.ts`; `ChittiInboxTest.kt`; verify-chitti on the emulator: card while backgrounded, closed out of order, no double buzz | Opus for the model; Sol for the server and Kotlin |
| 5 | **Lease-fenced driver** | Spike first: a proxy in front of `cua_repl` (both surfaces). Then: `apps` taken before computer calls; the bot holds `browser:<bot>` per turn with an epoch; `sign_in` and the Duo watcher check the fence; runner pauses read from `state` | BotAtWork gains `NoActWhileYouHold` and `AppsOneBotAtATime`, with breaks; an e2e test against a dev Chrome: take over mid-browse and the next bot call is refused; verify-chitti take-over on web and Android | Opus for the architecture and spike verdict; Sol for the spike and implementation |
| 6 | **Chrome hub + recovery ladder** | One CDP hub per bot; target events replace the 1 s and 3 s polls; watchdog and ladder (dialog, crash, hang, relaunch, then card); the live tile becomes a `screen` item | e2e tests that force each rung (`Page.crash`, a beforeunload dialog, a hung `while(true)`, killing Chrome), each followed by the bot continuing; verify-chitti tile shows "recovering…" | Sol for the implementation; Opus for the ladder order and words |
| 7 | **Client projection + pushed invalidation** | `ClientState` without runner internals; `invalidate` replaces REST polling; transport adapter seam (§4) | Reconnect model rules hold; snapshot size and Android cold-open time before and after (benchmark-checklist); verify-chitti reconnect | Opus for the architecture; Sol for the implementation |
| 8 | **Shared card view (optional)** | `cardView.logic.ts` in core feeds `decide`, notifications and both apps' card components | Snapshot tests for every card type × surface; verify-chitti visual check against `docs/design/lab.html` | Opus (UI) |

---

## What I did not check

- **Nothing run.** I ran no tests, no TLC, no server, and didn't look at production data. All evidence comes from reading the code at `b71b8b7` and from the commit messages.
- **Double buzz unverified.** The double buzz for a card alert (P2) and the 300-item card loss (P1) come from reading the code; I did not reproduce either.
- **Shim untested.** Whether a stdio proxy can gate `cua_repl`'s computer surface is unverified, which is why stage 5 starts with a spike.
- **Areas I skimmed.** I didn't read `bots/runner.ts` end to end, or `phone/phone.ts`, `calls/` and `logins/loginTools.ts` beyond what the cards path touches.

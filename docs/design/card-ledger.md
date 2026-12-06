# Card ledger, attention and the notice outbox

Design for wave 1 item 2 of `docs/research/plan-revamp-dec.md` (branch `research-dec-grok-network`), covering stages 1 to 4 of `audit-state-cards-push-browser-dec.md` on the same branch. Written 6 Dec 2026 from `main` at `b71b8b7`. Nothing here is built yet. Sol workers build it in the stages at the end, after Kausthubh approves.

Paths start at `apps/server/src/` unless they start with `packages/`, `apps/` or `docs/`.

**Short version.**

- A card gets a status in the log: `open`, `answered`, `expired`, `superseded` or `withdrawn`. One event, `card.closed`, closes it and says why. One server function, `closeCard()`, writes that event, and every closer calls it.
- Each card records who waits on its answer (a tool call, the bot's message queue, the phone module, nobody). One router reads that field. Take-overs become log events, so a restart closes what a take-over held by rule.
- Every surface answers a card with the same command id, `card:<itemId>:<answer hash>`. A retry gets the first receipt back. An answer to a closed card returns how it closed, not an error.
- One function, `attentionOf(state)`, lists what needs him, each item with its seq. The sidebar, the web banner, phone alerts and the Android live notification all read it.
- The server alone decides notices. Each notice is `{key, seq, op}`, goes out over FCM and the socket, and the phone acts only on a seq newer than the last one it acted on for that key, so a close that arrives first still wins.
- `docs/statecharts/card/CardLife.tla` is rewritten for the ledger (10 rules), and a new `docs/statecharts/notice/NoticeOutbox.tla` models the outbox (5 rules). Every rule holds, and the bugs behind #63, #67, #113 and #129 replay as edits that break them.

---

## 1. What is wrong today, checked in the code

Each problem from the audit, with where I confirmed it at `b71b8b7`.

| Problem | Where it is |
| --- | --- |
| A card has no status. Open means `answer === null`. | `ChatItem` card in `packages/core/src/protocol.ts:577` has `answer: CardAnswer.nullable()` and `waits?`. `openCard()` in `packages/core/src/state.logic.ts:527` scans items for `answer === null`. |
| Nine closers write a fake answer. | `card.answered` is written by `decide` `card.answer` (`commands/commands.logic.ts:140`), `cards.ts:126` `close()` on timeout and abort, `cards.release(botId, true)` on Stop, `dismiss` and the give-back `handled` answer in `app.ts:169` and `app.ts:439`, the startup loop at `app.ts:117`, `closeEnded()` (`endedCards()`) after every `item.added` and `turn.ended` (`app.ts:111`, `app.ts:322`), `signedInElsewhere()` (`app.ts:535`), the Duo watcher through `dispatch("watch:…")` (`app.ts:158`), `phone.ts:233` `settle()`, and calls through `dispatch("call-answer:…")` (`app.ts:225`). `dismissed` means "he pressed Not now" on a dynamic card and "Chitti gave up" everywhere else. |
| Answer routing tries four handlers. | `app.ts:392`: `cards.deliver()`, else `phone.answered()`, else `calls.takesAnswer()`, else `runner.send()`. |
| Take-over and card waiters live only in memory. | `cards.ts` keeps `waiters`, `owners` and `releases` maps. `app.ts:162` keeps `takeOvers`. Startup patches the gap by dismissing every open card with `waits` or a type in `WAITING_CARDS` (`app.ts:97`, `app.ts:117`). |
| A notification answer uses a random command id. | `ChittiNotifications.kt:515` `answer()` and `:378` `reply()` send `notif-<random UUID>`. The web and Android apps get a fresh id per send from `client.ts:151`. A retry after a lost response hits `"That card was already answered."` (`commands.logic.ts:118`). |
| Five places decide what to alert, and card alerts carry no seq. | `push.ts` (`alert` on `item.added`, `alert-closed` on `card.answered`, `activity` debounced, `message` from `watchTurns()`), `apps/android/src/features/notifications/notifications.ts` (`newAlerts`, `alertFor`, `activityFor` on socket state), Kotlin `shownAlerts` (`ChittiNotifications.kt:124`), `summarize()`/`openCard()` for the sidebar and title, and `watchTurns()` for away pushes. Only `message` data has `seq` (`notify.logic.ts:390`). `alert` and `alert-closed` are keyed by item id with no order. |

One more found while reading: `dispatch()` runs side effects after `log.commit()` returns. If the process dies between the commit of `card.answered` and `runner.send()`, the bot never hears his answer. The router below puts a message answer into the bot's durable queue in the same commit, and the model's `AnswerReachesWaiter` rule breaks when it doesn't.

---

## 2. The card ledger

### 2.1 Schemas (Zod sketches for `packages/core/src/protocol.ts`)

```ts
export const CardStatus = z.enum(["open", "answered", "expired", "superseded", "withdrawn"]);

export const CardWaiter = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("tool"), tool: z.enum(["need_you", "sign_in", "approval"]), turnId: z.string().nullable() }),
  z.object({ kind: z.literal("message") }),
  z.object({ kind: z.literal("phone"), requestId: z.string() }),
  z.object({ kind: z.literal("none") }),
]);

export const CloseReason = z.enum([
  "answer",       // his answer from any surface
  "typed",        // he answered a question by typing in the chat
  "took-over",    // Give back after a take-over (blocked and sign-in cards)
  "elsewhere",    // the Duo tab or the sign-in finished without the card
  "timeout",      // a tool call's 25-minute wait ran out
  "stopped",      // he pressed Stop
  "cut-off",      // the tool call was aborted (turn interrupted)
  "turn-ended",   // the browsing tile's turn ended
  "take-over-closed", // he closed the screen without Give back
  "restart",      // Chitti restarted and nothing waits any more
  "newer-copy",   // the bot asked the same thing again
  "legacy",       // an old card.answered "dismissed": the event can't say who
]);

export const CardClose = z.object({
  status: CardStatus.exclude(["open"]),
  why: CloseReason,
  by: z.enum(["you", "chitti"]),
  via: z.enum(["web", "android", "notification", "call", "chitti"]),
  answer: CardAnswer.optional(),      // only when status is "answered"
  supersededBy: z.string().optional(), // only when status is "superseded"
  commandId: z.string().nullable(),   // the command that closed it; null for legacy events
});

export type CardState = {
  id: string;            // the card item's id
  botId: string;
  type: Card["type"];
  postedSeq: number;
  waiter: CardWaiter;
  heldBy: string | null; // the take-over resource holding it, from takeover.started
  status: CardStatus;
  closedSeq: number | null;
  close: CardClose | null;
};
```

`AppState` gains two slices:

```ts
cards: Record<string, CardState>;       // not capped by ITEMS_KEPT; a card is pruned 7 days after it closes
takeOvers: Record<string, { epoch: number; since: number; botIds: string[]; cards: string[] }>;
```

Pruning runs in the reducer on `card.closed`, using the event's `at`, so replay stays deterministic. Because the slice isn't capped by `ITEMS_KEPT` (300 items per bot), an open approval no longer disappears when a busy bot pushes it out of `items` (audit P1, "latent").

Display-only cards (a `show_card` without answer blocks) don't enter the ledger. Nothing waits on them and they never need him. The browsing tile (`watch`) enters with waiter `none` and closes with `turn-ended`, until audit stage 6 turns it into its own item kind.

### 2.2 Events

| Event | Payload | Written by |
| --- | --- | --- |
| `item.added` (card) | gains optional `waiter: CardWaiter` and `supersedes: string[]` on the card item | `cards.show()`, `cards.ask()`, `phone.ts`, `loginTools.ts`, `needsBrowserTile` |
| `card.closed` (new) | `{botId, itemId, close: CardClose}` | only `closeCard()` |
| `takeover.started` (new) | `{resource, epoch, botIds, cards}` | `decide` `screen.take`, next to its `lease.changed` |
| `takeover.ended` (new) | `{resource, how: "gave-back" \| "closed" \| "stopped" \| "restart", heldMs}` | `decide` `screen.give`, `turn.stop`, startup |
| `card.answered` | unchanged schema | never written again; the reducer still reads it |

The reducer does three things with them:

- `item.added` with a card creates `cards[id]` with status `open`. Each id in `supersedes` turns `superseded` at the same seq, with `supersededBy` set. That replaces the rescan in `endedCards()`: the server decides a re-ask once, when it posts the newer card. Approval matching uses the action, title, rows, preview and any attached draft or PR. Phone approvals also match the tool action and its arguments, so two requests with the same title can stay open.
- `takeover.started` sets `heldBy` on each listed card and moves its waiter to `{kind: "message"}`. The take-over has already ended the tool's wait (`cards.release`), so an answer or Give back reaches the bot as a message from then on. `takeover.ended` clears `heldBy` and deletes the slice entry. The closes it causes are their own `card.closed` events in the same commit.
- `card.closed` sets `status`, `closedSeq` and `close`. Until stage 4 it also writes the chat item's `answer` for display (`close.answer`, or `{type: "dismissed"}` for a close without one), so the web and Android card components need no change in stage 1.

### 2.3 Old logs: how old events map

The reducer reads old events this way. Every card that was open in an old log is open after replay, and every closed card is closed. Stage 1's fixture test checks exactly that.

| Old event | Ledger after replay |
| --- | --- |
| `item.added` card, `answer: null`, `waits: true` | `open`, waiter `{kind: "tool", tool: <need_you for blocked, sign_in for login*, approval otherwise>, turnId: null}` |
| `item.added` card, `answer: null`, no `waits`, needs him (question, approval, dynamic with fields, phone-access, login-permission) | `open`, waiter `{kind: "message"}` |
| `item.added` card `watch` | `open`, waiter `none` |
| `item.added` card, `answer` already set | `answered`, `why: "answer"`, `closedSeq` = this event's seq |
| `card.answered` `{type: "dismissed"}` | `withdrawn`, `why: "legacy"`, `by: "chitti"`, `via: "chitti"`, `answer` kept as `dismissed` |
| `card.answered` `{type: "handled", how: "took-over"}` | `answered`, `why: "took-over"`, `by: "you"` |
| `card.answered` `{type: "handled", how: "approved-elsewhere"}` | `answered`, `why: "elsewhere"`, `by: "you"`, `via: "chitti"` |
| `card.answered`, any other answer | `answered`, `why: "answer"`, `by: "you"`, `via: "web"` (old events don't record the surface) |
| `card.answered` for a card already closed | ignored (old logs can hold one; the first close wins) |
| `lease.changed` from an old take-over | no take-over entry. Startup already releases every lease (`app.ts:161`), so none outlives a restart. |

Old `dismissed` events are ambiguous on purpose. The event alone can't tell "he pressed Not now" from "Chitti gave up". The events table does store the command id, so a later migration could split them, but nothing reads the reason of an old closed card, so I left it as `legacy`. From stage 1 on, `answer: {type: "dismissed"}` only ever comes from him.

**Old app versions.** The clients don't parse events with Zod. An Android build from before stage 1 ignores `card.closed` (the reducer's `default` case), so a card closed while that app is connected stays up until its next `snapshot`. The snapshot comes from the server's reducer, which has already written the display `answer`, so a reconnect fixes it. Stage 1 ships with an Android release, and the app's update banner covers the gap.

### 2.4 One close function

`apps/server/src/cards/ledger.ts`:

```ts
export function closeCard(
  log: EventLog,
  itemId: string,
  close: Omit<CardClose, "commandId">,
  commandId = `${close.why}:${itemId}`,
): { closed: boolean; card: CardState | null };
```

- It runs `log.commit(commandId, decideClose)`. `decideClose(state)` reads `state.cards[itemId]`. If the card isn't `open` it returns no events, so a second closer that races the first writes nothing. Otherwise it returns `card.closed`, plus the router's events (2.5) in the same commit.
- Bun runs `commit` synchronously, so the status check and the write can't interleave. CardLife's `OneCloseEvent` breaks when the check is skipped.
- His `card.answer` command uses the same `decideClose` inside `decide`, under his command id (section 3).

The closers after stage 2:

| Today | After |
| --- | --- |
| `decide` `card.answer` | `decideClose` with `answered`/`answer` |
| `cards.ts` `close()` on the 25-minute timer | `closeCard(…, {status: "expired", why: "timeout"})` |
| `cards.ts` `close()` on abort | `closeCard(…, {status: "withdrawn", why: "cut-off"})` |
| `cards.release(botId, true)` on Stop, and the `takeOvers` sweep in `turn.stop` | `decide` `turn.stop` returns `takeover.ended {how: "stopped"}` and a `withdrawn`/`stopped` close for each open card of that bot with a `tool` waiter or a `heldBy` |
| `screen.give` (`handled` or `dismissed`) | `decide` `screen.give`: `took-over` answers for held blocked and sign-in cards, `withdrawn`/`take-over-closed` for the rest, as today but from `state.takeOvers` |
| startup loop over `WAITING_CARDS` and `waits` | `restartCards(log)`: `takeover.ended {how: "restart"}` for each logged take-over, then `withdrawn`/`restart` for each open card whose waiter is `tool` or that a take-over held |
| `endedCards()` after `item.added` | the newer copy's `supersedes` at post time (2.2); a question he answered by typing closes in `decide` `chat.send` (`answered`, `why: "typed"`), in the same commit as his message |
| `endedCards()` after `turn.ended` | `closeCard(…, {status: "withdrawn", why: "turn-ended"})` for the turn's `watch` tile, from a `turn.ended` subscriber |
| `signedInElsewhere()` | `closeCard(…, {status: "answered", why: "elsewhere", by: "you"})` |
| Duo watcher, `dispatch("watch:…")` | `closeCard(…, {status: "answered", why: "elsewhere"})` or `withdrawn`/`cut-off` when the tab went back |
| `phone.ts` `settle()` | `closeCard` for each sibling card, `answered`, `why: "answer"` |
| calls, `dispatch("call-answer:…")` | his answer by voice is a `card.answer` command with `via: "call"`, id `card:<itemId>:<hash>` like every other surface |

### 2.5 One router

The router is a pure function in `cards/ledger.ts`, called inside `decideClose`:

```ts
function routeClose(state: AppState, card: CardState, close: CardClose): EventBody[]
```

It switches on `card.waiter.kind`, once:

- `tool`: no events. After the commit, the server resolves the in-process promise in `cards.ts`, which is now a cache keyed by item id. If the promise is gone, the ledger is wrong, which CardLife's `WaiterIsReal` rule rules out: a restart or a take-over always changes the waiter first.
- `message`: when `close.status` is `answered`, a `queue.changed` that appends `answerForModel(card, answer)` to the bot's durable queue. After the commit the server calls `runner.pickUp(botId)`, which drains it now or at the end of the running turn. For a live call, the queue entry names the call. The runner tries it first and passes the answer to the manager if the call declines.
- `phone`: no events; after the commit the server calls `phone.answered(card, answer)`. The phone module keeps its own fallback for a request lost in a restart.
- `none`: nothing.

The queue keeps the answer until the harness accepts it. Delivery is at least once: a crash after the harness receives the input and before Chitti records acceptance can replay the same answer. The `[Card answer delivery …]` note carries a stable ID and tells the model to skip an action it already handled. The note guides the model. The queue alone cannot prevent duplicate action. When Claude accepts the answer and then fails, Astra gets the same answer and checks what already succeeded. A failed delivery ends the turn and releases its leases. Chitti can try twice more, 15 minutes apart, while later messages can run. If delivery still fails, Chitti posts an error in the bot's chat.

Withdrawn, expired and superseded closes reach a live tool call as its `UNANSWERED` return, and reach nobody else. This deletes the four-way chain in `app.ts:392`.

### 2.6 What the model checks

`docs/statecharts/card/CardLife.tla` now models the ledger: one card that can be a blocked or sign-in card, a tool approval, a question-style card, or a phone approval, his answers from the app or a notification, a lost response and its retry, typing instead, timeout, Stop, take-over from the card or the screen button, Give back, closing the take-over, restarts at any time, the bot's queue draining, and a re-ask.

| Rule | In his words |
| --- | --- |
| NoDeadCards | A blocked, sign-in or approval card on screen always has a waiting tool call or his take-over behind it. |
| SendsOnlyWhatYouSaw | A send goes out only if the draft is what he saw. |
| SendsOnlyOnApproval | Only his Approve sends, and only on a card he answered. |
| OnlyNewestCopyAsks | A card asked again is up once. |
| OneCloseEvent | The log holds exactly one `card.closed` for a closed card and none for an open one. |
| WaiterIsReal | An open card that says a tool call waits on it has one. |
| AnswerReachesWaiter | An answer survives restart until its waiter hears it or Chitti reports that delivery could not be confirmed. |
| HandlesAnswerOnce | A replay may reach the model again. A model that follows the delivery note acts on that ID once. |
| RetryReleasesTurn | A failed answer stays queued while the bot releases the turn and its leases. |
| ExhaustedRetriesAreReported | The retry cap ends delivery with an error in chat. |
| DistinctActionsStayOpen | Phone requests with the same title and different actions stay separately answerable. |
| TypedAnswerCloses | A question he answered by typing doesn't still ask. |
| NoFalseFailure | An answer that went through never shows as failed on the phone. |

The break table in `docs/statecharts/README.md` lists ways to break these rules. Four bug replays cover the original issues:

- **#63.** Startup doesn't withdraw a card whose tool call it lost, or Stop ends the wait without closing the card. Both break NoDeadCards, and the restart path also breaks AnswerReachesWaiter (he answers a card nobody waits on).
- **#67.** The 25-minute timeout ends the wait and leaves the card (NoDeadCards), or typing an answer leaves the question open (TypedAnswerCloses).
- **#113.** Give back closes only the card the take-over started from, so Take over from Watch leaves the blocked card (NoDeadCards). Startup closes only blocked cards, so an approval stays open (NoDeadCards).
- **#129.** A re-ask leaves the older copy open (OnlyNewestCopyAsks).

---

## 3. Idempotent answers

- **One id per answer.** Every surface sends `card.answer` with `commandId = cardAnswerId(itemId, answer)`, where `cardAnswerId` lives in `packages/core/src/cards.logic.ts` and returns `card:<itemId>:<hash>`. The hash is the first 16 hex characters of SHA-256 over the answer's canonical JSON (keys sorted). The web, the Android app, a notification action, a call and the Duo watcher all compute the same id for the same answer. Kotlin computes it with the same recipe, and a shared test vector (one fixed answer and its id) runs in both `cards.logic.test.ts` and `ChittiAnswerIdTest.kt`.
- **`client.send` takes the id.** `createClient().send(command, commandId?)` uses the caller's id when given, so a reconnect re-sends it unchanged, as it already does for pending commands.
- **Closed is a result.** `decide` `card.answer` on a card that isn't open returns no events instead of throwing. The receipt grows one optional field:

```ts
export type CardResult = {
  status: CardStatus;
  applied: boolean;              // true when this command id closed the card
  close: Pick<CardClose, "why" | "by" | "via"> | null;
  closedAt: number | null;
};
export type Receipt =
  | { commandId: string; ok: true; card?: CardResult }
  | { commandId: string; ok: false; error: string };
```

`dispatch` fills `card` from `state.cards[itemId]` after the commit, for both a new command and a retried one, so a retry reads the same answer as the first try. `applied` is `close.commandId === commandId`.

- **The words.** When `applied` is false the surfaces say what happened, from `cardResultLine(result)` in core: "Already answered on your phone at 9:41", "This expired", "School asked again; answer the newer card", "Closed when you pressed Stop". The notification shows the same line instead of "Your answer didn't send".
- **What stays an error.** An answer that doesn't fit the card (`"That answer does not belong to this card."`) and an unknown card still fail. Those are bugs or stale apps, not races.

CardLife's `NoFalseFailure` breaks with either old behavior: a retry with a new id, or an error for a closed card.

---

## 4. One attention model

Pure functions in `packages/core/src/attention.logic.ts`, computed from the ledger, calls and turns:

```ts
export const Urgency = z.enum(["now", "soon", "whenever"]);

export type Attention = {
  key: string;           // "card:<itemId>" | "call:<callId>" | "failed:<botId>"
  botId: string;
  seq: number;           // the seq of the event that opened or last changed it
  kind: "card" | "call" | "failed";
  urgency: Urgency;      // now: blocked, sign-in, ringing call. soon: pay/submit/send approval. whenever: the rest.
  title: string;
  body: string;
  actions: NotifyAction[];
  since: number;
};

export function attentionOf(state: AppState): Attention[];   // sorted by urgency, then age
export function botPhase(state: AppState, botId: string): {
  phase: "needs-you" | "working" | "paused" | "talking" | "on-call" | "idle";
  line: string;
  since: number;
  attention: string | null; // the key of the item that makes it "needs-you"
};
```

What counts:

- **Open cards** whose waiter isn't `none`. A blocked or sign-in card is how a bot blocked on him shows up today, so "blocked bots" are these cards with urgency `now`. There is no other logged state for a bot blocked on him.
- **Ringing calls** from a bot (`call.started`, until `call.answered` or `call.ended`).
- **Failed runs.** A `turn.ended` with status `failed` (the error item it posts), until that bot's next `turn.started` or his next message to it.

Who reads it:

| Surface | Reads |
| --- | --- |
| Web and Android chat lists, bot header, avatar dot, search, palette, call screens | `botPhase` |
| Web tab title count, and a new web banner when another bot needs him | `attentionOf` |
| Android live notification | the notice outbox, built from `attentionOf` and `botPhase` |
| Phone card alerts and their removal | the notice outbox, diffed from `attentionOf` |
| Away push "the turn ended while its card still waits" | `attentionOf` (is any card of that turn still in it) |

Deciders this deletes:

- `openCard()` and the card branch of `summarize()` in `state.logic.ts` (`summarize` keeps only its line text until `botPhase` replaces it, then goes).
- `endedCards()` and `askKey()` (stage 1; their job moves to post time).
- `alertFor()`'s `openCard` lookup, `newAlerts()` and `ALERT_WINDOW_MS`, and the card half of `activityFor()` in `notify.logic.ts`.
- The `cards` list in `TurnWatch` and its `card.answered` case in `watchTurns()`/`watchFrom()`.
- `onEvents`, `newAlerts` and the live-notification builder in `apps/android/src/features/notifications/notifications.ts`.
- The `item.added` alert and `card.answered` alert-closed branches in `push.ts` `startPush()`.

The words stay what he reads today ("school needs you", "paused while you have the Mac"). They move into `attention.logic.ts`, and bots are named, never models.

---

## 5. The numbered notice outbox

### 5.1 Schema

```ts
export const Notice = z.object({
  key: z.string(),            // an Attention key, "live", "message:<botId>" or "call:<callId>"
  seq: z.number().int(),      // the log seq of the event that produced it
  op: z.enum(["show", "update", "close"]),
  kind: z.enum(["alert", "live", "message", "call"]),
  loud: z.boolean(),          // buzz or not; update and close are never loud
  data: z.record(z.string()), // the words and actions, as alertData() and activityData() build them today
});
```

### 5.2 How the server decides

- `notices(prev, next, event, presence): Notice[]` in `packages/core/src/notices.logic.ts` is the only decider. It diffs `attentionOf(prev)` with `attentionOf(next)`: a new key is a `show`, a changed one an `update`, a missing one a `close`. It compares the live notification's content and emits a `live` notice when it changed. It takes the away-push message from `watchTurns()` as a `message` notice with the item's seq, as today.
- **Presence.** A `show` for a bot whose chat he has open on any device (`presence.watching(botId)`, the same 75-second entry messages use) is skipped. The live notification still says the bot needs him. Skipping an alert while he watches the chat also covers his phone, so the Kotlin `botOnScreen` check becomes a second guard instead of the only one.
- **Both transports carry the same notice.** `startPush` sends each notice to FCM, and `presence.notify` sends it on every open socket as `{type: "notice", notice}`. A notice is encoded into the FCM data map with the kinds old app builds know (`chitti_kind: "alert" | "alert-closed" | "activity" | "message" | "call"`) plus `key`, `seq` and `op`. An old Kotlin build ignores the extra fields and keeps working, so the server and the app can ship separately.
- **The live notification's debounce stays** (2.5 s), and its notice carries the seq of the last event it covers.
- **Reconnect sync.** `hello` answers with `{type: "notices", asOf: seq, latest: Notice[]}`, the current notice per open key. The phone closes every key it shows that isn't in `latest` and whose seq is at or below `asOf`, and applies the rest without sound. The server keeps no table of past notices; it rebuilds `latest` from `attentionOf` and the live view.

### 5.3 How the phone follows

- `ChittiInbox` grows from messages to every key: SharedPreferences keeps `newest:<key>`, and the phone acts on a notice only when its seq is newer. A close that arrives before its show wins, because the show's seq is lower. A second copy of the same notice (FCM and the socket) does nothing.
- `shownAlerts` stays only as the in-memory cache of the words for the picture fetch. It no longer decides anything.
- `showAlert`'s first `notify` gets `setOnlyAlertOnce` for updates. Only a `show` with `loud: true` buzzes.
- The Android JS forwards socket notices to Kotlin and builds none of its own.

`docs/architecture.html` keeps today's card chart until stage 1 ships, because it describes the running code. Each stage redraws the charts it changes.

### 5.4 What the model checks

`docs/statecharts/notice/NoticeOutbox.tla`: one card that needs him and the live notification. Every notice goes over FCM and the socket, either copy can arrive in any order, twice, or never, the socket can drop everything in flight, the app can reconnect and sync, he can open or leave the chat, and he can swipe the alert away.

| Rule | In his words |
| --- | --- |
| ClosedAlertNeverShows | Once a close reached the phone by any path, the card's alert is gone and stays gone. |
| LiveShowsNow | Once the "all caught up" state reached the phone, the live notification never says the bot needs him again. |
| OneBuzzPerAlert | One card buzzes the phone at most once, whatever copies arrive. |
| NoBuzzWhileWatching | No buzz for a card whose chat he had open when it was posted. |
| SwipedStaysGone | An alert he swiped away stays away. |

TLC: 5,678 states, every rule holds, no deadlock. That is too many states to draw, so the folder has no chart. Six break edits are in the README: applying notices in arrival order (the old `alert`/`alert-closed` by item id), a second producer that buzzes on its own copy (the Android JS beside FCM), ignoring presence, a live notification without seq order, a reconnect sync that only adds alerts, and a seq check that lets an equal seq through.

**The other two push models.** I did not change `away-push/` or `reconnect/`. The code they model doesn't change until stage 5 and 6. Then:

- Away-push: messages become `message` notices with the same seq and the same inbox, so its rules stand. Its note "card alerts and the live notification are not covered" points to `notice/`.
- Reconnect: `NoStaleAlert` and `FreshCardAlerts` model `newAlerts` in the Android JS, which stage 6 deletes. In that PR their job moves to NoticeOutbox's reconnect sync, and the two rules leave the reconnect model with a line in the README saying where they went. `ShowsLiveStateOnOpen` and `NothingLost` stay.

---

## 6. What this needs from the transport

None of this depends on Tailscale. It needs five things from whatever carries the apps' traffic, and Cloudflare Tunnel with Access gives all five.

1. **An ordered event stream with a resume point.** Unchanged: `hello {after}` then `catchup` or `snapshot`, then live events, read and subscribed in one step.
2. **Commands with client-chosen ids and stored receipts.** Section 3 relies on the id surviving a retry from a different connection, so the receipt store is server-side (the `receipts` table), not per socket.
3. **A wake path that carries ids and seqs only.** FCM, whatever carries the socket. Notice data holds words that are already on the lock screen today; secrets never go in a notice.
4. **Identity at one seam.** `whoIs` checks the Tailscale peer today. Under the tunnel it verifies the Access JWT on every request and socket upgrade. The phone's background calls (`/api/commands` from a notification action, the notice fetch) need an Access service token, since no UI login runs there.
5. **The `notices` sync on `hello`.** A transport that drops a socket silently is fine because the sync and FCM cover it. NoticeOutbox's `SocketDrops` step models exactly that.

---

## 7. Files

### Changed

| File | Change | Stage |
| --- | --- | --- |
| `packages/core/src/protocol.ts` | `CardStatus`, `CardWaiter`, `CloseReason`, `CardClose`, `CardState`, `card.closed`, `takeover.started`, `takeover.ended`, `waiter` and `supersedes` on the card item, `AppState.cards`, `AppState.takeOvers` | 1, 2 |
| `packages/core/src/state.logic.ts` | reducer for the new events and the legacy mapping; `emptyState()` slices; prune | 1, 2 |
| `packages/core/src/cards.logic.ts` (new) | `supersededBy()`, `askKey()` moved here, `cardAnswerId()`, `cardResultLine()` | 1, 3 |
| `apps/server/src/cards/ledger.ts` (new) | `closeCard()`, `decideClose()`, `routeClose()`, `restartCards()` | 1, 2 |
| `apps/server/src/cards/cards.ts` | `ask()` writes the waiter and `supersedes`; timeout and abort call `closeCard`; `owners` and `releases` maps go; `waiters` becomes the process cache | 1, 2 |
| `apps/server/src/commands/commands.logic.ts` | `card.answer` through `decideClose`, closed is a result; `chat.send` closes typed-answer questions; `screen.take`, `screen.give`, `turn.stop` emit take-over events and closes | 1, 2, 3 |
| `apps/server/src/app.ts` | startup calls `restartCards`; `dispatch` `card.answer` runs the router's after-commit step; receipts carry `card` | 1, 2, 3 |
| `apps/server/src/phone/phone.ts` | `settle()` calls `closeCard`; the phone-access card is posted with a `phone` waiter | 2 |
| `apps/server/src/logins/loginTools.ts` | sign-in cards are posted with a `tool` waiter | 2 |
| `apps/server/src/calls/calls.ts` | voice answers send `card.answer` with `cardAnswerId`; `takesAnswer` becomes the router's live-call branch | 2, 3 |
| `apps/server/src/bots/history.logic.ts` | reads `card.closed` next to `card.answered` | 1 |
| `apps/server/src/push/push.ts` | stage 1: `alert-closed` on `card.closed`; stage 5: sends `notices()` over FCM and the socket | 1, 5 |
| `apps/server/src/http/server.ts` | `notice` socket message, `notices` on `hello` | 5 |
| `packages/core/src/notify.logic.ts` | `watchTurns` reads `card.closed`; words move to `attention.logic.ts` | 1, 4 |
| `packages/core/src/attention.logic.ts` (new) | `attentionOf()`, `botPhase()` | 4 |
| `packages/core/src/notices.logic.ts` (new) | `notices()`, `latestNotices()` | 5 |
| `packages/core/src/client.ts` | `send(command, commandId?)`; `notices` and `notice` messages | 3, 5 |
| `apps/web/src/features/chat/Cards.tsx`, `DynamicCard.tsx`, `SignInCard.tsx` | answer with `cardAnswerId`; show `cardResultLine` | 3 |
| `apps/android/src/features/chat/Cards.tsx`, `DynamicCard.tsx`, `SignInCard.tsx`, `app/approve/[bot]/[item].tsx` | same | 3 |
| web and Android readers of `summarize()`/`openCard()` (`lib/bots.ts`, `ChatView.tsx`, `TakeOver.tsx`, `PageView.tsx`, `BotDetails.tsx`, `Palette.tsx`, `CallLayer.tsx`, `b/[id].tsx`, `details/[id].tsx`, `search.tsx`, `CallViews.tsx`) | read `botPhase` | 4 |
| `apps/web/src/App.tsx` and a new `features/attention/` | title count and the in-app banner | 4 |
| `ChittiNotifications.kt`, `ChittiInbox.kt` | `cardAnswerId` for answers; newest seq per key for every kind | 3, 6 |
| `apps/android/src/features/notifications/notifications.ts` | forwards notices, builds none | 6 |

### Deleted

- `card.answered` as something the server writes (kept in the schema and the reducer for old logs).
- `endedCards()`, `closeEnded`, the `closeEnded` calls in the `log.subscribe` block, `WAITING_CARDS`, `TAKE_OVER_CARDS` (moves into `decide`), the startup dismiss loop, `takeOvers`, `closeHeldCards`, `dismiss` (all `app.ts`).
- The four-way chain in `dispatch` `card.answer`.
- `owners`, `releases` and the in-closure `close()` in `cards.ts`.
- `"That card was already answered."` as an error.
- `openCard()`, the card branch of `summarize()`, `newAlerts()`, `ALERT_WINDOW_MS`, `TurnWatch.cards`.
- The per-kind `if` chain for alerts in `startPush()`, the Android JS alert and live producers, and `shownAlerts` as a decider.
- `notif-<random UUID>` command ids in Kotlin.

---

## 8. Stages

Each stage is one PR, keeps old logs replaying, leaves `bun run check` green, and updates the matching model and `docs/architecture.html` in the same PR. Stages run in order. Stage 6 needs an Android release; the others are server and web, plus Android JS where listed.

| # | Stage | What ships | Test and proof |
| --- | --- | --- | --- |
| 1 | Ledger and one close | `state.cards`, `card.closed`, legacy mapping, `closeCard()`, every closer in 2.4 moved to it (the take-over closers still find their cards in the `takeOvers` map until stage 2), `supersedes` at post time, `endedCards()` deleted. Android release for the reducer. | A fixture log in the old shape (every closer's old event, a re-ask, a 301st item past an open approval) replays to the same open set, and the approval stays open. One test per closer asserts exactly one `card.closed` with its status and reason, and a second racing closer writes nothing. CardLife break rows #63, #67, #129 replay as server tests named after their rules. verify-chitti with `CHITTI_SEED=lab`: answer, re-ask, Stop, restart. |
| 2 | Waiter in the log, one router, take-over events | `waiter` on cards, `routeClose()`, `takeover.started/ended`, `restartCards()`; the four-way chain, `takeOvers`, `owners` and `releases` deleted | Tests for each CardLife path: restart with a queued answer (AnswerReachesWaiter), take over from Watch then Give back (#113), approval across a restart (#113), Stop during a take-over (OneCloseEvent), an answer during a live call. verify-chitti take-over from Watch on the web. |
| 3 | Idempotent answers | `cardAnswerId` on web, Android, notification actions, calls and the Duo watcher; `client.send(command, id)`; `Receipt.card`; `cardResultLine` copy | A double-submit test per surface (same id twice, then a different answer): the second gets the first receipt, the third gets `applied: false`. The shared id test vector in TypeScript and Kotlin. On the emulator: answer from the shade with the network cut after the request, retry, and see "Already answered", not a failure. |
| 4 | Attention model | `attentionOf()`, `botPhase()`; every reader switched; `openCard`, the card branch of `summarize` and `newAlerts`'s callers removed; the web banner | A parity table: for every state in the lab seed and the stage 1 fixture, the old status and line equal the new phase and line, written before the old functions are deleted. Reconnect model rules still hold. verify-chitti screenshots at 390 and 1440 wide, light and dark, with a second bot needing him. |
| 5 | Notice outbox on the server | `notices()`, FCM and socket send the same notice with `key`/`seq`/`op` added to today's data map, presence for alerts, `notices` on `hello` | `notices.logic.test.ts` replays each NoticeOutbox break as a test (close before show, two copies, watching, sync after a dropped close). `push.test.ts` covers presence. An old APK keeps getting alerts (data map has its old kinds). |
| 6 | The phone follows notices | Kotlin keeps the newest seq per key for every kind; the Android JS stops building alerts and the live notification; reconnect model's alert rules move to NoticeOutbox. Android release. | `ChittiInboxTest.kt` for out-of-order, duplicate and swiped notices. On the emulator: card while backgrounded, close delivered before the alert (two `adb` sends in reverse order), no double buzz with the app open. |

---

## 9. Not decided here

- The audit's optional stage 8 (one `cardView` for the words and buttons of every card on every surface) stays optional. Stage 3 keeps the valid-answer check in `decide`.
- Whether a skipped alert (he was watching when the card came) should alert later if he walks away with the card still open. This design says no; the live notification still says the bot needs him. That is a product call for Kausthubh.
- Whether a failed run should buzz. This design lists it in `attentionOf` with urgency `whenever` and no loud notice.

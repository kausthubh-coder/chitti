# State charts

TLA+ models of Chitti's flows, checked with TLC through the `statechart` skill. Their charts are in `docs/architecture.html` (sections 7.2, 7.4, 8.4, 13.1, 14.1 and 16.1). Synced on 21 Dec 2026 through Always allow on a form approval card, grouped LinkedIn reviews for Jobs, worker reports, one Mac driver, screen steps, memory access, private login choices, bot inboxes and chat recovery. Android card alerts and live status use the outbox modeled in `notice/`. The break tables below show how to make each rule fail in a scratch copy. The `verify-models` skill says when a change needs a model update. `check-all.sh` runs every checking config.

| Folder | Flow | Models this code | Rules |
| --- | --- | --- | --- |
| `bot/WorkerClaims.tla` | Two workers, three resources (account, form, desktop), the bot's own turn with the Mac's controls, and up to two corrections per assignment | `bots/runner.ts` keeps claims until exit, gives the bot the Mac only when no worker claims `desktop`, and refuses a `desktop` assignment while the bot holds it. `commands/commands.logic.ts` and `app.ts` check the work ID and revision before Stop withdraws that assignment's open message cards. `cards/cards.ts` rechecks them after an asynchronous review. TLC checked 57,903 states. `StopShown` records the user’s stop. `Stop` models a manager cancelling a worker in memory. The model tracks one question per job and omits answer delivery and external actions. | OneOwner, FinishedReleases, OnlyCurrentRevisionReports, StopTheShownAssignment, StoppedWorkerCannotAsk, ReviewMatchesAssignment, OneMacDriver |
| `bot/WorkerReports.tla` | One worker report and a later correction | `bots/runner.ts` commits the result with the held report, then moves it to the queue. The manager can start on the report or receive it during a turn. `app.ts` skips the generic resume for an unconfirmed report from that origin. TLC checked 27 states. The model follows one correction through acknowledgement and exhausted retries. It omits a crash before acknowledgement, routine reports, batch order and provider side effects. | PendingReportSurvives, StoppedReportsStayStopped, OneResume, CorrectionSurvivesLimit |
| `memory/WorkLog.tla` | One saved report and one extraction in progress | `memory/notes.ts` rechecks the chat and the owner's work log before saving. `packages/core/src/state.logic.ts` removes a source link after edits. `memory/memory.logic.ts` limits report reads to the owner and Everyone. TLC checked 224 states. The model assumes an eligible quote and omits search ranking and expiry. | OriginalSourceOnly, PrivateReportsStayPrivate, LateNotesCannotOverwrite, UnrelatedWritesDoNotBlock |
| `memory/MemoryRefresh.tla` | A running manager, one source and two accepted chat updates | `bots/runner.ts` waits for the previous update before sampling grants. `bots/session.logic.ts` compares source IDs and creation sequences. TLC checked 144 states. The model covers replacement, grant and revocation. It checks the context sent to the harness and leaves out provider failures and model behavior. | RefreshOnAccessChange, SeenNeverRewinds |
| `bot/` | a bot at work, take-overs, Stop, restarts, both providers running out after pooling available Claude profiles | `bots/runner.ts` (send, drain, startManager, abortAll, waitForMac, resume, stop, pickUp; `selectCrew()` in `crew.logic.ts`, `waitForManager()`, `markLimited()` and the retry that keeps chat corrections with the original message when a manager fails before starting work); `screen.take`, `screen.give`, `turn.stop` and startup in `app.ts`. Stop also works while messages only wait (the composer shows it for a queue). | StaysStillWhileYouDrive, ManagerHearsAboutCutOffWork, StopMeansStop, FinishedWorkReports, MessagesArrive, WaitsOnlyForTheReset, OnlyStopDrops |
| `voice/VoiceTask.tla` | One substantive spoken turn and a reply | `calls/calls.ts` shares one receipt across a transcript and a coordinating tool call in either order. `app.ts` relays a chat reply only to the live call. The call holds a reply while a caller caption is in progress and releases it when the caption ends. Hangup discards held speech. TLC checked 18 states. This assumes a single matched request and an accepted assignment. It excludes overlapping utterances, transcription errors, model decisions and audio already sent. | SingleDelivery, DirectRequestSentOnce, ResultStaysInChat, NoSpeechAfterHangup, WaitForPause, RelayOnPause |
| `voice/VoiceDecision.tla` | One spoken decision with up to two open sends | In calls.ts a new card, typed or spoken interruption, failed cue or hangup cancels a pending decision. Closing a competing card does not revive the old choice. The voice service must accept the cue first. TLC checked 8 states. This excludes actual playback timing, transcription errors and the account action after approval. | NoStaleYes |
| `voice/WorkerNotice.tla` | A worker starts after a voice request | `bots/runner.ts` binds the notice to the manager handling a queued request or an accepted steer. A retry replays only the original input. `app.ts` consumes the notice on worker start and `calls/calls.ts` checks the live call ID. TLC checked 21 states. This covers one request, one possible retry and call replacement. It ends at dispatch to the call, before the pause logic in VoiceTask. | OnlyAssignedRun, OnlyOriginalCall, AnnounceOnce, UnusedNoticeSurvivesRetry |
| `screen/ViewerStream.tla` | A phone and web viewer, two tabs, a queued input and the newest waiting picture (120 states) | `screen/browserStream.ts` checks the sender, lease and page connection. `http/server.ts` replaces a waiting picture until the socket drains or the viewer acknowledges receipt. |
| `screen/ReviewedSteps.tla` | One approved picker or set of staged skills | `screen/screenApproval.ts` preflights all skill tabs before claiming the set. Each click checks the current tab again. For a picker, Chrome must return the expected field before file selection. A stop leaves the claim intact. TLC checks 40 states with two representative skills. Chrome tests cover the actual labels, file identity, scope and field checks. | ReviewedOnce, EachStepMatches, AllSkillsReviewed |
| `screen/ReviewLifetime.tla` | One reviewed Chrome card during a retry, idle cleanup or service restart | `screen/screenApproval.ts` checks the card and dispatch record. `screen/browsers.ts` keeps the browser through an open review or unused approval. `cards/cards.ts` reuses that decision. After a refusal, `events/eventLog.ts` checks for a newer public chat message before another request. TLC checked 42 states. This assumes one identical proposal and omits user navigation and Chrome process adoption. | WaitingKeepsTab, ApprovedKeepsTab, CleanupReleasesTab, ExactRetryKeepsDecision, RefusalSurvivesRestart |
| `screen/ScreenRun.tla` | Two screen steps, a late reply and a status lookup | `screen/screenRuns.ts` journals each attempt before `harness/screenMcp.ts` forwards input. `screen/screenJournal.ts` reports unfinished runs as interrupted after restart. TLC checked 54 states. Observations stand for identity and requested changes. The model omits pixels, retention, and the effect of input already sent. | TargetStillMatches, OnlyCurrentStepFinishes, AnUnverifiedStepStops, InterruptedDispatchStaysUncertain, JournalBeforeInput, StatusStaysWithBot |
| `screen/ReturnControl.tla` | A handback with two waiting cards, interrupted work, corrections and a restart | The screen lease binds the return to one bot and one takeover. Only the selected step can close as handled. The runner delivers the outcome and corrections before the next action, retaining the original task permissions. Stop discards interrupted work. A previous review no longer authorizes a click. | BoundReturn, OnlySelectedStep, SameTask, OneReturn, CorrectionsInOrder, LatestCorrection, StopForgetsWork, NoConsent, FreshConsent, OneClick |
| `screen/BrowserQueue.tla` | Three calls sharing one screen resource | `leases.ts` queues calls separately for each bot’s Chrome and for Mac apps. Chrome keeps its place through the final health check. Cancellation removes a caller. Take over revokes all current permits, including queued ones. TLC checked 288 states. Timeouts are cancellations. This omits browser effects already dispatched and scheduling delays. | OneWriter, InOrder, NoStaleInput |
| `screen/BrowserHandoff.tla` | Two matching requests and one correction | `cards.ts` joins waiters and suppresses repeats after timeout. `runner.ts` carries an accepted correction through Take over and Give back. TLC checked 17 states. This omits restarts, late harness replies, distinct targets, private replies and model choices. | OneCard, NoRepeatedPrompt, ResumeHearsCorrection, StopDiscardsCarry |
| `screen/` | One bot asking to act, a second lease holder, Take over and Chrome recovery | `leases/leases.ts` grants and revokes permits. `commands/commands.logic.ts` gives the lease to Kausthubh. `harness/screenMcp.ts` checks the permit before forwarding a call. `screen/browserRecovery.ts` first waits, up to 20 seconds from when the page started loading, for a tab that Chrome reports as still loading (a form post, redirect or heavy page holds every page command until it finishes), then tries each recovery step once and skips navigation after a write or when the original request method is unknown. A tab on Chrome's error page answers, so it never starts recovery; a recovery step that lands on the error page fails. The model's `DetectFailure` stands for a tab that gives no answer. While a blocked card waits, `screen/screenTools.ts` checks the original tab with `responds()` and closes its card when that tab answers or disappears. A call scoped to a different tab can proceed while the check runs. `OtherTab` represents that independent action. The model abstracts the delay between retries. Each recheck is a call about either the frozen tab or another one, chosen freely. `screenTools.ts` also withdraws its waiting card and clears the blocked tab on `turn.ended`. `screen/screenApproval.ts` holds the bot’s lease and checks the active origin before dispatching an approved control. TLC checked 282 states. The model leaves out Chrome network events, input already delivered to the browser and cards held by an active Take over. | OtherTabCanProceed, BotInputRequiresLease, RecoveryRequiresLease, NoNavigationAfterWrite, TakeOverRevokesPermit, ApprovedInputRequiresLeaseAndOrigin, BlockedClosesWhenTurnEnds, BlockedEndsWhenChromeAnswers (liveness: if the bot keeps getting the lease, a blocked tab leaves `blocked` once Chrome answers; steps are weakly fair and the recheck strongly fair) |
| `card/` | `CardLife` follows one card from posted to closed. `CardGroup` follows a group from review to Allow all or Deny all. | `cards/ledger.ts` for posting, routing, closing and restart, `commands/commands.logic.ts` for answering, typing, Stop and take-over, `cards/cards.ts` for tool waiters, and `connections/gatewayTools.ts` for the draft re-read between Approve and dispatch. Stable notification retry IDs for stage 3 are enabled only in `CardLife.cfg`. `runManager()` keeps an accepted answer out of the queue when a manager fails. A backup can take an answer the first manager never accepted. A manager that fails after acceptance ends the turn and posts an error. `CardLife.cfg` and `CardLife-stages-1-2.cfg` each check 39,831 states. Call history eviction leaves a queued answer with the manager. `CardGroup` models `approvalGroup.logic.ts` and the `card.answerGroup` command's eligibility check, one commit and per-card routing. `approvalGroupView.logic.ts` keeps the set of shown IDs stable while decisions come in. | NoDeadCards, SendsOnlyWhatYouSaw, SendsOnlyOnApproval, OnlyNewestCopyAsks, OneCloseEvent, WaiterIsReal, AnswerReachesWaiter, HandlesAnswerOnce, RetryReleasesTurn, ExhaustedRetriesAreReported, DistinctActionsStayOpen, AmbiguousReplyKeepsChoices, TypedAnswerCloses, NoFalseFailure, InFlightAnswerIsDurable, TakeOverPausesWaiter, LegacyClientClearsCard, ClosedAlertIsRetried, PermissionRevokedCloses. `CardGroup`: AllowAllOnlyWhatHeSaw, OneGroupPerAnswer, ChangedItemDropsOut, OnlySimilarGrouped, NoGroupAnswerFromNotificationOrVoice, OneCloseEvent, EachWaiterHearsOnce, SendsOnlyOnApproval |
| `card/ApprovalExecution.tla` | One approval, dispatch and receipt | `cards/execution.ts` checks the digest and expiry before dispatch. `events/eventLog.ts` records the claim and result. `connections/gatewayTools.ts` joins concurrent retries and reads the saved result for the same request ID. `screen/screenApproval.ts` requires the bot’s lease and rejects another use. Chrome can restore the reviewed tab to the front. Dispatch requires that same tab and a current review. The model treats the page comparison as a single check and leaves Chrome visibility detection to the browser tests. Reading a saved Chrome or Mac result never dispatches. One claim authorizes a file selection, a click or the reviewed set of skill Saves modeled in `ReviewedSteps`. Dispatch accepts verified chat or workspace attachments through direct file inputs and verified pickers, including a picker inside a self-closing menu that Chitti opens in the same page step as the check. `screen/browserAttachments.ts` checks the bot and bytes, and `screen/fileControl.ts` verifies the selection. The same match check includes the section and field that `screen/uploadFields.ts` resolves for inspection and approval. The model abstracts both sources into the same match result. Chrome tests cover byte identity, field ownership, upload progress and transitions between dialogs. For a login picker, `commands/commands.logic.ts` accepts Use once with a choice from the open card. `logins/loginTools.ts` checks the account again and blocks a second prompt after a refusal until a new message. The model combines account and form checks and leaves out vault contents, timeouts and later verification steps. TLC checks 204 states. | LoginRequiresPrivateChoice, NoRepeatAfterDecline, ScreenUsesVerifiedAttachment, RevokedRetryWithholdsReceipt, OnlyApprovedPayloadRuns, NoExpiredActionRuns, AtMostOneDispatch, RetryReturnsSavedReceipt, ScreenDispatchUsesBotLease, ScreenUsesReviewedTab, ScreenRetryIsRefused, ScreenObservationNeedsReceipt, ScreenReadNeverDispatches |
| `card/RunApproval.tla` | How a run's origin changes a tool decision | `rules.logic.ts` keeps Ask and Never and requires approval for unattended pay, submit, send, phone and Mac app actions. `tools/gateway.ts` captures the origin, `cards/ledger.ts` puts it on a card, and `events/eventLog.ts` keeps it in the audit. `DecideScreen` is `request_approval` in `cards/cards.ts` for a browser control: `formsUnasked` in `packages/core/src/screenAccess.logic.ts` lets a bot's Forms setting approve only a submit in a run he started, and `postDecided` in `cards/ledger.ts` commits the card and its close together. `AnswerAlways` is `card.answer` with `always` in `commands/commands.logic.ts`: `formsAlwaysOffered` accepts it only on a waiting browser submit in a run he started while the setting is on Ask, and the approval and the setting change commit together. TLC checks 510 states for one tool request, starting with the setting on Ask or on Allow. The model leaves out queues, payloads, provider retries and the control labels (Pay, Send, Post, Delete) that keep asking; `screenAccess.logic.test.ts` covers those. `CardLife` starts from an open card, so it does not follow a card the setting closes as it posts. | UnattendedRestrictedActionsNeedApproval, AskStaysAsk, NeverStaysNever, CardKeepsOrigin, AuditKeepsOrigin, SettingAllowsOnlyAttendedForms, SettingKeepsTheCard, AlwaysOnlyOnAttendedForms |
| `signals/` | an email or phone notification waking a bot | `signals/signals.ts` (receive, plan, deliver hands the runner a signal turn; `text()` takes what waits, `putBack()` returns it after a failed try, `done()` ends it; re-plans on `turn.ended`, `bot.resumed` and `signals.returned`; the startup plan), `runManager` in `bots/runner.ts` (it opens the browser, asks for text, and only then starts the turn; a failed try puts back and the retry asks again after its own waits), `signals/gmail.ts`, and `signal.matched`, `signals.ran`, `signals.returned`, `signals.discarded`, `routine.updated`, `bot.updated`, `rule.set` and `turn.ended` in `state.logic.ts`, and the restart in `openRoutineHistory()` (`routines/history.ts`) and `createChitti()`: a signal turn's open run ends skipped and its waiting causes are discarded, and the turn resumes only when he wrote into it; a retry with nothing left to tell queues a chat turn when he wrote into the failed call. One bot with Cap = 1 turn per hour, room for 1 pending signal and a seen cache of 1 id; old mail, a new mail, a notification two routines want, and an unmatched one; phone retries and Gmail overlap repeat signals at any time; one failed model call, one take-over (while idle, while a retry waits, or cutting off a model call the harness hasn't taken yet), one message from him (starting a turn, steered into a model call, or waiting behind a retry), restarts at any time; he can take away access, set a read rule to Ask or Never, or edit a watch. `Signals.cfg` checks the safety rules over 399,093 states; `Signals-live.cfg` checks the liveness rule on a narrower run (no edit, no read-rule change, no message from him: 10,740 states), because its graph over every state doesn't fit on this Mac's disk; `Signals-chart.cfg` draws a smaller run and checks no rules | NoDoubleWake, MatchedSignalReachesBot, NoWakeStorm, QuietMeansNoMessage, UnmatchedNeverStored, OldMailNeverFires, EveryRoutineHears, EditDropsOldMatches, RevokedNeverDelivers, NeverReadsWhenRuleSaysNever, PausedNeverConsumes, QuietLeavesNoLabel, OneModelCallPerBot, InterruptedReturns, HeGetsAnAnswer, MatchedSignalIsHeard (liveness; the runner's asking is strongly fair, the rest weakly) |
| `routines/TimedRuns.tla` | Timed checks and Run now | `scheduler/requests.logic.ts` and `app.ts` commit the request and queue entry together. `scheduler/scheduler.ts` rebuilds the next slot from timed requests, starts, schedule changes and resumes. A webhook leaves the slot due. TLC checked 150 states for one routine, three slots and two changes. A restart ends active work and preserves the queue. The model treats dequeue and start as one step. It omits failures between those writes, calendar arithmetic, subscription retries and signal delivery. | SingleRequest, NoStaleRequest, DueAfterReplay |
| `signals/WebhookRuns.tla` | GitHub setup and one signed delivery through the routine queue | `cards/ledger.ts` commits approval and setup together. `routines/webhookRoutines.ts` recovers by exact callback URL, waits through an empty list, and reconciles a conflicting 422. `signals/webhooks.ts` and `signals.logic.ts` accept a signed delivery as soon as the remote hook exists. The model also covers a repeated delivery, a bad signature, failure, Stop, take-over and restart. TLC checked 2,580 states. See the [webhook model and counterexamples](signals/webhook-proof.md). | UnsignedNeverQueued, DeliveryRunsOnce, OneFailureNotice, StopStaysQuiet, ApprovedSetupIsDurable, StaleListDoesNotRepost, AtMostOneHook, ExistingHookHasRoutine, AcceptedDeliveryIsQueuedOrRun |
| `handoff/Handoff.tla` | One bot asks another | `handoff/handoffTools.ts` commits each question or answer with its queue entry. `bots/runner.ts` drains the queue. `followUpHandoffs` skips unread questions and nudges once before closing. `app.ts` checks idle bots after startup. TLC checked 4,340 states. `Handoff-chart.cfg` groups states for drawing only. | NoStuckQuestion, BotCanStillAsk, AnswerReachesAsker, ReminderGetsATurn, ReminderAfterQuestion |
| `handoff/Inbox.tla` | Two editors and one message between bots | `packages/core/src/handoffs.logic.ts`, `commands/commands.logic.ts` and `packages/core/src/state.logic.ts` bind grants and queued work to the original bots. `handoff/handoffTools.ts` rechecks access after `plugins/plugins.ts` asks for approval. TLC checked 1,008 states. The model allows one replacement per bot and omits thread handoffs, quoted text and reminder timing. | OnlyReviewedGrant, SendChecksCurrentInbox, DeletedPairsLeaveNoMail, NotesNeedNoAnswer, RequestedReplyStillAllowed |
| `reconnect/OutboundChat.tla` | Two pending chat sends after a page reload | `apps/web/src/features/chat/deliveryStorage.ts` and `delivery.ts` check the user, device, ledger and bot identity. Retry checks `http/server.ts` for a missing receipt before `packages/core/src/client.ts` sends the original ID. TLC checked 125 states. It covers a new draft during a receipt check. It omits same-page socket retries, private messages and persistence of unsent edits. | RetryNeedsFreshMiss, SameCommandId, MatchingReceiptOnly, KeepNewDraft |
| `reconnect/` | an app away, back, caught up, live, and one chat loaded when he opens it | the `hello` and `chat` cases in `http/server.ts` (catchup, snapshot with summaries, then live events), `summaryState()` and `compactCatchup()` in `packages/core/src/sync.logic.ts`, and the `catchup`, `snapshot`, `chat` and `event` cases and `askChat` in `packages/core/src/client.ts`. A chat request rides the socket behind every event already sent, so the reply is the bot's state at that point. The model's events are numbered, so a catch-up that drops older step lists looks the same as one that sends them. The notice sync owns the former reconnect alert rules. `Reconnect-chart.cfg` draws the chart with up to 2 events and a `VIEW` and checks no rules. The full check covers 66,246 states | ShowsLiveStateOnOpen, NothingLost, NoEventTwice, OpenChatLoads |
| `away-push/` | a bot finishing while he's away, and his phone | `watchTurns()` and `watchFrom()` in `packages/core/src/notify.logic.ts`, `startPush()` in `push/push.ts` and `itemSeq()` in `events/eventLog.ts`, `push/presence.ts` and the `/ws` `presence` message and `notice` route in `http/server.ts`, the client's 30-second renewal in `packages/core/src/client.ts`, startup in `app.ts`, the runner's Stop and its re-announced turn after Stop, and the Android module's `ChittiInbox.kt`, `ChittiMessageWorker.kt` and `postNewest()` / `markRead()` in `ChittiNotifications.kt`. One bot, up to two items and two turns, one restart. Turn completion and the grace deadline are one model step. `NoticeGrace` checks the separate steps; every send reaches the phone twice (FCM and WebSocket); presence expires 75 seconds after the last renewal; the phone's inbox orders by the Mac's event seq, keeps its marks in SharedPreferences, and drains through one worker per bot whose fetch and post are separate steps; the app can die between saving a claim and queueing its job, and between deciding to post, posting and recording the seq, and consuming the item; he can swipe a notification away (its delete intent, one per seq, records its own seq) and the phone can reboot (the tray clears with no record); a card from the turn can still wait on him when it ends. `AwayPush-chart.cfg` draws the chart with a `VIEW` and checks no rules | AwayHearsDone, OneBuzzPerTurn, StaleWatchExpires, NoBuzzWhileWatching, OneNotificationPerItem, NoRepeatAfterRestart, NoPushOnStop, OnlyMessagesNotify, TrayShowsNewest, ClearedStaysCleared, NewestAlwaysShows, EveryNotificationBuzzed |
| `notice/` | a card alert and live status through the numbered notice outbox | `notices()`, `latestNotices()` and `durableNotices()` in `packages/core/src/notices.logic.ts`, the ledger projection in `attention.logic.ts`, `push/push.ts`, `push/presence.ts`, `hello` in `http/server.ts`, and Android native `ChittiInbox.kt` and `ChittiNotifications.kt`. One card opens at seq 1. An urgent alert sends immediately. A regular alert checks current presence after the hold and can release at seq 2. A close at seq 3 can arrive ahead of an older snapshot, and a sync during the hold leaves room for a released alert. TLC checks 451,028 states. | ClosedAlertNeverShows, LiveShowsNow, OneBuzzPerAlert, NoBuzzWhileWatching, SwipedStaysGone |
| `notice/NoticeGrace.tla` | a held message or card, two viewers, and one restart | `scheduleHeldNotices()` in `push/push.ts` and `resolveHeldNotice()` in `events/eventLog.ts`. A presence report or expiry changes which devices are watching. The deadline sees the latest presence. The model tracks the suppressed card's reminder entry. `CardReminder` owns reminder delivery and `NoticeOutbox` owns ordering, deduplication and sync. TLC checks 224 states. | AwayNoticePushes, VisibleNoticeIsQuiet, UrgentPushesOnPost, SuppressedCardHasReminder |
| `notice/FailedRunNotice.tla` | a failed run in app state and in the numbered notice outbox | `runner.ts` records presence with failure detail, `notices.logic.ts` and `push.ts` set loudness before each send, and `ChittiInbox.kt` accepts a sequence once. `state.logic.ts` retains the failure until Dismiss, a successful run in the same scope, or Run now for a routine. TLC checks 1,518 states. | OneBuzzPerFailedRun, WatchedFailureStaysSilent, StoppedRunStaysSilent, FailedRunStaysOpenUntilHandled |
| `notice/CardReminder.tla` | one hourly reminder time for a card | `push.ts` takes due reminders from the outbox and writes `card.reminded` on the first confirmed FCM send. `state.logic.ts` keeps the send's timestamp. The model lets two phones' sends finish in either order, with the chat visible or the card closed when the timer comes due. TLC checks 176 states. | ReminderTimeMatchesFirstSuccess, OneReminderTimePerCard |
| `notice/AccountReconnect.tla` | a reconnect card across health checks and restarts | `recordHealth()` in `connections/health.ts` and `removeAccount()` in `connections/view.ts`. One account with an eligible bot. Each health update and its card changes share one transaction. The model tracks the current outage and leaves delivery to `NoticeOutbox`. TLC checks 7 states. | OneCardPerOutage, CardClosesWithAccount, SignInHasCardHistory |
| `notice/AccountReplacement.tla` | Hosted sign-in while reconnecting or removing an account | `addAccount()`, `monitorAccountSignIns()` and `removeAccount()` in `connections/view.ts`. Pending sign-ins survive restart. The model combines removing the previous account and assigning the alias after the replacement is active. It leaves out provider retry timing. TLC checks 8 states. | KeepsOldUntilActive, RemovedSignInCannotRestoreGrant |

Each model has a TLA+ module and a TLC configuration. For published charts the folder also holds the labels, Mermaid diagram and TLC report. Server paths start at `apps/server/src/` unless a row names the repository path.

The bot model counts each message and report once. During a manager call the model counts the report as heard, although its ID stays in the queue. An abort or restart makes it pending again. Stop discards it. `BotAtWork.cfg` checks 946,502 states. `BotAtWork-chart.cfg` merges counts to draw the chart and checks no rules.

The reconnect model leaves out multiple cards and bots, streaming text, captions and reconnect timers. A route change in `client.changeConnection()` follows the same socket drop and hello path with the current cursor. `NoticeOutbox` checks the phone's silent notice sync after chat catch-up.

[`DevicePairing`](pairing/DevicePairing.tla) checks a code as it becomes a pending request, then expires, is denied on the Mac, is cancelled on the phone, or unlocks signed sign-in. TLC checks 12 states. `requestNative()`, `cancelNative()` and `decideNative()` in `devices/deviceStore.ts` make the SQLite changes atomically. `nativeDeviceAuth.ts` can issue a challenge or session only after the key moves into the trusted table. The model follows one Android code and one phone. It leaves out cryptography, ingress authentication, polling and rate limits. The HTTP tests cover the pending access boundary, trusted approval, code reuse, denial, cancel, and expiry.

| Rule | Edit in a scratch copy of `DevicePairing.tla` |
| --- | --- |
| CodeWorksOnce | Let `Redeem` run again while pending. |
| OnlyApprovedPhonesSignIn | Let `SignIn` run while pending. |
| PendingHasNoTrustedKey | Set `keyStored` during `Redeem`. |
| ClosedRequestHasNoTrustedKey | Set `keyStored` during `Deny`. |
| ExpiredRequestNotApproved | Let `Approve` run after `Expire`. |

The signals model leaves out several bots and routines (each bot has its own pending list, so they don't interact), Gmail paging (a check reads every page before it moves the cursor; a test covers it), matching on the full text before Chitti clips and hides it (a test covers it), the 20-second batch window as a time (the timer stands for it), Gmail errors (a failed check doesn't move the cursor, so the next one sees the same mail), pausing or removing a routine (drops its waiting signals on purpose), and a take-over after the harness took a call (the resumed session has it). It treats taking the signals and sending them to the model as one step, because `text()` and the harness call run in the same synchronous stretch, and it allows only one failed model call (a failure on every try puts the signals back but keeps the run counted, so the hourly cap bounds them; a test covers it). The bug paths are replayed as tests in `apps/server/src/signals/signals.test.ts` and `signalTurn.test.ts` (the runner's retries and waits), named after their rules.

Not covered: Stop on an otherwise idle call or handoff, delivery order across workers and the two-minute report timer, usage-limit switches, idle compaction, calls, timing, a coding thread as the asker of a handoff (`ask_cto`, #112). `AwayPush` follows completed-turn messages. `FailedRunNotice` follows failed-turn alerts. NoticeGrace treats the four-second hold as one deadline action, including after a restart. It leaves out a crash during the final transport call. The away-push model leaves out a failed fetch of the words while the web has that chat open (the phone then shows the fallback without knowing), the milliseconds between the phone's fetch of the words and its post, and the microseconds of a post under the phone's lock (no presence change lands inside either), and a kill in the instant between posting a notification and recording its seq: if a reboot then clears the tray, the phone can't know it landed and posts it once more with sound, a phone app that dies while its own chat is open, more than one bot, and card alerts and live status, which `NoticeOutbox` checks. A turn that ends in the 75 seconds after a laptop went to sleep on the chat is still lost: `AwayHearsDone` exempts it, and `StaleWatchExpires` bounds the window.

Other model limits:

- The bot model treats both subscriptions as one switch, and a turn that falls over to a backup manager without waiting as no change. Its queue items are his messages and plain reports. Routine requests, routine-linked reports (dropped at restart and by `drain()` when their run is gone, both on purpose), answer retries and deferred signal turns belong to `Signals`, `WebhookRuns` and `CardLife`.
- `CardLife` separates the decision from the Gmail draft re-read. Chitti compares the draft's raw MIME before dispatching a send by draft ID. The model combines that final read and dispatch into one action. Composio's send tool cannot bind the draft to a version, so edits between the final read and provider dispatch are outside the model. `ApprovalExecution` checks the common gate with two possible payloads. Revocation blocks dispatch and receipt replay. A write already in flight can still leave a receipt. The account gateway tests also cover withholding the original response after access changes. The model leaves out provider-specific reconciliation, credentials and transport. A crash after dispatch but before the result is saved leaves a claim that prevents another dispatch. The screen models cover the dedicated final-action tool. A website can change its contents or JavaScript while keeping the same origin. `boundApproval.test.ts` drives a changed amount, elapsed expiry, repeated answers, concurrent retries and saved receipts across restart through HTTP.
- `NoticeOutbox` uses one server ledger and one phone. Native inbox tests cover switching ledgers and rejecting notices from the previous ledger. `FailedRunNotice` keeps one failure key and includes runs with no stored presence. A routine failure without failure detail uses current presence at each send. The app tests cover clearing a failure while a different run's failure stays open.
- Assistant context from #176 reads the current bots and returns a preview with suggestions. The approval command still uses the card ledger and source checks.
- The hour reminder uses a separate reminder key at the card's posted seq. The server takes due reminders and skips any whose card is closed or chat is visible. `CardReminder` starts with reminders already due. It leaves delivery and swipes to the native inbox tests, and treats a restart during an unconfirmed send as a lost attempt.

`CardGroup` checks 82,222 states. It includes Jobs image reviews with a different profile, a Save in place of an image, a missing review or an application outside the group. It abstracts file and tab verification into eligibility. The browser tests cover those checks. The model checks one bot, three similar approvals, one excluded card and one possible replacement. The third similar approval can already be open when the chat renders or arrive later. The group can shrink to one eligible item and still close it. The model uses a limit of two to exercise requests that exceed the cap or cross group boundaries. The app caps each group at ten. The waiter check counts each durable queue entry and treats the tool promise's receipt of a close as part of the same step. The model assumes chat sends the rendered IDs and the command names its actual source. It treats the IDs as a set and leaves out repeated presses and storage failures. `CardLife` follows queue delivery after the commit. The chart uses a smaller run with a `VIEW` and checks no rules. See the [group chart](card/group-chart.mmd) and [TLC report](card/group-report.md).

## Breaking the timed routine rules

| Rule | Edit in a scratch copy of `routines/TimedRuns.tla` |
| --- | --- |
| SingleRequest | In `Request`, replace the empty queue and idle checks with `Len(queue) < 2`. |
| NoStaleRequest | In `PauseOrReschedule`, keep the old queue. |
| DueAfterReplay | In `Webhook`, set the anchor to the current slot and keep the other variables unchanged. |

## Breaking the worker rules

In a copy of `bot/WorkerClaims.tla`, remove the check against the other worker's claims in `Assign` to break `OneOwner`. Keep claims unchanged in `EndWork` to break `FinishedReleases`. Remove the guard `w \in stopping \/ attempt[w] = revision[w]` in `EndWork` to break `OnlyCurrentRevisionReports`. Assign a worker, correct the job, then let the first attempt finish. Remove the `desktop` guard from `Assign`, or let `ManagerStarts` take the Mac while a worker claims `desktop`, to break `OneMacDriver`.

## Breaking the delivery and access rules

| Model | Rule | Edit in a scratch copy |
| --- | --- | --- |
| WorkerClaims | StopTheShownAssignment | Remove the revision check from `StopShown`, or clear every worker's questions there. |
| WorkerClaims | StoppedWorkerCannotAsk | Let `PostQuestion` include withdrawn workers. |
| WorkerClaims | ReviewMatchesAssignment | Remove the revision check from `PostQuestion`. |
| WorkerReports | PendingReportSurvives | Keep the held copy in `Flush`, delete the queued copy in `Begin`, or retire an unacknowledged steer in `End`. Test each change separately. |
| WorkerReports | StoppedReportsStayStopped | Keep the queued report in `Stop`. |
| WorkerReports | OneResume | Allow the generic resume in `Restart` while a report is unconfirmed. |
| WorkerReports | CorrectionSurvivesLimit | Leave `copies` unchanged in `NoBackup`, or increment `copies` unconditionally in `Retain`. |
| ReviewLifetime | RefusalSurvivesRestart | Return `"new"` in `ReopenAndRetry`. |
| ScreenRun | TargetStillMatches | Enter dispatch in `BeforeStep` even when the observed target differs. |
| ScreenRun | OnlyCurrentStepFinishes | Remove the worker or step check from `Finish`. |
| ScreenRun | AnUnverifiedStepStops | Count every reply as completed in `AfterStep`. |
| ScreenRun | InterruptedDispatchStaysUncertain | Set `completed` to `attempted` in `Interrupt`. |
| ScreenRun | JournalBeforeInput | Skip the attempt increment in `BeforeStep`, or increment `sent` during `ReadStatus`. |
| ScreenRun | StatusStaysWithBot | Return the receipt to either bot in `ReadStatus`. |
| WorkLog | OriginalSourceOnly | Keep the link in `Edit`. |
| WorkLog | PrivateReportsStayPrivate | Check only membership in `scopes` in `Read`. |
| WorkLog | LateNotesCannotOverwrite | Ignore a changed chat or a work log edit in `Complete`. |
| WorkLog | UnrelatedWritesDoNotBlock | Discard an extraction when another bot changes its own facts. |
| MemoryRefresh | RefreshOnAccessChange | Remove `pending = {}` in `Send`. Grant access, send, revoke, then send again before the first acknowledgement. |
| MemoryRefresh | SeenNeverRewinds | Keep `seen` unchanged in `Acknowledge`. |
| Inbox | OnlyReviewedGrant | Compare only the policy in `Save`. |
| Inbox | SendChecksCurrentInbox | Skip the comparison with `offer` in `Deliver`. |
| Inbox | DeletedPairsLeaveNoMail | Keep the queue in `Replace`. |
| Inbox | NotesNeedNoAnswer | Let `Reply` accept notes. |
| Inbox | RequestedReplyStillAllowed | Require the inbox to remain open in `Reply`. |
| OutboundChat | RetryNeedsFreshMiss | In `Result`, omit one check at a time for the user retry, fresh missing receipt or matching scope. |
| OutboundChat | SameCommandId | Send a new command ID during retry. |
| OutboundChat | MatchingReceiptOnly | Clear both rows on one `LateReceipt`. |
| OutboundChat | KeepNewDraft | Clear the current draft in `Refresh`. |

## Browser and screen limits

The viewer model treats each tab as a distinct picture and a change of controller as a handoff. It leaves out JPEG decoding, the number of frames in transit, legacy clients without tab IDs and the disconnect timer. Chrome tests cover frame delivery and the handoff delay.

## Breaking the browser queue and handoff rules

| Rule | Edit in a scratch copy |
| --- | --- |
| OnlyCurrentViewerAndTab | Remove the tab comparison in `ViewerStream.Apply`. |
| DrainSendsNewest | In `ViewerStream.Buffer`, keep the first pending picture instead of replacing it. |
| ReviewedOnce | In `ReviewedSteps.Step`, allow `sent <= Limit` before incrementing. |
| EachStepMatches | In `ReviewedSteps.Step`, drop the guard requiring the same picker input. |
| AllSkillsReviewed | In `ReviewedSteps.Start`, allow an unmatched set of skills. |
| ExactRetryKeepsDecision | In `ReviewLifetime.Retry`, use `running` in place of `Keep`. |
| WaitingKeepsTab | In `ReviewLifetime.Keep`, remove the open decision. |
| ApprovedKeepsTab | Keep only unexpired open decisions. |
| CleanupReleasesTab | Set `Keep` to `TRUE`. |
| OneWriter, InOrder | Remove the head check from `BrowserQueue.Begin`. Check each rule separately. |
| NoStaleInput | Allow revoked callers to begin. |
| OneCard | In `BrowserHandoff.Ask`, increment the card count for every waiter. |
| NoRepeatedPrompt | Remove the cooldown check in `Ask`. |
| ResumeHearsCorrection | Set the carried correction to false in `Take`. |
| StopDiscardsCarry | Preserve the carried correction in `Stop`. |

## Breaking the screen rules

| Rule | Edit in a scratch copy of `ScreenAction.tla` |
| --- | --- |
| OtherTabCanProceed | Require the ready phase in `OtherTab`. |
| BotInputRequiresLease | Remove `CanAct` from `Dispatch`. |
| RecoveryRequiresLease | Remove `CanAct` from `Reload`. |
| NoNavigationAfterWrite | Let `Reattach` advance to `"reload"` after a write, and remove the write check from `Reload`. |
| NoNavigationAfterWrite (waiting for a load) | Set `navigated' = TRUE` in `FinishLoading`. |
| TakeOverRevokesPermit | Leave the permit as it was in `TakeOver`. |
| BlockedClosesWhenTurnEnds | Leave `phase` unchanged in `EndBlockedTurn`. |
| BlockedEndsWhenChromeAnswers | In `Recheck`, recover only when `askedTab = "blockedTab"` (the 8 Dec 2026 bug: a sign-in blocked one tab and every later call asked about another). |

## Check a model

`./check-all.sh` runs every checking config below and prints one line per run. To run one, load the `statechart` skill first. Then, from the flow's folder, with a new `--out` folder:

```sh
~/.claude/skills/statechart/scripts/statechart BotAtWork.tla --config BotAtWork.cfg --view view.ts --out /tmp/bot-check
~/.claude/skills/statechart/scripts/statechart BotAtWork.tla --config BotAtWork-chart.cfg --view view.ts --out /tmp/bot-chart
~/.claude/skills/statechart/scripts/statechart Reconnect.tla --config Reconnect.cfg --view view.ts --out /tmp/reconnect-check
~/.claude/skills/statechart/scripts/statechart Reconnect.tla --config Reconnect-chart.cfg --view view.ts --out /tmp/reconnect-chart
~/.claude/skills/statechart/scripts/statechart Signals.tla --config Signals.cfg --view view.ts --out /tmp/signals-check
~/.claude/skills/statechart/scripts/statechart Signals.tla --config Signals-live.cfg --out /tmp/signals-live
~/.claude/skills/statechart/scripts/statechart Signals.tla --config Signals-chart.cfg --view view.ts --out /tmp/signals-chart
~/.claude/skills/statechart/scripts/statechart CardLife.tla --config CardLife-stages-1-2.cfg --view view.ts --out /tmp/card-check
~/.claude/skills/statechart/scripts/statechart CardLife.tla --config CardLife.cfg --view view.ts --out /tmp/card-stage-3-check
~/.claude/skills/statechart/scripts/statechart CardLife.tla --config CardLife-chart.cfg --view view.ts --out /tmp/card-chart
~/.claude/skills/statechart/scripts/statechart CardGroup.tla --config CardGroup.cfg --view group-view.ts --out "$(mktemp -d /tmp/card-group-check.XXXXXX)"
~/.claude/skills/statechart/scripts/statechart CardGroup.tla --config CardGroup-chart.cfg --view group-view.ts --out "$(mktemp -d /tmp/card-group-chart.XXXXXX)"
~/.claude/skills/statechart/scripts/statechart NoticeOutbox.tla --config NoticeOutbox.cfg --view view.ts --out /tmp/notice-check
~/.claude/skills/statechart/scripts/statechart FailedRunNotice.tla --config FailedRunNotice.cfg --out /tmp/failed-run-check
~/.claude/skills/statechart/scripts/statechart CardReminder.tla --config CardReminder.cfg --out /tmp/card-reminder-check
```

## Prove a rule can still fail

After a model change, apply the relevant edits below in scratch copies and check that each named rule breaks. To check that nothing gets lost, count it: every item made must be heard, still waiting, or dropped by an action that drops on purpose (only Stop, which `OnlyStopDrops` checks). Never write a "lost" flag by hand, and never excuse a loss because the manager happens to be running.

| Rule | Edit in a scratch copy | Must break |
| --- | --- | --- |
| NoStaleYes | Keep the pending ID in Interrupt, or remove the acceptance guard in Yes. | NoStaleYes |
| SingleDelivery | Increment sends unconditionally in `Coordinate`. | SingleDelivery |
| DirectRequestSentOnce | Leave sends unchanged in `Transcript`. | DirectRequestSentOnce |
| ResultStaysInChat | Set `inChat' = live` in `Reply`. | ResultStaysInChat |
| NoSpeechAfterHangup | Set `relay == ~speaking` in `Reply`. | NoSpeechAfterHangup |
| WaitForPause | Set `relay == live` in `Reply`. | WaitForPause |
| RelayOnPause | Set `relayed' = relayed` in `CallerPauses`. | RelayOnPause |
| OnlyAssignedRun | Preserve pending on every `Retry`, including a routine that had accepted a steer. | OnlyAssignedRun |
| OnlyOriginalCall | Let `announce` depend on pending alone in `WorkerStarts`. | OnlyOriginalCall |
| AnnounceOnce | Keep pending after `WorkerStarts`. | AnnounceOnce |
| UnusedNoticeSurvivesRetry | Clear pending on every `Retry`. | UnusedNoticeSurvivesRetry |
| RevokedRetryWithholdsReceipt | Return the account receipt unconditionally in `Retry`. | RevokedRetryWithholdsReceipt |
| MessagesArrive | `ChittiRestarts` forgets the queue: `q == IF held > 0 THEN <<Reports(held)>> ELSE <<>>` | MessagesArrive |
| MessagesArrive | `Deliver` empties the queue when it steers: `queue' = <<>>` in its ELSE branch | MessagesArrive |
| FinishedWorkReports | Set `Recovered == queue` or omit `InFlight` from the report count dropped by Stop. | FinishedWorkReports |
| FinishedWorkReports | `held' = held` in `WorkerFinishedAnyway` | FinishedWorkReports |
| FinishedWorkReports | `Resumed` drops held reports behind a queue: `LET q == queue` | FinishedWorkReports |
| FinishedWorkReports | `WorkerReports` loses the report: `UNCHANGED <<manager, queue, heard, turnItem, waitTimer>>` instead of `Deliver(Rep, {})` | FinishedWorkReports |
| OnlyStopDrops | Set `dropped' = Plus(dropped, Msg)` in `ChittiRestarts` and remove `dropped` from its `UNCHANGED` list. | OnlyStopDrops |
| ManagerHearsAboutCutOffWork | `Told(c) == c` | ManagerHearsAboutCutOffWork |
| StopMeansStop | `resumes == Busy` in `ChittiRestarts` | StopMeansStop |
| StaysStillWhileYouDrive | `pausedFor' = IF pausedFor = {} THEN {blocker} ELSE pausedFor` in `Paused` | StaysStillWhileYouDrive |
| StaysStillWhileYouDrive | `ResumeFires` resumes even when you took over again before its timer ran: `IF FALSE` in place of `IF HeldAgain(blocker)` | StaysStillWhileYouDrive |
| WaitsOnlyForTheReset | `ChittiRestarts` doesn't arm the timer for a queue it can't run yet, as if startup skipped `pickUp()`: `waitTimer' = FALSE` in its last branch | WaitsOnlyForTheReset |
| WaitsOnlyForTheReset | `TimerFires` doesn't drain: `IF FALSE` in place of its `IF manager = "none" ...` | WaitsOnlyForTheReset |
| WaitsOnlyForTheReset | `Resumed` doesn't arm the timer when no manager can be picked: `waitTimer' = waitTimer` | WaitsOnlyForTheReset |
| MessagesArrive | `ManagerHitsLimit` drops the turn's message instead of putting it back: `queue' = queue` | MessagesArrive |
| AnswerReachesAsker | Keep `waiting` unchanged in `AskedBotReplies`. | AnswerReachesAsker |
| AnswerReachesAsker | `ChittiRestarts`, `YouStopAskedBot` or `AskerPauses` empties errands' queue: `waiting' = 0` (one at a time) | AnswerReachesAsker |
| NoStuckQuestion, BotCanStillAsk | Keep `asked` unchanged in `BotAsks`. | NoStuckQuestion, BotCanStillAsk |
| NoStuckQuestion, BotCanStillAsk | `AskedBotTurnEnds` leaves `fresh`, `unread`, `nudged` and `reminderSeen` alone, tells errands nothing (`Tell(0)`) and sets `asked' = "idle"` | NoStuckQuestion, BotCanStillAsk |
| ReminderGetsATurn | Keep `seen` unchanged in `AskedBotSeesReminder`. | ReminderGetsATurn |
| ReminderGetsATurn | `ChittiRestarts` follows up every asked bot it didn't cut off, including one pickUp just started, as `restarted(cutOff)` did: `IF asked /= "turn" /\ open > 0`, and a bot that was `"queued"` ends up in `"turn"` | ReminderGetsATurn |
| ReminderAfterQuestion | `FollowUp` reminds school about every open handoff not yet nudged, as `turnEnded()` did before it skipped questions still waiting in school's queue: `LET remind == fresh + unread` | ReminderAfterQuestion |
| KeepsOldUntilActive | Clear the old account in `Start` while the replacement waits | KeepsOldUntilActive |
| RemovedSignInCannotRestoreGrant | Make `Poll` publish a replacement alias after Remove | RemovedSignInCannotRestoreGrant |
| NoDoubleWake | `Receive` skips the seen check: `IF Matches(s) = {}` | NoDoubleWake |
| NoDoubleWake | `ChittiRestarts` forgets the seen ids: `seenSeq' = <<>>`, `horizon' = [src \in Sources |-> 0]` | NoDoubleWake |
| NoDoubleWake | The seen check forgets ids evicted from the cache, as a bounded `signalsSeen` alone did: `Seen(s)` without the horizon | NoDoubleWake |
| MatchedSignalReachesBot | A try tells only the full signals, not the count: `IF s \in inflight THEN told[s] + 1` in `TryWorks` | MatchedSignalReachesBot |
| MatchedSignalReachesBot | `ChittiRestarts` loses what was waiting: `pending' = {}`, `capped' = {}` | MatchedSignalReachesBot, InterruptedReturns |
| MatchedSignalIsHeard | Startup doesn't plan again: `timer' = FALSE` in `ChittiRestarts` (checked with `Signals-live.cfg`) | MatchedSignalIsHeard |
| MatchedSignalIsHeard | A turn's end doesn't plan again: `timer' = FALSE` in `BotTellsHim` (`Signals-live.cfg`) | MatchedSignalIsHeard |
| MatchedSignalIsHeard | Give back doesn't plan delivery again: `timer' = timer` in `YouGiveBack` (`Signals-live.cfg`) | MatchedSignalIsHeard |
| NoWakeStorm | `Deliver` ignores the hourly cap: drop `runs < Cap` | NoWakeStorm |
| NoWakeStorm | A failed try that is retried still counts its run: `runs' = runs` in `TryFails` | NoWakeStorm |
| QuietMeansNoMessage | The runner posts the quiet answer too: `posted' = TRUE` in `BotStaysQuiet` | QuietMeansNoMessage |
| QuietLeavesNoLabel | A [quiet] call keeps the signal's label for his message that waited, as the reducer's label did when that message ran before `turn.ended`: drop `label' = "none"` from `BotStaysQuiet` | QuietLeavesNoLabel |
| QuietLeavesNoLabel | A reply in a signal call labels it even though he wrote during the call: `LET reply == label` in `BotTellsHim` | QuietLeavesNoLabel |
| OneModelCallPerBot | A retry waiting for the browser holds no place, so his message starts a second model call, as before the runner reserved the manager across retries: `extra' = TRUE` for `turn = "retrying"` in `YouWrite` | OneModelCallPerBot |
| InterruptedReturns | A call cut off before the harness took it drops what it took, as `done()` did on every interrupted call: `TryInterrupted` leaves `pending` alone | InterruptedReturns, MatchedSignalReachesBot |
| HeGetsAnAnswer | A restart doesn't resume a signal turn he wrote into, as startup did after #151: `IF queuedMsg THEN` in place of `IF queuedMsg \/ heardHim THEN` in `ChittiRestarts` | HeGetsAnAnswer |
| HeGetsAnAnswer | A retry that finds nothing left to tell ends without answering a message steered into the failed call: `IF queuedMsg /\ ~paused` in `RetryTakes` | HeGetsAnAnswer |
| UnmatchedNeverStored | `Receive` stores before matching: drop `\/ Matches(s) = {}` | UnmatchedNeverStored |
| OldMailNeverFires | The first Gmail check reads the inbox instead of marking it: `before' = {}` in `GmailMarksStart` | OldMailNeverFires |
| EveryRoutineHears | `Receive` links only the first routine, as `signalRoutines()` once did: `assoc'[s] = {CHOOSE r \in Matches(s): TRUE}` | EveryRoutineHears |
| EditDropsOldMatches | Editing a watch keeps the signals it matched under the old trigger: `UNCHANGED <<assoc, pending, capped, dropped>>` in `YouEditWatch` | EditDropsOldMatches |
| RevokedNeverDelivers | Closing a source leaves the waiting signals alone: `LET gone == {}` in `Close` | RevokedNeverDelivers |
| RevokedNeverDelivers | Setting a read rule to Never keeps what waits: drop `Close(src)` from `YouStopReading` | RevokedNeverDelivers |
| RevokedNeverDelivers | A failed try keeps what it took and the retry sends it again without asking, as the runner did when it passed the built text to its retry: `TryFails` keeps `inflight`, `RetryTakes` reuses it | RevokedNeverDelivers, MatchedSignalReachesBot, InterruptedReturns |
| PausedNeverConsumes | The runner takes while he has the screen, as it did when a take-over during the browser opening didn't stop the builder: `IF turn # "idle" \/ pending = {}` in `RunnerTakes` | PausedNeverConsumes |
| NeverReadsWhenRuleSaysNever | The Gmail check ignores the read rule: `"gmail" \in access` in place of `Readable("gmail")` in `GmailChecks` | NeverReadsWhenRuleSaysNever |
| NeverReadsWhenRuleSaysNever | Routing ignores the read rule: `Source(s) \notin access` in place of `~Readable(Source(s))` in `Receive` | NeverReadsWhenRuleSaysNever, RevokedNeverDelivers |
| NoDeadCards | #63: `ChittiRestarts` withdraws nothing: `IF FALSE` in place of `IF status = "open" /\ (waiter = "tool" \/ hold # "no")` | NoDeadCards, WaiterIsReal, AnswerReachesWaiter |
| NoDeadCards | #63: `YouPressStop` ends the wait without closing the card: `UNCHANGED <<status, closes>>` in place of `Close("withdrawn")` | NoDeadCards, WaiterIsReal, AnswerReachesWaiter |
| NoDeadCards | #67: `TimesOut` ends the wait and leaves the card: `UNCHANGED <<status, closes>>` in place of `Close("expired")` | NoDeadCards, WaiterIsReal, AnswerReachesWaiter, HandlesAnswerOnce |
| TypedAnswerCloses | #67: `YouTypeInstead` leaves the question open: `UNCHANGED <<status, closes>>` in place of `Close("answered")` | TypedAnswerCloses, AnswerReachesWaiter, HandlesAnswerOnce |
| NoDeadCards | #113: `GiveBack` closes only the card the take-over started from: add `/\ hold = "card"` to both of its `IF status = "open"` tests | NoDeadCards |
| NoDeadCards | #113: `ChittiRestarts` withdraws only blocked cards: `kind = "wait"` in place of `(waiter = "tool" \/ hold # "no")` | NoDeadCards, WaiterIsReal, AnswerReachesWaiter |
| OnlyNewestCopyAsks | #129: `BotAsksAgain` leaves the older copy up: `older' = "open"` | OnlyNewestCopyAsks |
| NoDeadCards | the take-over lives in memory, so a restart forgets what it held: `waiter = "tool"` in place of `(waiter = "tool" \/ hold # "no")` in `ChittiRestarts` | NoDeadCards |
| OneCloseEvent | `Close` skips the open check (`/\ TRUE` in place of `/\ status = "open"`) and Stop sweeps closed cards too (`status # "none"` and allow `status \in Closed` in `YouPressStop`) | OneCloseEvent |
| WaiterIsReal | `TakeOverFromCard` leaves the waiter on the released tool call: `waiter' = waiter` | WaiterIsReal, AnswerReachesWaiter |
| AnswerReachesWaiter | the answer for the bot sits in memory after the commit, as `dispatch` does today: `ChittiRestarts` sets `queued' = FALSE` | AnswerReachesWaiter |
| InFlightAnswerIsDurable | `ManagerTakesQueuedAnswer` drops the entry before acceptance. Set `queued' = FALSE` there. | InFlightAnswerIsDurable, AnswerReachesWaiter |
| AnswerReachesWaiter | `YouTypeInstead` closes the card but leaves `queued' = FALSE`. | AnswerReachesWaiter |
| OnlyNewestCopyAsks | `BotAsksAgain` leaves the prior copy open when `kind = "phone"`. | OnlyNewestCopyAsks |
| AnswerReachesWaiter | `CallItemRollsOff` clears the queue. | AnswerReachesWaiter |
| TakeOverPausesWaiter | `TakeOverFromDesktopCard` releases the waiter without pausing its bot. Set `paused' = FALSE`. | TakeOverPausesWaiter |
| PermissionRevokedCloses | `LoginPermissionRevoked` uses `Close("answered")`. | PermissionRevokedCloses |
| LegacyClientClearsCard | `LegacyClientCatchesUp` leaves `legacyOpen` unchanged. | LegacyClientClearsCard |
| ClosedAlertIsRetried | `ChittiRestarts` jumps the push cursor ahead. Set `pushThrough' = (status \in Closed)`. | ClosedAlertIsRetried |
| HandlesAnswerOnce | the router tells the bot on every answer, also on a closed card: `queued' = (waiter = "message")` in `PhoneAnswersClosedCard` | HandlesAnswerOnce, AnswerReachesWaiter |
| NoFalseFailure | a retry gets a new command id, as `notif-<random UUID>` does: `reply' = IF status = "open" THEN "ok" ELSE "failed"` in `PhoneRetries` | NoFalseFailure |
| NoFalseFailure | answering a closed card throws, as `"That card was already answered."` does: `reply' = "failed"` in `PhoneAnswersClosedCard` | NoFalseFailure |
| SendsOnlyWhatYouSaw | `DispatchApproved` sends without checking `draftChanged`: `"sent"` in place of `IF draftChanged THEN "refused" ELSE "sent"` | SendsOnlyWhatYouSaw |
| SendsOnlyOnApproval | `Answer` (Decline) sends: `outcome' = IF waiter = "tool" /\ live /\ kind = "gate" THEN "sent" ELSE "told"` | SendsOnlyOnApproval, SendsOnlyWhatYouSaw |
| AllowAllOnlyWhatHeSaw | In `GroupPress`, select from `Ids` instead of `listed`. | AllowAllOnlyWhatHeSaw, ChangedItemDropsOut |
| ChangedItemDropsOut | Drop `~cards[id].held` from `Matches`. | ChangedItemDropsOut |
| OnlySimilarGrouped | Allow the unverified LinkedIn proposal through `CanGroup`. | OnlySimilarGrouped |
| OnlySimilarGrouped | In `Matches`, compare only the bot and action in `Key(id)` and `key`, so the wrong LinkedIn profile also matches. | OnlySimilarGrouped |
| NoGroupAnswerFromNotificationOrVoice | In `GroupPress`, accept any source when `eligible` is nonempty. | NoGroupAnswerFromNotificationOrVoice |
| OneCloseEvent | In `CloseForGroup`, apply `Close` twice before routing the answer. | OneCloseEvent |
| EachWaiterHearsOnce | In `CloseForGroup`, call `Close` without `RouteAnswer`. | EachWaiterHearsOnce |
| SendsOnlyOnApproval | In `BotActs`, act on both values in `Answers`. | SendsOnlyOnApproval |
| ClosedAlertNeverShows | Drop the `asOf` guard from `Fresh`. A delayed show can revive a card after sync prunes the closed key. | ClosedAlertNeverShows |
| ClosedAlertNeverShows | Set `freshCard == TRUE` in `PhoneSyncs`. An open snapshot captured before the close can arrive after it. | ClosedAlertNeverShows |
| OneBuzzPerAlert | Increment `buzzes` for a stale show in the ELSE branch of `Apply`. | OneBuzzPerAlert |
| NoBuzzWhileWatching | In `GraceEnds` of `NoticeOutbox`, always send the show. | NoBuzzWhileWatching |
| AwayNoticePushes | In `NoticeGrace.GraceEnds`, suppress an ordinary notice even with an empty viewer set. | AwayNoticePushes |
| VisibleNoticeIsQuiet | In `NoticeGrace.GraceEnds`, push with a nonempty viewer set. | VisibleNoticeIsQuiet |
| UrgentPushesOnPost | In `NoticeGrace.Post`, hold urgent alerts. | UrgentPushesOnPost |
| SuppressedCardHasReminder | In `NoticeGrace.GraceEnds`, set `reminder' = FALSE`. | SuppressedCardHasReminder |
| LiveShowsNow | Bypass the seq check for `"live"` in `Fresh`. | LiveShowsNow |
| SwipedStaysGone | Drop `~swiped` from the open-card tray condition in `PhoneSyncs`. A newer snapshot can restore the dismissed alert. | SwipedStaysGone |
| OneBuzzPerFailedRun | Remove `~heard` from the buzz condition in `Receive`. | OneBuzzPerFailedRun |
| WatchedFailureStaysSilent | Remove `quiet` from the silence condition in `SendFcm`. | WatchedFailureStaysSilent |
| StoppedRunStaysSilent | Allow `SendFcm` after any outcome other than `"running"`. | StoppedRunStaysSilent |
| FailedRunStaysOpenUntilHandled | In `Finish`, set `open' = FALSE` even after failure. | FailedRunStaysOpenUntilHandled |
| ReminderTimeMatchesFirstSuccess | In `FinishSend`, record `now` instead of `sends[phone]`. | ReminderTimeMatchesFirstSuccess |
| OneReminderTimePerCard | In `FinishSend`, remove the `remindedAt = 0` guard. | OneReminderTimePerCard |
| ShowsLiveStateOnOpen | `hello` replays missed events one at a time, as before 9 Nov: set `Missed` to `[i \in 1..(Len(log) - seen) |-> <<"event", seen + i, seen + i>>]` | ShowsLiveStateOnOpen |
| NothingLost | In `AppShows`, replace the snapshot view with `<<>>`. | NothingLost |
| NothingLost | `hello` reads the log and subscribes in two steps: `ServerHello` sets `conn' = "reading"`, and a new `ServerSubscribes` sets `"reading"` to `"up"` | NothingLost |
| AwayHearsDone | `TurnEnds` never sends, as before this change: `IF FALSE /\ status = "completed" ...` | AwayHearsDone |
| AwayHearsDone | `YouWriteAfterStop` forgets the turn's message: `watch' = Fresh` | AwayHearsDone |
| AwayHearsDone | `ChittiRestarts` starts push with an empty memory, without `watchFrom`: `watch' = NoWatch` | AwayHearsDone |
| StaleWatchExpires | `RenewalMissed` never expires the entry: `webSeen' = webSeen` | StaleWatchExpires |
| NoBuzzWhileWatching | `TurnEnds` sends without asking who's watching: drop `/\ ~MacSeesChat` | NoBuzzWhileWatching |
| NoBuzzWhileWatching | `WorkerPosts` ignores the Mac's `watching` answer: `IF phone = "chat"` in place of `IF MacSeesChat` | NoBuzzWhileWatching |
| OneNotificationPerItem | `PhoneGets` claims every copy: `IF FALSE` in place of `IF d.msg <= Max(claimed, read)` | OneNotificationPerItem |
| OneNotificationPerItem | `BotSays` also sends a reply the moment it lands, as the old reply push did: `\E reply \in BOOLEAN : IF reply THEN Send(Len(items) + 1) ...` | OneNotificationPerItem |
| OneNotificationPerItem | `PhoneAppDies` loses the inbox, as when it lived only in memory: `claimed' = 0 /\ read' = 0 /\ pending' = 0 /\ posted' = 0` | OneNotificationPerItem |
| NoRepeatAfterRestart | `ChittiRestarts` replays the log: `sends' = sends \o [k \in 1..Len(sends) \|-> [sends[k] EXCEPT !.epoch = epoch + 1]]` | NoRepeatAfterRestart |
| NoPushOnStop | `TurnEnds` ignores Stop: drop `~watch.stopped` | NoPushOnStop |
| OnlyMessagesNotify | `BotPostsCard` counts the card as the turn's message: `[watch EXCEPT !.card = TRUE, !.message = Len(items) + 1]` | OnlyMessagesNotify |
| OneBuzzPerTurn | `TurnEnds` sends while the turn's card still waits on him: drop `~watch.card` | OneBuzzPerTurn |
| TrayShowsNewest | `PhoneGets` takes an older copy that arrives late: `IF d.msg = claimed \/ d.msg <= read` | TrayShowsNewest |
| TrayShowsNewest | `PhoneOpensChat` leaves the notification up: `tray' = tray` | TrayShowsNewest |
| ClearedStaysCleared | `PhoneOpensChat` doesn't mark what he read: `read' = read`, `pending' = pending` | ClearedStaysCleared |
| ClearedStaysCleared | `WorkerPosts` posts what it fetched without rechecking under the lock (the review's S4): `IF FALSE` for both the still-pending and the read check | ClearedStaysCleared |
| NewestAlwaysShows | a claim saved before its job was queued is lost when the app dies (S7): `PhoneAppDies` re-runs only a running job (`job' = IF holding # 0 \/ stage # "none" THEN "queued" ELSE job`) and a duplicate copy doesn't owe a run (`owed' = owed`) | NewestAlwaysShows |
| NewestAlwaysShows | the pending item is consumed before the post lands, as 2d326ce did (S7): `pending' = 0` when the post is decided | NewestAlwaysShows |
| EveryNotificationBuzzed | a post alerts only when nothing is showing, as `setOnlyAlertOnce(retry)` did (S8): `buzzes' = IF tray # 0 THEN buzzes ELSE Append(...)` in `WorkerShows` | EveryNotificationBuzzed |
| OneNotificationPerItem | a landed post isn't recorded, so after a kill and a reboot it posts again (S8): `posted' = posted` in `WorkerShows` | OneNotificationPerItem |
| NewestAlwaysShows | a dismissal records the seq being built, as a delete PendingIntent shared per bot did (S9): `posted' = Max(posted, IF holding # 0 THEN holding ELSE tray)` in `YouDismiss` | NewestAlwaysShows |
| NewestAlwaysShows | an older caller's REPLACE cancels the newer run (S5): a finished run always leaves `job' = "idle"` (`Done(p)`) | NewestAlwaysShows |
| NewestAlwaysShows | opening the chat on a phone clock ahead of the Mac's (S6): `read' = Max(read, Len(items) + 1)` | NewestAlwaysShows |
| ClearedStaysCleared | opening the chat on a phone clock behind the Mac's (S6): `read' = Max(read, Len(items) - 1)` | ClearedStaysCleared |

The card model separates a provider receipt from the acceptance recorded by Chitti. A crash between the two can replay the same delivery ID. Once Chitti records acceptance, the queue entry is gone and a later failure ends the turn. `HandlesAnswerOnce` checks this with `FailoverChecksHistory = FALSE`.

| Rule | Edit in a scratch copy |
| --- | --- |
| RetryReleasesTurn | Leave `delivery.running` true in the retry branch of `ManagerFailsBeforeAccept`. |
| ExhaustedRetriesAreReported | Schedule a third retry in `ManagerFailsBeforeAccept`. |
| AmbiguousReplyKeepsChoices | Remove the older-card guard from `YouTypeInstead`. |
| DistinctActionsStayOpen | Supersede the older copy in `BotAsksAgain` even when the phone action differs. |
| HandlesAnswerOnce | Count another action in `ManagerReceivesAnswer` every time the model receives the same delivery. |
| HandlesAnswerOnce | In `ManagerFailsAfterAccept`, set `queued' = TRUE` and `told' = told - 1` and remove them from `UNCHANGED`. The next manager acts on the consumed answer. |


| Webhook rule | Edit in a scratch copy |
| --- | --- |
| OneFailureNotice | In `RunFails`, leave `notices' = notices`. |
| ApprovedSetupIsDurable | In `YouApproveSetup`, leave the job unrecorded. |
| StaleListDoesNotRepost | Let `RetryCreate` run after one empty list. |
| AtMostOneHook | In `RetryCreate`, let the repeat POST add another remote hook. |
| ExistingHookHasRoutine | In `GitHubReturns422`, move the routine to `failed`. |
| AcceptedDeliveryIsQueuedOrRun | In `SignedDelivery`, mark the delivery seen while confirming setup without queueing it. |

## Reproducing the worker and memory races

`apps/server/src/cards/assignment.test.ts` holds a review open while the worker stops, changes assignment or takes a correction. `apps/server/src/app.test.ts` covers the two races below.

When the runner loses an update, the shortest failing trace for `CorrectionSurvivesLimit` has five steps. A worker finishes, the runner queues the report, the manager starts on it, the user corrects it and no backup is available. The runner keeps that message on the same report ID. It checks the item ID again before retrying so a prior acknowledgement cannot add a second copy.

`RefreshOnAccessChange` fails in four steps when updates can overlap. Grant access, send a message, revoke access and send another message before the first acknowledgement arrives. The runner waits for that acknowledgement before reading the new grants.

## Replay the bugs

`replay.ts` drives the real server with fake models. Each bug test asserts the correct behavior, so it fails until the bug is fixed, and the `CONTROL` test passes. Every bug it found is fixed. Their tests live in `apps/server/src/app.test.ts`, `handoff/followUp.test.ts` and `push/push.test.ts`, named after their rule. Reconnect paths replay through the real client and server tests. The notice outbox paths replay in `push/noticeOutbox.test.ts`, `push/away.test.ts` and `ChittiInboxTest.kt`. Only the `CONTROL` test is left here. The file isn't named `.test.ts`, so `bun run check` skips it. When you fix a bug, move its test into the server's tests.

Run tests one at a time, because a leftover turn from one test breaks the next:

```sh
bun test ./docs/statecharts/replay.ts -t "CONTROL"
```

The card ledger replays #63, #67, #113 and #129 through the server in `apps/server/src/cards/ledger.replay.test.ts`. The review tests also kill the server after a pick is committed or while a typed answer is being published. They reopen the same SQLite log and check that the manager hears the answer. If the provider receives an answer just before the process dies, the retry carries the same answer ID. CardLife starts after authentication. The HTTP tests in `apps/server/src/http/accessWhoIs.test.ts` check enrolled device access to card answers and catch-up. `legacyLog.test.ts` reads a fixture recorded on the old server.

The names are in the file: `grep '^test(' docs/statecharts/replay.ts`.

## Update the page

Copy `render.mjs` to a scratch folder outside the repo, run `bun add pele@1.9.0` there, and pass it each `chart.mmd`. It removes self-loops and shortens the legend. Put the SVG in the matching `.chart` div in `docs/architecture.html`, add `data-c="<flow>"` to the `svg` tag, and prefix its ids with `<flow>-`, because four SVGs share the page.

### Approval execution on a screen

| Rule | Edit that breaks it |
| --- | --- |
| OnlyApprovedPayloadRuns | Remove the payload match or the current review guard in `Dispatch`. |
| NoExpiredActionRuns | Remove the expiry guard in `Dispatch`. |
| AtMostOneDispatch | Replace the empty-receipt guard in `Dispatch` with `runs < 2`. |
| RetryReturnsSavedReceipt | Return `"wrong"` in `Retry`. |
| ApprovedInputRequiresLeaseAndOrigin | Remove the origin match in `ApprovedDispatch`. |
| ScreenUsesVerifiedAttachment | Let `wrongPicker` or `unregisteredWorkspace` through the file guard in `Dispatch`. An unverified workspace file reaches the site. |
| ScreenUsesReviewedTab | Let `other` through the target guard in `Dispatch`. |
| ScreenDispatchUsesBotLease | Remove the bot lease guard in `Dispatch`. |
| ScreenRetryIsRefused | Return the receipt for all channels in `Retry`. |
| LoginRequiresPrivateChoice | Remove the requirement for `cardOnce` in `Decide`. |
| NoRepeatAfterDecline | Remove the `newMessage` guard in `AskAgain`. |
| ScreenObservationNeedsReceipt | In `ReadScreen`, return `"clicked"` when the receipt is `"started"`. |
| ScreenReadNeverDispatches | In `ReadScreen`, allow a read on a fresh approved card before dispatch and increment `runs` instead of leaving it unchanged. |

### Account reconnect cards

| Rule | Scratch edit that breaks it |
| --- | --- |
| OneCardPerOutage | Set `notified' = FALSE` in `CheckFails` so a later sign-in verdict posts again. |
| CardClosesWithAccount | Keep the card in `AccountSettles` instead of clearing it. |
| SignInHasCardHistory | Split the health and card writes by leaving the card unchanged in the first `NeedsSignIn` step. |

### Run origins

| Rule | Scratch edit that breaks it |
| --- | --- |
| UnattendedRestrictedActionsNeedApproval | In `Decide`, remove the unattended branch of `ask`. |
| AskStaysAsk | In `Decide`, remove `rule' = "ask"` from `ask`. |
| NeverStaysNever | In `Decide`, remove the Never check before testing `ask`. |
| CardKeepsOrigin | In `Decide`, stamp `"chat"` on every approval card. |
| AuditKeepsOrigin | In `Answer`, stamp `"chat"` on every audit entry. |
| SettingAllowsOnlyAttendedForms | In `DecideScreen`, remove `action' = "submit"` from `allowed`. |
| SettingKeepsTheCard | In `DecideScreen`, stamp the card's origin only when the phase is `"waiting"`. |
| AlwaysOnlyOnAttendedForms | In `AnswerAlways`, remove `screen`, or remove `origin \notin Unattended`. |

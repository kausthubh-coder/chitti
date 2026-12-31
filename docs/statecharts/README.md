# State charts

TLA+ models of Chitti's flows, checked with TLC through the `statechart` skill. Their charts are in `docs/architecture.html` (sections 7.2, 7.4, 8.4, 13.1, 14.1 and 16.1). Synced on 22 Dec 2026 through the one rule model and his own request as the yes, approvals grouped by site, worker reports, one Mac driver, a Take over that leaves the bot's turn running, memory access, private login choices, bot inboxes, chat recovery, updates that stop bots between two calls, jobs that wait for Chrome, and messages a busy bot reads once. Synced again on 23 Dec 2026 for that last one. `notice/PhoneNotices.tla` covers what his phone shows. The break tables below show how to make each rule fail in a scratch copy. The `verify-models` skill says when a change needs a model update. `check-all.sh` runs every checking config.

| Folder | Flow | Models this code | Rules |
| --- | --- | --- | --- |
| `bot/LoginSwitch.tla` | One request with one irreversible action over two ordered logins, up to three limits, sign-outs or outages and two restarts | `bots/runner.ts` (`runManager`, `retry`, `takeOut`, `recordLimits`, `waitForManager`, `recap`) and `selectCrew()` in `bots/crew.logic.ts`. TLC checked 872 states. It leaves out helpers, the end after 12 outages in a row, a provider that stops before confirming a result (the turn ends there and is never retried) and how a model uses the record it gets. | ActsOnce, SilentWhileOneHasRoom, OnlyTheSpentLoginIsSkipped, RequestIsAnswered |
| `bot/WorkerClaims.tla` | Two workers, two pages and the Mac's apps, the bot's own turn, and up to two corrections per assignment | `bots/runner.ts` claims the pages in a brief, and `claim` adds a page at `confirm_action` and the Mac at its first call. Claims last until the worker exits or the bot's turn ends. A new assignment takes its pages and the Mac from the bot. `commands/commands.logic.ts` and `app.ts` check the work ID and revision before Stop withdraws that assignment's open message cards. `cards/cards.ts` rechecks them after an asynchronous review. TLC checked 84,009 states. `StopShown` records the user’s stop. `Stop` models a manager cancelling a worker in memory. The model tracks one question per job and omits answer delivery and external actions. | OneOwner, FinishedReleases, OnlyCurrentRevisionReports, StopTheShownAssignment, StoppedWorkerCannotAsk, ReviewMatchesAssignment, ManagerSharesNothing |
| `bot/WorkerReports.tla` | One worker report and a later correction | `bots/runner.ts` commits the result with the held report, then moves it to the queue. The manager can start on the report or receive it during a turn. `app.ts` skips the generic resume for a report from that origin that the bot hasn't read. A turn that has read its report carries on after an update instead of getting it again. TLC checked 39 states. The model follows one correction through acknowledgement and exhausted retries. It omits a crash before acknowledgement, routine reports, batch order and provider side effects. | PendingReportSurvives, StoppedReportsStayStopped, OneResume, ReadReportHasATurn, CorrectionSurvivesLimit |
| `bot/` | a bot at work, pausing and resuming it, Stop, restarts, every login running out | `bots/runner.ts` (send, drain, startManager, abortAll, pause, stop, pickUp; `selectCrew()` in `crew.logic.ts`, `waitForManager()`, `takeOut()` and the retry that keeps chat corrections with the original message when a manager is cut off and no login is left); `bot.update`, `turn.stop` and startup in `app.ts`. Stop also works while messages only wait (the composer shows it for a queue). | StaysStillWhilePaused, ManagerHearsAboutCutOffWork, StopMeansStop, FinishedWorkReports, MessagesArrive, WaitsOnlyForTheReset, OnlyStopDrops |
| `bot/SafeRestart.tla` | One update after another with a manager and a worker, one step each that must not happen twice, his yes, his Take over, a forced stop and a crash | `restart/safePoint.ts` holds new calls and says when none runs. `park()` in `app.ts` and `bots/runner.ts` stops the sessions, `restart/stoppedWork.ts` keeps what goes on, and `carryOn()` starts it again. `scripts/release.mjs` asks. TLC checked 13,580 states with two restarts and two deploys that ask. The model treats a card that waits for him as no call, as `waitsForHim` does. It leaves out calls and meetings, which are in the way like a Take over, and it forgets a fresh yes when Chitti restarts, as the code does. | ActsOnce, ReadyMeansStill, NothingStartsWhileStopping, CarriesOnKnowing, HeKeepsWorkingBots, HeldCallMovesOn, JobFinishes (the last two are liveness) |
| `bot/Delivery.tla` | One message for a busy bot, up to three tool calls, two updates or crashes, a move to a second login and his Stop | `tellManager()`, `send()`, `markRead()` and `drain()` in `bots/runner.ts` keep the message and save which session read it (`readIn`). `Inbox` in `harness/claude/claudeHarness.ts` hands it to Claude with priority `next`, reads the receipt and takes an unread message back before a turn is cut. `restart/safePoint.ts` holds and refuses calls. Holding stands for an update, a routine that lets his message go first, and a task the manager changed. TLC checked 1,316 states. It leaves out the milliseconds between Claude reading a message and Chitti saving the receipt, a failed turn or a pause (both bring a read answer to a question back on purpose, see `CardLife`), and helpers, which use the same receipts. | ReadOnce, OnlyStopReadsAsStop, NothingLost, MessageIsRead (liveness) |
| `bot/StoppedJob.tla` | A job whose bot can't open Chrome, up to three times, with his pause, his Stop, two messages from him and one update or crash | `bots/stoppedJobs.ts` saves the job when `connect()` fails, tests Chrome and starts the bot. Stop in `app.ts` drops the job. TLC checked 31,006 states with two starts instead of three. The model starts a job for a bot that isn't working, as `mayStart` does. It leaves out several jobs at once and trusts the bot to check what already went through. If he pauses the bot after its last step and it then answers him without Chrome, the job gets one start that finds nothing left. | StopMeansStop, LimitedStarts, OneTurnAtATime, PausedStaysStill, FinishedStaysFinished, PromiseKept (liveness) |
| `voice/VoiceTask.tla` | His words and the bot's results on a live call, through voices that drop or go on hold: two things he says and two results | `calls/callMachine.logic.ts` hands his words to the bot once (`takeHandoffs`, `rescue`, `settleWords`), also when the voice dies, he puts the call on hold or he hangs up. A result waits while he talks, but no longer than the limit in `calls/floor.logic.ts` (`mayTell`), even when the talking never stops. A result that is cut off or that the voice never says goes back in the queue (`talkedOver`, `staysSilent`). A request is held until he is done (`sendWhenDone`) and goes out whole, also at hangup. A line Chitti gave the voice never counts as an answer to him; only the voice's own reply does (`voiceReplied`), and words such a line crossed go to the small model (`catchCrossedWords`), which the model leaves out. Words the voice calls an aside start nothing, but right after a request they go along with it. If the voice goes before the result is heard, also in the middle of it, the next voice says it (`askAgain`). TLC checked 19,031 states. It allows two cut or silent tries per call, and leaves out transcription errors, a wrong guess about who he is talking to, and the audio itself. | WordsReachTheBotOnce, NoWordsLost, RequestStaysWhole, ResultStaysInChat, ResultIsSpokenOrWaiting, OtherPeoplesWordsStartNothing, TalksOverHimOnlyAfterTheWait, ResultIsNeverStuck, SilentWithoutALine |
| `voice/VoiceDecision.tla` | One spoken yes with up to three send approvals | `calls/callMachine.logic.ts` takes a yes (`answersCue`) only for the single open card, only if the voice really asked its question, and only if he started talking after his device had played it to the end. A second card, a typed message, any other spoken words or closing the card drops the question. After a voice change it is asked again. TLC checked 672 states. It leaves out transcription errors and the account action after approval. | NoStaleYes |
| `voice/CallLife.tla` | One call from ringing to the end, with up to five tries at a voice, three drops and two restarts | `calls/callMachine.logic.ts` (`take`, `carryOn`, `lineOpened`, `lineRefused`, `lineClosed`, `hold`, `finish`, `resumedCall`) and the start of `app.ts`, which keeps a live call and turns a ringing one into a missed call. A late answer from an old try is closed (`waitingFor`). TLC checked 1,267 states. It leaves out what is said (`VoiceTask.tla`) and a second call. `calls/callMachine.logic.test.ts` runs 800 random calls through the real code with the same rules. | OneVoiceAtMost, AVoiceOnlyWhileTheLineIsOpen, HoldAndTheEndAreSilent, ACallEndsOnce, TheRecordMatchesTheCall, ARestartKeepsALiveCall, HeHearsAboutADroppedCallOnce, AMissedCallBecomesOneText, NoCallRingsForever, NoCallWaitsForever, NoSilentLineForever |
| `voice/VoiceJobs.tla` | Two jobs on one call that he asks for, changes once or calls off, with one restart | `calls/callMachine.logic.ts` (`startJobs`, `dropOutdated`, `stopJobs`, `workChanged`, `watchJobs`, `resumedCall`) and `calls/jobs.logic.ts`. `calls/calls.ts` sends the stop and reports what runs (`activity`). A stop nobody confirms goes to the manager. TLC checked 4,667 states. The model trusts the manager to check a report against his latest words, and leaves out how a name is matched to a job and a job to its helper: `calls/jobs.logic.test.ts` and `calls/callJobs.test.ts` check that only a certain match is stopped directly. A test shows that a stop never answers a card. | NothingWrongIsSaid, OnlyWhatHeCalledOffStops, StoppedMeansStopped, AStopIsAnswered, WhatIsReadyIsSaid (the last two are liveness) |
| `screen/ViewerStream.tla` | A phone and web viewer, two tabs, a queued input, the newest waiting picture, and a card about one tab while other jobs use the second (3,200 states) | `screen/browserStream.ts` checks the sender, lease and page connection. `http/server.ts` replaces a waiting picture until the socket drains or the viewer acknowledges receipt. A card's picture shows its own tab or one he picked, and says when that tab is closed. |
| `screen/TakeOver.tla` | One screen, two callers, his takeover, one `need_you` card, Stop and a restart | `leases/leases.ts` (`waitForScreen`) makes a call wait for the screen and cuts it off when he takes over. `screen/screenTools.ts` (`guard`) tells the call what happened. `harness/screenMcp.ts` (`act`) sends a call to the runtime only while the bot holds the screen, and cancels one he cuts off. `screen.take`, `screen.give` and `turn.stop` are in `commands/commands.logic.ts`, and startup in `app.ts` keeps his hold. TLC checked 1,709 states. The Mac has one caller at a time. In one bot's Chrome two workers can act in different tabs at once, so read the model there as one bot. It leaves out the 10 minutes before an unwatched screen goes back, meeting notes, and what a cut-off call had already done on the page. | StaysStillWhileYouDrive, OneAtATime, CutCallHearsOnce, OneAnswer, SameTurn, ClosingKeepsTheCard, RestartKeepsHisScreen, CutCallReturns |
| `card/` | `CardLife` follows one card from posted to closed. `CardGroup` follows a group from review to Allow all or Deny all. | `cards/ledger.ts` for posting, routing, closing and restart, `commands/commands.logic.ts` for answering, typing, Stop and Take over, `cards/cards.ts` for tool waiters, and `connections/gatewayTools.ts` for the draft re-read between Approve and dispatch. Stable notification retry IDs for stage 3 are enabled only in `CardLife.cfg`. `runManager()` keeps an accepted answer out of the queue when a manager fails. A backup can take an answer the first manager never accepted. A manager that fails after acceptance ends the turn and posts an error. `CardLife.cfg` and `CardLife-stages-1-2.cfg` each check 22,264 states. `tellManager()` gives a queued answer to a turn that is already running (`RunningTurnHearsAnswer`). The entry stays queued until that turn completes, with the sessions that read it, so an update or a crash doesn't deliver it again (`bot/Delivery.tla`). After a failed turn the answer to a question is delivered again, and a yes to an action is not. Call history eviction leaves a queued answer with the manager. `CardGroup` models `approvalGroup.logic.ts` and the `card.answerGroup` command's eligibility check, one commit and per-card routing. `approvalGroupView.logic.ts` keeps the set of shown IDs stable while decisions come in. | NoDeadCards, SendsOnlyWhatYouSaw, SendsOnlyOnApproval, OnlyNewestCopyAsks, OneCloseEvent, WaiterIsReal, AnswerReachesWaiter, HandlesAnswerOnce, RetryReleasesTurn, ExhaustedRetriesAreReported, DistinctActionsStayOpen, AmbiguousReplyKeepsChoices, TypedAnswerCloses, NoFalseFailure, InFlightAnswerIsDurable, HeldCardStaysOpen, LegacyClientClearsCard, ClosedAlertIsRetried, PermissionRevokedCloses. `CardGroup`: AllowAllOnlyWhatHeSaw, OneGroupPerAnswer, ChangedItemDropsOut, OnlySimilarGrouped, NoGroupAnswerFromNotificationOrVoice, OneCloseEvent, EachWaiterHearsOnce, SendsOnlyOnApproval |
| `card/ApprovalExecution.tla` | One approval, dispatch and receipt | `cards/execution.ts` checks the digest and expiry before dispatch. `events/eventLog.ts` records the claim and result. `connections/gatewayTools.ts` joins concurrent retries and reads the saved result for the same request ID. For a login picker, `commands/commands.logic.ts` accepts Once or Always with a choice from the open card, and only Once for a saved card. `logins/loginTools.ts` and `logins/cardTools.ts` check the page and the choice again and block a second prompt after a refusal until a new message. `typeInBox` in `logins/loginTools.ts` types what he entered in a private box, or the emailed code `logins/emailedCode.ts` found for that page while the box waited, whichever comes first, once, and only from that open card. Taking over closes an open picker or box and ends the run that would type. The model combines account and form checks and leaves out vault contents, timeouts and later verification steps. TLC checks 548 states. | LoginRequiresPrivateChoice, SavedCardAskedEveryTime, BoxTypesOnlyHisOrThePagesOwnCode, TakeOverClosesPicker, NothingTypedAfterTakeOver, NoRepeatAfterDecline, RevokedRetryWithholdsReceipt, OnlyApprovedPayloadRuns, NoExpiredActionRuns, AtMostOneDispatch, RetryReturnsSavedReceipt |
| `card/CodeStep.tla` | One application whose page mails a code after Submit, from his yes to the code that works | `judge()` in `logins/emailedCode.logic.ts` takes the newest unused mail, however long the page is open. `fillEmailedCode` in `logins/loginTools.ts` tells the bot once a form to get another code and leaves one repeat in `sendsAgain`. `sentAgain()` in `approvals/approvals.ts` uses it for the same submission, so his one yes covers it. It leaves out other senders, several forms and a changed answer, which `approvals.test.ts` and `emailedCode.logic.test.ts` check. |
| `card/CodeBox.tla` | One private box that waits while the bot does other work, from the moment `sign_in` returns to the bot hearing how it ended | `keepBox`, `typeWhenFound`, `typeInBox` and `closeLeftBoxes` in `logins/loginTools.ts`, and `closeCard` with `said` in `cards/ledger.ts`, which closes the card and queues the bot's message in one commit. It covers the mail coming at any time, him typing first, Not now, Take over and two restarts. TLC checked 42 states. It leaves out Take over in the moment Chitti types: `check` stops the typing, and the box closes as not sent. It also leaves out the 24-hour limit on looking for mail and the delivery of the queued message, which `bot/Delivery.tla` checks. | TypedOnce, TheBotHearsOnce, NoTypingWhileHeHolds, HeldBoxStaysOpen, NoDeadBox, AMailedCodeEndsTheWait (liveness) |
| `card/ApprovedCall.tla` | One tool call that asked him, from its card to what the bot hears | `askApproval` in `cards/cards.ts` keeps the call and posts the card. `cards/approvedCalls.ts` settles it on his answer, at its deadline and after a restart. `claimApproval` in `cards/execution.ts` checks the digest, deadline and receipt. The model covers two restarts, Stop, a changed value and an answer at any of those points. TLC checks 389 states. It leaves out a value that changes between the claim and the act, a crash between queueing the result and dropping the kept call, Take over, and `quiet` calls. `CardLife` still follows approvals that wait inside a Codex step. | RunsAtMostOnce, OnlyYourYesRuns, NothingRunsLateOrChanged, OpenCardKeepsItsCall, RestartKeepsTheCard, EveryRequestEnds, NothingRanIsTrue |
| `card/EmailEdit.tla` | One email approval for a saved draft that he edits on its card, with a notification, an older app, one restart and a change made elsewhere | `card.editing` and `card.answer` in `commands/commands.logic.ts`, and `withHisEdit()` and `sentArgs()` in `connections/gatewayTools.ts`, which update the draft, read it back and compare before the send. TLC checks 169 states. The last read and the send are one step. It leaves out address checks, several emails on one card and emails the bot sends in a browser. | SendsWhatHePressed, SendsOnce, OnlyHisYesSends, NoticeSendsOnlyWhatItShowed, ChangedDraftSendsNothing, NoticeWaitsWhileHeEdits |
| `card/RunApproval.tla` | What decides one action: his rules, what started the run, and his own request | `Says` is `decide()` in `packages/core/src/rules.logic.ts`, and `RequestCounts` is its `hisRequestCounts` with `HIS_REQUEST_COVERS`. `Check` and `Dispatch` are `check()`, `again()` and `letThrough()` in `approvals/permissions.ts`, with `find()` and `requestSpent()` in `approvals/hisRequest.ts`. `Answer` is `card.answer`, which decides again before the action runs. `ChangeRule` is `rule.save`, `rule.remove` and `change_rule` in `approvals/ruleTool.ts`, where `loosens()` holds a bot's looser change for his yes. TLC checks 3,108,248 states for two actions that one message and one rule can cover, with one new message from him and one rule change at any point. Both actions go to the same person or place; a message that names two people is two such cases side by side, split by `approvals/sameTarget.logic.ts`. The model leaves out conditions judged by the small model, a wrong yes from it, places, provider failures and two rules at once. `rules.logic.test.ts` and `movedRules.test.ts` cover those rules, and `scripts/e2e/his-request.ts` checks the real small model. | PaymentsAlwaysAsk, NeverStaysNever, AsksStaysAsks, AloneItAsks, RequestOnlyFromHisChat, OneRequestOneAction, RequestStillStands, OnlyHeLoosens |
| `signals/` | an email or phone notification waking a bot | `signals/signals.ts` (receive, plan, deliver hands the runner a signal turn; `text()` takes what waits, `putBack()` returns it after a failed try, `done()` ends it; re-plans on `turn.ended`, `bot.resumed` and `signals.returned`; the startup plan), `runManager` in `bots/runner.ts` (it opens the browser, asks for text, and only then starts the turn; a failed try puts back and the retry asks again after its own waits), `signals/gmail.ts`, and `signal.matched`, `signals.ran`, `signals.returned`, `signals.discarded`, `routine.updated`, `bot.updated`, `rule.saved` and `turn.ended` in `state.logic.ts`, and the restart in `openRoutineHistory()` (`routines/history.ts`) and `createChitti()`: a signal turn's open run ends skipped and its waiting causes are discarded, and a turn he started resumes. When he writes during a signal call, `drain()` stops it (`stepAside`), puts back what it had, answers him in the chat's own session and then resumes the run in the routine's session. One bot with Cap = 1 turn per hour, room for 1 pending signal and a seen cache of 1 id; old mail, a new mail, a notification two routines want, and an unmatched one; phone retries and Gmail overlap repeat signals at any time; one failed model call, one pause (while idle, while a retry waits, or cutting off a model call the harness hasn't taken yet), one message from him (starting a turn, or stopping a signal call or its retry until he has his answer), restarts at any time; he can take away access, set a read rule to Ask or Never, or edit a watch. `Signals.cfg` checks the safety rules over 578,719 states; `Signals-live.cfg` checks the liveness rule on a narrower run (no edit, no read-rule change, no message from him: 11,380 states), because its graph over every state doesn't fit on this Mac's disk; `Signals-chart.cfg` draws a smaller run and checks no rules | NoDoubleWake, MatchedSignalReachesBot, NoWakeStorm, QuietMeansNoMessage, UnmatchedNeverStored, OldMailNeverFires, EveryRoutineHears, EditDropsOldMatches, RevokedNeverDelivers, NeverReadsWhenRuleSaysNever, PausedNeverConsumes, QuietLeavesNoLabel, OneModelCallPerBot, InterruptedReturns, HeGetsAnAnswer, MatchedSignalIsHeard (liveness; the runner's asking is strongly fair, the rest weakly) |
| `routines/TimedRuns.tla` | Timed checks and Run now | `scheduler/requests.logic.ts` and `app.ts` commit the request and queue entry together. `scheduler/scheduler.ts` rebuilds the next slot from timed requests, starts, schedule changes and resumes. A webhook leaves the slot due. TLC checked 150 states for one routine, three slots and two changes. A restart ends active work and preserves the queue. The model treats dequeue and start as one step. It omits failures between those writes, calendar arithmetic, subscription retries and signal delivery. | SingleRequest, NoStaleRequest, DueAfterReplay |
| `routines/SetAside.tla` | A timed run in its own session when he writes | `drain()`, `stepAside()`, `hasOpenRun()`, `stop()` and the set-aside branch of `runManager()` in `bots/runner.ts`, and the restart in `routines/history.ts` and `app.ts`. TLC checked 458 states with two messages from him, one helper, one stop and one restart. It leaves out logins, a Take over that keeps the run in place, card answers and what the model does on the resume. | RunEndsOnce, EndedRunLeavesNothing, SetAsideRunIsKept, HeGoesFirst, HeIsAnswered, EveryRunEnds (the last two are liveness) |
| `signals/WebhookRuns.tla` | GitHub setup and one signed delivery through the routine queue | `routines/webhookRoutines.ts` commits the setup job before it calls GitHub, inside the approved call that `ApprovedCall` follows. It recovers by exact callback URL, waits through an empty list, and reconciles a conflicting 422. `signals/webhooks.ts` and `signals.logic.ts` accept a signed delivery as soon as the remote hook exists. The model also covers a repeated delivery, a bad signature, failure, Stop, a pause and restart. TLC checked 2,580 states. See the [webhook model and counterexamples](signals/webhook-proof.md). | UnsignedNeverQueued, DeliveryRunsOnce, OneFailureNotice, StopStaysQuiet, ApprovedSetupIsDurable, StaleListDoesNotRepost, AtMostOneHook, ExistingHookHasRoutine, AcceptedDeliveryIsQueuedOrRun |
| `handoff/Handoff.tla` | One bot asks another | `handoff/handoffTools.ts` commits each question or answer with its queue entry. `bots/runner.ts` drains the queue. `followUpHandoffs` skips unread questions and nudges once before closing. `app.ts` checks idle bots after startup. TLC checked 4,340 states. `Handoff-chart.cfg` groups states for drawing only. | NoStuckQuestion, BotCanStillAsk, AnswerReachesAsker, ReminderGetsATurn, ReminderAfterQuestion |
| `handoff/Inbox.tla` | Two editors and one message between bots | `packages/core/src/handoffs.logic.ts`, `commands/commands.logic.ts` and `packages/core/src/state.logic.ts` bind grants and queued work to the original bots. `handoff/handoffTools.ts` rechecks access after `plugins/plugins.ts` asks for approval. TLC checked 1,008 states. The model allows one replacement per bot and omits thread handoffs, quoted text and reminder timing. | OnlyReviewedGrant, SendChecksCurrentInbox, DeletedPairsLeaveNoMail, NotesNeedNoAnswer, RequestedReplyStillAllowed |
| `reconnect/OutboundChat.tla` | Two pending chat sends after a page reload, with up to two dropped connections | `sync()` in `apps/web/src/features/chat/delivery.ts` checks the user, device, ledger and bot, then sends every pending message again with its original ID. `commit()` in `events/eventLog.ts` runs an ID once and answers a repeat from the saved receipt. TLC checked 584 states. It omits private messages, a second tab, persistence of unsent edits and a voice recording that is still uploading, which joins this path with its one ID once its words are back. | RunsOnce, NothingLost, OnlyHisSessionSends, KeepNewDraft |
| `reconnect/` | an app away, back, caught up, live, and one chat loaded when he opens it | the `hello` and `chat` cases in `http/server.ts` (catchup, snapshot with summaries, then live events), `summaryState()`, `firstAnswer()`, `chatAnswer()` and `compactCatchup()` in `packages/core/src/sync.logic.ts`, and the `catchup`, `snapshot`, `chat` and `event` cases and `askChat` in `packages/core/src/client.ts`. A chat request rides the socket behind every event already sent, so the reply is the bot's state at that point. The model's events are numbered, so a catch-up that drops older step lists looks the same as one that sends them. The notice sync owns the former reconnect alert rules. `Reconnect-chart.cfg` draws the chart with up to 2 events and a `VIEW` and checks no rules. The full check covers 66,246 states | ShowsLiveStateOnOpen, NothingLost, NoEventTwice, OpenChatLoads |
| `phone/PhoneApps.tla` | One bot using the apps on his phone, up to three times and four requests, with Stop on the phone or anywhere else and a connection that drops | `execute()`, `pull()`, `next()` and `stillWanted()` in `phone/phone.ts`, and `ChittiPhone.kt` (`pullNow`, `stopWhenCalledOff`) and `PhoneUse.kt` (`begin`, `callOff`, `pressed`, `finished`) on Android. TLC checked 3,953 states. It leaves out a second bot (the lease refuses it), the assistant sheet, his voice, a restart of the app or of Chitti, and the one step that is already under way when Stop arrives. | StoppedStaysStopped, AskingAgainWorks, StopReachesThePhone, ThePhoneIsHisAgain (the last two are liveness) |
| `notice/PhoneNotices.tla` | one bot's news, a chat open on another device, and the notification on his phone | `noticesOf()` and `chatSeen()` in `packages/core/src`, `createNotices()` in `push/notices.ts`, `startPush()` in `push/push.ts`, and `NoticeTray.kt`, `ChittiNoticeWorker.kt` and `showOffline()` on Android. Two pieces of news. Every answer the Mac gives can reach the phone late, twice or never. Counting an open chat as read is assumed to take less than the four-second wait. TLC checks 90,574 states. | OneSoundPerNews, SwipedStaysAway, ReadWhileOpenStaysQuiet, PhoneMatchesMac |
| `notice/AccountReconnect.tla` | a reconnect card across health checks, bots asking for one and restarts | `recordHealth()` and `reconnectPosts()` in `connections/health.ts`, `connect_app` in `connections/connectApp.ts` and `removeAccount()` in `connections/view.ts`. One account with an eligible bot. A bot without access that asks gets the card in its own chat, and a bot whose account has a working twin with the same address gets no card. A twin that starts working closes the card. The model leaves both out. Each health update and its card changes share one transaction. The model tracks the current outage and leaves delivery to `PhoneNotices`. TLC checks 13 states. | OneNoticePerOutage, OneOpenCard, CardClosesWithAccount, SignInHasCardHistory |
| `notice/AccountReplacement.tla` | Hosted sign-in while reconnecting or removing an account | `addAccount()`, `monitorAccountSignIns()` and `removeAccount()` in `connections/view.ts`. Pending sign-ins survive restart. The model combines removing the previous account and assigning the alias after the replacement is active. Composio may stop listing the account at any point. It leaves out provider retry timing. TLC checks 11 states. | KeepsOldUntilActive, ReconnectKeepsGrant, RemovedSignInCannotRestoreGrant |

Each model has a TLA+ module and a TLC configuration. For published charts the folder also holds the labels, Mermaid diagram and TLC report. Server paths start at `apps/server/src/` unless a row names the repository path.

The bot model counts each message and report once. During a manager call the model counts the report as heard, although its ID stays in the queue. An abort makes it pending again. So does a restart, unless the bot had read it: then the turn goes on from there. Stop discards it. `BotAtWork.cfg` checks 51,418 states. `BotAtWork-chart.cfg` merges counts to draw the chart and checks no rules.

The reconnect model leaves out multiple cards and bots, streaming text, captions and reconnect timers. A quiet line, a route change or a session about to expire opens the next socket before the old one closes (`client.ts`), and the new one follows the same hello path with the current cursor. `PhoneNotices` checks what the phone shows after it asks the Mac.

[`DevicePairing`](pairing/DevicePairing.tla) checks a code as it becomes a pending request, then expires, is denied on the Mac, is cancelled on the phone, or unlocks signed sign-in. TLC checks 12 states. `requestNative()`, `cancelNative()` and `decideNative()` in `devices/deviceStore.ts` make the SQLite changes atomically. `nativeDeviceAuth.ts` can issue a challenge or session only after the key moves into the trusted table. The model follows one Android code and one phone. It leaves out cryptography, ingress authentication, polling and rate limits. The HTTP tests cover the pending access boundary, trusted approval, code reuse, denial, cancel, and expiry.

| Rule | Edit in a scratch copy of `DevicePairing.tla` |
| --- | --- |
| CodeWorksOnce | Let `Redeem` run again while pending. |
| OnlyApprovedPhonesSignIn | Let `SignIn` run while pending. |
| PendingHasNoTrustedKey | Set `keyStored` during `Redeem`. |
| ClosedRequestHasNoTrustedKey | Set `keyStored` during `Deny`. |
| ExpiredRequestNotApproved | Let `Approve` run after `Expire`. |

The signals model leaves out several bots and routines (each bot has its own pending list, so they don't interact), Gmail paging (a check reads every page before it moves the cursor; a test covers it), matching on the full text before Chitti clips and hides it (a test covers it), the 20-second batch window as a time (the timer stands for it), Gmail errors (a failed check doesn't move the cursor, so the next one sees the same mail), pausing or removing a routine (drops its waiting signals on purpose), and a pause after the harness took a call (the resumed session has it). It treats taking the signals and sending them to the model as one step, because `text()` and the harness call run in the same synchronous stretch, and it allows only one failed model call (a failure on every try puts the signals back but keeps the run counted, so the hourly cap bounds them; a test covers it). The bug paths are replayed as tests in `apps/server/src/signals/signals.test.ts` and `signalTurn.test.ts` (the runner's retries and waits), named after their rules.

Not covered: Stop on an otherwise idle call or handoff, delivery order across workers and the two-minute report timer, idle compaction, calls, timing, a coding thread as the asker of a handoff (`ask_cto`, #112).

Other model limits:

- The bot model treats all logins as one switch, and a turn that moves to the next login without waiting as no change (`LoginSwitch.tla` covers the switch). Its queue items are his messages and plain reports. Routine requests, routine-linked reports (dropped at restart and by `drain()` when their run is gone, both on purpose), answer retries and deferred signal turns belong to `Signals`, `WebhookRuns` and `CardLife`.
- `CardLife` separates the decision from the Gmail draft re-read. Chitti compares the draft's raw MIME before dispatching a send by draft ID. The model combines that final read and dispatch into one action. Composio's send tool cannot bind the draft to a version, so edits between the final read and provider dispatch are outside the model. `ApprovalExecution` checks the common gate with two possible payloads. Revocation blocks dispatch and receipt replay. A write already in flight can still leave a receipt. The account gateway tests also cover withholding the original response after access changes. The model leaves out provider-specific reconciliation, credentials and transport. A crash after dispatch but before the result is saved leaves a claim that prevents another dispatch. `boundApproval.test.ts` drives a changed amount, elapsed expiry, repeated answers, concurrent retries and saved receipts across restart through HTTP.
- `PhoneNotices` uses one Mac, one bot and one phone. `NoticeTrayTest.kt` covers another Mac's ledger, several bots in a minute, answers from the notification and late rings. The core and push tests cover which news is loud, the hourly reminder, failures, Stop and restarts of the Mac.
- Assistant context from #176 reads the current bots and returns a preview with suggestions. The approval command still uses the card ledger and source checks.
- The Notifications switch and a bot's Tell me when it finishes only change whether news is loud (`loudAt`). No model has them. The core and push tests cover both.

`CardGroup` checks 82,222 states. It includes submits on one site next to another site, a delete, a payment and a Mac app prompt that stay outside the group. The model checks one bot, three similar approvals, one excluded card and one possible replacement. The third similar approval can already be open when the chat renders or arrive later. The group can shrink to one eligible item and still close it. The model uses a limit of two to exercise requests that exceed the cap or cross group boundaries. The app caps each group at ten. The waiter check counts each durable queue entry and treats the tool promise's receipt of a close as part of the same step. The model assumes chat sends the rendered IDs and the command names its actual source. It treats the IDs as a set and leaves out repeated presses and storage failures. `CardLife` follows queue delivery after the commit. The chart uses a smaller run with a `VIEW` and checks no rules. See the [group chart](card/group-chart.mmd) and [TLC report](card/group-report.md).

## Breaking the email edit rules

| Rule | Edit in a scratch copy of `card/EmailEdit.tla` |
| --- | --- |
| SendsWhatHePressed, ChangedDraftSendsNothing | In `ReadBackAndSend`, replace `draft = yes` with `TRUE` |
| SendsOnce | Let `ReadBackAndSend` leave `run` at `"send"` |
| OnlyHisYesSends | Drop `card = "answered"` from `Claim`, and in `ReadBackAndSend` test `draft # "other"` instead of `draft = yes`. Either guard alone still holds the rule. |
| NoticeSendsOnlyWhatItShowed | In `SendFromNotice`, answer with `page` |
| NoticeWaitsWhileHeEdits | Drop `~editing` from `SendFromNotice` |

## Breaking the set-aside run rules

| Rule | Edit in a scratch copy of `routines/SetAside.tla` |
| --- | --- |
| SetAsideRunIsKept | Stepping aside drops the run: `parked' = FALSE` in `StepAside` |
| HeGoesFirst | A run resumes while his message waits: drop `inbox = 0` from `RunResumes` |
| EndedRunLeavesNothing | A run ends while its helper works: drop `~HeldOpen` from `RunEnds` |
| HeIsAnswered | A run never steps aside: `inbox > 9` in `StepAside` |

## Breaking the timed routine rules

| Rule | Edit in a scratch copy of `routines/TimedRuns.tla` |
| --- | --- |
| SingleRequest | In `Request`, replace the empty queue and idle checks with `Len(queue) < 2`. |
| NoStaleRequest | In `PauseOrReschedule`, keep the old queue. |
| DueAfterReplay | In `Webhook`, set the anchor to the current slot and keep the other variables unchanged. |

## Breaking the worker rules

In a copy of `bot/LoginSwitch.tla`, let `Start` set `knows' = FALSE` to break `ActsOnce`. Let `CutOff` clear `seen` for both logins to break `OnlyTheSpentLoginIsSkipped`. Let `Wait` run while one login is ready to break `SilentWhileOneHasRoom`. Require `~timer` in `Start` to break `RequestIsAnswered`.

In a copy of `bot/WorkerClaims.tla`, remove the check against the other worker's claims in `Assign` to break `OneOwner`. Keep claims unchanged in `EndWork` to break `FinishedReleases`. Remove the guard `w \in stopping \/ attempt[w] = revision[w]` in `EndWork` to break `OnlyCurrentRevisionReports`. Assign a worker, correct the job, then let the first attempt finish. Keep `managerClaims` unchanged in `Assign`, or remove the `managerClaims` guard from `HelperClaims`, to break `ManagerSharesNothing`.

## Breaking the safe restart rules

| Rule | Edit in a scratch copy of `bot/SafeRestart.tla` |
| --- | --- |
| ActsOnce | A bot that was cut off carries on without checking: `checks' = Each(FALSE)` in `Starts` |
| ReadyMeansStill | Drop `Running = {}` from `SaysReady`, or `fresh` from `InTheWay` |
| NothingStartsWhileStopping | Drop `server = "stopping"` from `Holding` |
| CarriesOnKnowing | Save every bot, also one whose call was cut: `kept' = TRUE` in `Stopped` |
| HeKeepsWorkingBots | Drop `~InTheWay` from `Holding` |
| HeldCallMovesOn, JobFinishes | Let a held call go only while a deploy asks: add `asking` to `LetGo` |

The other models follow the same restart. In `card/CardLife.tla`, a kept card without a bot that asks again (`live' = FALSE` in `ChittiRestarts`) breaks `NoDeadCards`, `WaiterIsReal` and `AnswerReachesWaiter`. In `bot/BotAtWork.tla`, `queue` in place of `q` in the last branch of `ChittiCarriesOn` breaks `FinishedWorkReports`. In `bot/WorkerReports.tla`, `manager' = "resume"` in `CarryOn` breaks `OneResume`. In `routines/SetAside.tla`, ending the run in `ChittiCarriesOn` breaks `RunEndsOnce` and `EndedRunLeavesNothing`.

## Breaking the phone apps rules

| Rule | Edit in a scratch copy of `phone/PhoneApps.tla` |
| --- | --- |
| StoppedStaysStopped | In `PhoneTakes`, keep `stop` only while `phone # "resting"`. |
| AskingAgainWorks | In `PhoneTakes`, set `stop' = stop`. |
| StopReachesThePhone, ThePhoneIsHisAgain | Drop `WF_vars(PhoneHearsItIsOver)` from `Spec`. |

## Breaking the waiting box rules

In a copy of `card/CodeBox.tla`:

- Let `Close` always add one to `told` to break `TheBotHearsOnce`.
- Drop `Close` from `TypingEnds`, and leave the card, box and `told` unchanged, to break `TypedOnce`.
- Drop `~held` from `Starts` to break `NoTypingWhileHeHolds`.
- Drop `~held` from `ChittiStarts` to break `HeldBoxStaysOpen`. `closeLeftBoxes` had this bug until 23 Dec 2026.
- Leave the card and box unchanged in `ChittiStarts` to break `NoDeadBox` and `AMailedCodeEndsTheWait`.

## Breaking the delivery rules

| Rule | Edit in a scratch copy of `bot/Delivery.tla` |
| --- | --- |
| ReadOnce | The receipt lives in memory only, as before 23 Dec 2026: `marked' = [s \in Sessions |-> FALSE]` in `GoesOn` |
| ReadOnce | Claude keeps the unread message when a call is refused and reads it before it ends: raise `reads[session]` by one in `EndsBetweenCalls` when `handed` |
| OnlyStopReadsAsStop | A message cuts the call in hand, as before 23 Dec 2026: `call' = "none"` and `told' = (told \/ call # "none")` in `HandOver` |
| NothingLost, MessageIsRead | A turn that ends forgets the message: `queued' = FALSE` in `TurnEnds`, without `~handed` |

On 23 December 2026 the first update that stopped a busy bot at a safe point broke `ReadOnce` and `OnlyStopReadsAsStop` in production. `MessageComes`, `HandOver` and a read, then an update and `GoesOn`, handed the bot an answer it had used 40 minutes earlier, and Claude cancelled the call in hand with words that said he had stopped it. `bots/delivery.behavior.test.ts` replays that order and every other way a message reaches a busy bot.

## Breaking the stopped job rules

| Rule | Edit in a scratch copy of `bot/StoppedJob.tla` |
| --- | --- |
| StopMeansStop | Keep the job in `YouPressStop`: `saved' = saved` |
| LimitedStarts | Drop `starts < MaxStarts` from `ChittiStartsJob` |
| OneTurnAtATime | Drop `turn = "none"` from `Idle` |
| PausedStaysStill | Drop `~paused` from `Idle` |
| FinishedStaysFinished | Keep the job in `TurnEnds`: `saved' = saved` |
| PromiseKept | Leave a cut-off job as it was in `YouPause`: `saved' = saved` |

## Breaking the delivery and access rules

| Model | Rule | Edit in a scratch copy |
| --- | --- | --- |
| WorkerClaims | StopTheShownAssignment | Remove the revision check from `StopShown`, or clear every worker's questions there. |
| WorkerClaims | StoppedWorkerCannotAsk | Let `PostQuestion` include withdrawn workers. |
| WorkerClaims | ReviewMatchesAssignment | Remove the revision check from `PostQuestion`. |
| WorkerReports | PendingReportSurvives | Keep the held copy in `Flush`, delete the queued copy in `Begin`, or retire an unacknowledged steer in `End`. Test each change separately. |
| WorkerReports | StoppedReportsStayStopped | Keep the queued report in `Stop`. |
| WorkerReports | OneResume | Allow the generic resume in `Restart` while a report is unconfirmed. |
| WorkerReports | ReadReportHasATurn | Leave `queue` unchanged in `NoBackup`. |
| WorkerReports | CorrectionSurvivesLimit | Leave `copies` unchanged in `NoBackup`, or increment `copies` unconditionally in `Retain`. |
| Inbox | OnlyReviewedGrant | Compare only the policy in `Save`. |
| Inbox | SendChecksCurrentInbox | Skip the comparison with `offer` in `Deliver`. |
| Inbox | DeletedPairsLeaveNoMail | Keep the queue in `Replace`. |
| Inbox | NotesNeedNoAnswer | Let `Reply` accept notes. |
| Inbox | RequestedReplyStillAllowed | Require the inbox to remain open in `Reply`. |
| OutboundChat | RunsOnce | Drop `~Answered(m)` from `Run`. |
| OutboundChat | NothingLost | Remove the row in `Receipt` whatever the answer was. |
| OutboundChat | OnlyHisSessionSends | Keep `rows` for every scope in `Connect`. |
| OutboundChat | KeepNewDraft | Clear the current draft in `Cut`. |

## Browser and screen limits

The viewer model treats each tab as a distinct picture and a change of controller as a handoff. It leaves out JPEG decoding, the number of frames in transit, legacy clients without tab IDs and the disconnect timer. Chrome tests cover frame delivery and the handoff delay.

## Breaking the viewer rules

| Rule | Edit in a scratch copy |
| --- | --- |
| OnlyCurrentViewerAndTab | Remove the tab comparison in `ViewerStream.Apply`. |
| DrainSendsNewest | In `ViewerStream.Buffer`, keep the first pending picture instead of replacing it. |
| TheCardShowsItsOwnTab | In `ViewerStream.Poll`, end with `ELSE front` instead of looking for tab "A". |

## Breaking the takeover rules

| Rule | Edit in a scratch copy of `TakeOver.tla` |
| --- | --- |
| StaysStillWhileYouDrive | Leave the call `"running"` in `Take`. |
| OneAtATime | Let `Run` start whenever `holder # You`. |
| CutCallHearsOnce | Leave `told` unchanged in `Hear`. |
| OneAnswer | Leave `card` open in `Give` while `answers` goes up. |
| SameTurn | Set bot 1's turn to `"stopped"` in `Give`. |
| ClosingKeepsTheCard | Remove `~closed` from `Give`. |
| RestartKeepsHisScreen | Set `holder' = Free` in `Restart`, as startup did until 21 Dec 2026. |
| CutCallReturns | Let `Hear` run only after the first takeover (`hands = 1`). |

## Check a model

`./check-all.sh` runs every checking config below and prints one line per run. It skips a model whose files already passed (`FRESH=1` runs them all). To run one, load the `statechart` skill first. Then, from the flow's folder, with a new `--out` folder:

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
~/.claude/skills/statechart/scripts/statechart PhoneNotices.tla --config PhoneNotices.cfg --view view.ts --out /tmp/notice-check
~/.claude/skills/statechart/scripts/statechart PhoneNotices.tla --config PhoneNotices-chart.cfg --view view.ts --out /tmp/notice-chart
```

## Prove a rule can still fail

After a model change, apply the relevant edits below in scratch copies and check that each named rule breaks. To check that nothing gets lost, count it: every item made must be heard, still waiting, or dropped by an action that drops on purpose (only Stop, which `OnlyStopDrops` checks). Never write a "lost" flag by hand, and never excuse a loss because the manager happens to be running.

| Rule | Edit in a scratch copy | Must break |
| --- | --- | --- |
| NoStaleYes | In `SaysYes`, let `settles` accept any `stage` but "none". Or in `Ask`, set `cue' = id` with another card open. Or keep `cue` and `stage` in `Show`. | NoStaleYes |
| WordsReachTheBotOnce | Use `Pass(Said)` in `HandOffRuns`. | WordsReachTheBotOnce |
| NoWordsLost | Set `keeping' = FALSE` in `LineGoes`. | NoWordsLost |
| ResultStaysInChat | Add to `inChat` only while `live` in `Reply`. | ResultStaysInChat |
| ResultIsSpokenOrWaiting | Set `queue' = queue` in `LineGoes`. | ResultIsSpokenOrWaiting |
| WaitForPause | Leave `playing` unchanged in `CallerStarts`. | WaitForPause |
| SilentWithoutALine | Leave `playing` unchanged in `LineGoes`. | SilentWithoutALine |
| RevokedRetryWithholdsReceipt | Return the account receipt unconditionally in `Retry`. | RevokedRetryWithholdsReceipt |
| AnswerReachesWaiter | `RunningTurnHearsAnswer` takes the answer out of the queue at once: `queued' = FALSE` | AnswerReachesWaiter, InFlightAnswerIsDurable |
| HandlesAnswerOnce | `RunningTurnFails` counts the answer as told and still keeps it queued: `UNCHANGED queued /\ told' = told + 1` | HandlesAnswerOnce, AnswerReachesWaiter |
| MessagesArrive | `ChittiRestarts` forgets the queue: `q == IF held > 0 THEN <<Reports(held)>> ELSE <<>>` | MessagesArrive |
| MessagesArrive | `Deliver` empties the queue when it steers: `queue' = <<>>` in its ELSE branch | MessagesArrive |
| FinishedWorkReports | Set `Recovered == queue` or omit `InFlight` from the report count dropped by Stop. | FinishedWorkReports |
| FinishedWorkReports | `held' = held` in `WorkerFinishedAnyway` | FinishedWorkReports |
| FinishedWorkReports | `YouResume` drops held reports behind a queue: `LET q == queue` | FinishedWorkReports |
| FinishedWorkReports | `WorkerReports` loses the report: `UNCHANGED <<manager, queue, heard, turnItem, waitTimer>>` instead of `Deliver(Rep)` | FinishedWorkReports |
| OnlyStopDrops | Set `dropped' = Plus(dropped, Msg)` in `ChittiRestarts` and remove `dropped` from its `UNCHANGED` list. | OnlyStopDrops |
| ManagerHearsAboutCutOffWork | `Told(c) == c` | ManagerHearsAboutCutOffWork |
| StopMeansStop | `resumes == Busy` in `ChittiRestarts` | StopMeansStop |
| StaysStillWhilePaused | `Deliver` starts a paused bot: `IF manager = "abort"` in place of `IF paused \/ manager = "abort"` | StaysStillWhilePaused |
| StaysStillWhilePaused | `YouPause` leaves the worker running: `worker' = worker` | StaysStillWhilePaused |
| WaitsOnlyForTheReset | `ChittiRestarts` doesn't arm the timer for a queue it can't run yet, as if startup skipped `pickUp()`: `waitTimer' = FALSE` in its last branch | WaitsOnlyForTheReset |
| WaitsOnlyForTheReset | `TimerFires` doesn't drain: `IF FALSE` in place of its `IF manager = "none" ...` | WaitsOnlyForTheReset |
| WaitsOnlyForTheReset | `YouResume` doesn't arm the timer when no manager can be picked: `waitTimer' = waitTimer` | WaitsOnlyForTheReset |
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
| MatchedSignalIsHeard | Resuming doesn't plan delivery again: `timer' = timer` in `YouResume` (`Signals-live.cfg`) | MatchedSignalIsHeard |
| NoWakeStorm | `Deliver` ignores the hourly cap: drop `runs < Cap` | NoWakeStorm |
| NoWakeStorm | A failed try that is retried still counts its run: `runs' = runs` in `TryFails` | NoWakeStorm |
| QuietMeansNoMessage | The runner posts the quiet answer too: `posted' = TRUE` in `BotStaysQuiet` | QuietMeansNoMessage |
| QuietLeavesNoLabel | A run that steps aside keeps its label for his reply: `label' = label` in `YouWrite` | QuietLeavesNoLabel |
| OneModelCallPerBot | A retry waiting for the browser holds no place, so his message starts a second model call, as before the runner reserved the manager across retries: `extra' = TRUE` for `turn = "retrying"` in `YouWrite` | OneModelCallPerBot |
| InterruptedReturns | A call cut off before the harness took it drops what it took, as `done()` did on every interrupted call: `TryInterrupted` leaves `pending` alone | InterruptedReturns, MatchedSignalReachesBot |
| HeGetsAnAnswer | A restart during his turn treats it as part of the run it stopped and doesn't resume it: `turn' = "idle"` in `ChittiRestarts` | HeGetsAnAnswer |
| HeGetsAnAnswer | His message goes into the signal call in flight, as it did before routines had their own sessions: `turn' = turn` in `YouWrite` | HeGetsAnAnswer |
| UnmatchedNeverStored | `Receive` stores before matching: drop `\/ Matches(s) = {}` | UnmatchedNeverStored |
| OldMailNeverFires | The first Gmail check reads the inbox instead of marking it: `before' = {}` in `GmailMarksStart` | OldMailNeverFires |
| EveryRoutineHears | `Receive` links only the first routine, as `signalRoutines()` once did: `assoc'[s] = {CHOOSE r \in Matches(s): TRUE}` | EveryRoutineHears |
| EditDropsOldMatches | Editing a watch keeps the signals it matched under the old trigger: `UNCHANGED <<assoc, pending, capped, dropped>>` in `YouEditWatch` | EditDropsOldMatches |
| RevokedNeverDelivers | Closing a source leaves the waiting signals alone: `LET gone == {}` in `Close` | RevokedNeverDelivers |
| RevokedNeverDelivers | Setting a read rule to Never keeps what waits: drop `Close(src)` from `YouStopReading` | RevokedNeverDelivers |
| RevokedNeverDelivers | A failed try keeps what it took and the retry sends it again without asking, as the runner did when it passed the built text to its retry: `TryFails` keeps `inflight`, `RetryTakes` reuses it | RevokedNeverDelivers, MatchedSignalReachesBot, InterruptedReturns |
| PausedNeverConsumes | The runner takes while the bot is paused, as it did when an interruption during the browser opening didn't stop the builder: `IF turn # "idle" \/ pending = {}` in `RunnerTakes` | PausedNeverConsumes |
| NeverReadsWhenRuleSaysNever | The Gmail check ignores the read rule: `"gmail" \in access` in place of `Readable("gmail")` in `GmailChecks` | NeverReadsWhenRuleSaysNever |
| NeverReadsWhenRuleSaysNever | Routing ignores the read rule: `Source(s) \notin access` in place of `~Readable(Source(s))` in `Receive` | NeverReadsWhenRuleSaysNever, RevokedNeverDelivers |
| NoDeadCards | #63: `ChittiRestarts` withdraws nothing: `IF FALSE` in place of `IF status = "open" /\ waiter = "tool"` | NoDeadCards, WaiterIsReal, AnswerReachesWaiter |
| NoDeadCards | #63: `YouPressStop` ends the wait without closing the card: `UNCHANGED <<status, closes>>` in place of `Close("withdrawn")` | NoDeadCards, WaiterIsReal, AnswerReachesWaiter |
| NoDeadCards | #67: `TimesOut` ends the wait and leaves the card: `UNCHANGED <<status, closes>>` in place of `Close("expired")` | NoDeadCards, WaiterIsReal, AnswerReachesWaiter, HandlesAnswerOnce |
| TypedAnswerCloses | #67: `YouTypeInstead` leaves the question open: `UNCHANGED <<status, closes>>` in place of `Close("answered")` | TypedAnswerCloses, AnswerReachesWaiter, HandlesAnswerOnce |
| NoDeadCards | #113: `ChittiRestarts` withdraws only blocked cards: `kind = "wait"` in place of `waiter = "tool"` | NoDeadCards, WaiterIsReal, AnswerReachesWaiter |
| OnlyNewestCopyAsks | #129: `BotAsksAgain` leaves the older copy up: `older' = "open"` | OnlyNewestCopyAsks |
| NoDeadCards | a restart leaves up a card he holds whose tool call died: add `/\ hold = "no"` to the `IF` in `ChittiRestarts` | NoDeadCards, WaiterIsReal, AnswerReachesWaiter |
| OneCloseEvent | `Close` skips the open check (`/\ TRUE` in place of `/\ status = "open"`) and Stop sweeps closed cards too (`status # "none"` and allow `status \in Closed` in `YouPressStop`) | OneCloseEvent |
| WaiterIsReal | Taking over ends the tool call's wait, as it did until 21 Dec 2026: `live' = FALSE` in `TakeOver` | NoDeadCards, WaiterIsReal, AnswerReachesWaiter |
| AnswerReachesWaiter | the answer for the bot sits in memory after the commit, as `dispatch` does today: `ChittiRestarts` sets `queued' = FALSE` | AnswerReachesWaiter |
| InFlightAnswerIsDurable | `ManagerTakesQueuedAnswer` drops the entry before acceptance. Set `queued' = FALSE` there. | InFlightAnswerIsDurable, AnswerReachesWaiter |
| AnswerReachesWaiter | `YouTypeInstead` closes the card but leaves `queued' = FALSE`. | AnswerReachesWaiter |
| OnlyNewestCopyAsks | `BotAsksAgain` leaves the prior copy open when `kind = "phone"`. | OnlyNewestCopyAsks |
| AnswerReachesWaiter | `CallItemRollsOff` clears the queue. | AnswerReachesWaiter |
| HeldCardStaysOpen | `TimesOut` ignores his takeover: drop `hold = "no"`. | HeldCardStaysOpen |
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
| OnlySimilarGrouped | In `Matches`, compare only the bot and action in `Key(id)` and `key`, so the same action on another site also matches. | OnlySimilarGrouped |
| NoGroupAnswerFromNotificationOrVoice | In `GroupPress`, accept any source when `eligible` is nonempty. | NoGroupAnswerFromNotificationOrVoice |
| OneCloseEvent | In `CloseForGroup`, apply `Close` twice before routing the answer. | OneCloseEvent |
| EachWaiterHearsOnce | In `CloseForGroup`, call `Close` without `RouteAnswer`. | EachWaiterHearsOnce |
| SendsOnlyOnApproval | In `BotActs`, act on both values in `Answers`. | SendsOnlyOnApproval |
| OneSoundPerNews | In `Post`, count a sound for every post: `IF TRUE` in place of `IF at > loud`. | OneSoundPerNews |
| SwipedStaysAway | In `YouSwipeAway`, leave `gone' = gone`. | SwipedStaysAway, PhoneMatchesMac |
| ReadWhileOpenStaysQuiet | In `GraceEnds`, push without asking whether it was read: `IF TRUE` in place of `IF news > readAt`. | ReadWhileOpenStaysQuiet |
| PhoneMatchesMac | In `GraceEnds`, leave `asOf' = asOf`, as before `takenAt`: an answer taken during the wait arrives late and wipes the alert for good. | PhoneMatchesMac |
| ShowsLiveStateOnOpen | `hello` replays missed events one at a time, as before 9 Nov: set `Missed` to `[i \in 1..(Len(log) - seen) |-> <<"event", seen + i, seen + i>>]` | ShowsLiveStateOnOpen |
| NothingLost | In `AppShows`, replace the snapshot view with `<<>>`. | NothingLost |
| NothingLost | `hello` reads the log and subscribes in two steps: `ServerHello` sets `conn' = "reading"`, and a new `ServerSubscribes` sets `"reading"` to `"up"` | NothingLost |

The card model separates a provider receipt from the acceptance recorded by Chitti. A crash between the two can replay the same delivery ID. Once Chitti records acceptance, the queue entry is gone and a later failure ends the turn. `HandlesAnswerOnce` checks this with `FailoverChecksHistory = FALSE`. An answer that a running turn read is delivered again only when that turn fails, he pauses the bot, or the bot moves to another session. The model assumes the bot recognizes the delivery ID or its record; `earlyAnswers.behavior.test.ts` checks that only answers to questions come again.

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

## Reproducing the worker race

`apps/server/src/cards/assignment.test.ts` holds a review open while the worker stops, changes assignment or takes a correction. `apps/server/src/app.test.ts` covers the race below.

When the runner loses an update, the shortest failing trace for `CorrectionSurvivesLimit` has five steps. A worker finishes, the runner queues the report, the manager starts on it, the user corrects it and no backup is available. The runner keeps that message on the same report ID. It checks the item ID again before retrying so a prior acknowledgement cannot add a second copy.

## Replay the bugs

`replay.ts` drives the real server with fake models. Each bug test asserts the correct behavior, so it fails until the bug is fixed, and the `CONTROL` test passes. Every bug it found is fixed. Their tests live in `apps/server/src/app.test.ts`, `handoff/followUp.test.ts` and `push/push.test.ts`, named after their rule. Reconnect paths replay through the real client and server tests. The phone notice paths replay in `push/push.test.ts`, `push/away.test.ts` and `NoticeTrayTest.kt`. Only the `CONTROL` test is left here. The file isn't named `.test.ts`, so `bun run check` skips it. When you fix a bug, move its test into the server's tests.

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
| SavedCardAskedEveryTime | Remove the line in `Decide` that needs `cardOnce` for a card. |
| BoxTypesOnlyHisOrThePagesOwnCode | Remove `mailed = "itsOwn"` from the box line in `Decide`. |
| TakeOverClosesPicker | Leave `decision` unchanged in `TakeOver`. |
| NothingTypedAfterTakeOver | Remove the `~driving` guard in `Dispatch`. |
| LoginRequiresPrivateChoice | Remove the line in `Decide` that needs `cardOnce` or `cardAlways`. |
| NoRepeatAfterDecline | Remove the `newMessage` guard in `AskAgain`. |

### Approved calls

| Rule | Edit that breaks it |
| --- | --- |
| RunsAtMostOnce | In `RunStarts`, accept a receipt that is `"started"`. |
| OnlyYourYesRuns | In `RunStarts`, accept an open card. |
| NothingRunsLateOrChanged | Remove `~late` or `current` from `ToolClaims`. |
| OpenCardKeepsItsCall | Leave the card open in `CardExpires`. |
| RestartKeepsTheCard | Withdraw an open card in `ChittiStarts`. |
| EveryRequestEnds | Leave `ended` unchanged when `YouStop` drops the call. |
| NothingRanIsTrue | In `BotHears`, report a claim without an outcome as `"problem"`. |

### Account reconnect cards

| Rule | Scratch edit that breaks it |
| --- | --- |
| OneCardPerOutage | Set `notified' = FALSE` in `CheckFails` so a later sign-in verdict posts again. |
| CardClosesWithAccount | Keep the card in `AccountSettles` instead of clearing it. |
| SignInHasCardHistory | Split the health and card writes by leaving the card unchanged in the first `NeedsSignIn` step. |

### Rules and his own request

| Rule | Scratch edit that breaks it |
| --- | --- |
| PaymentsAlwaysAsk | In `Says`, remove the `pay` case. |
| NeverStaysNever | In `Answer`, remove the check for a Never rule saved while the card was open. |
| AsksStaysAsks | In `RequestCounts`, remove `r # "asks"`. |
| AloneItAsks | In `Says`, let a Does rule count whatever started the run. |
| RequestOnlyFromHisChat | In `RequestCounts`, remove `origin = "chat"`. |
| OneRequestOneAction | In `Dispatch`, remove `~spent` from `byRequest`. |
| RequestStillStands | In `Dispatch`, remove `writes = a.seen`. |
| OnlyHeLoosens | In `ChangeRule`, remove `his \/ ~Looser(new, rule)`. |

---- MODULE CardLife ----
EXTENDS Naturals

CONSTANT StableAnswerIds, FailoverChecksHistory
\* One card in the card ledger (docs/design/card-ledger.md). Every closer calls closeCard(), which commits
\* `close:<itemId>`, checks the card is still open, and appends one card.closed with a status and a reason.
\* The card's waiter is written in the log when it is posted and changed only by events, so one router reads it.
\*
\* kind: "wait" is a blocked or sign-in card; its tool call waits (waiter "tool").
\*       "gate" is an approval through cards.ask (send mail, plugin rule on Ask); its tool call waits too.
\*       "later" is ask_question, show_card with answer blocks, or request_approval; the bot hears the answer
\*       as a message (waiter "message").
\* status: the ledger's CardStatus. "none" means not posted yet.
\* waiter: who the ledger says waits on the answer. live: the tool call's promise is alive in this process
\*         (a restart loses it). hold: the take-over holding this card, from takeover.started in the log.
\* queued: the answer sits in the bot's durable queue (queue.changed in the same commit as card.closed).
\* reply: what the phone shows after he answers from a notification; "lost" means the HTTP response was lost.
\* Provider receipt can precede runner.ts acceptAnswer(); acceptance removes the durable queue entry.
\* delivery.failedAfterAccept records the terminal error after durable acceptance.
\* A crash before the acceptance event is recorded can still replay the stable answer ID.
VARIABLES kind, status, waiter, live, hold, closes, told, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply, flight, callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat, delivery, reask

vars == <<kind, status, waiter, live, hold, closes, told, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply, flight, callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat, delivery, reask>>

Closed == {"answered", "expired", "superseded", "withdrawn"}

MaxAnswerRetries == 2

EmptyDelivery == [running |-> FALSE, waiting |-> FALSE, retries |-> 0, reported |-> FALSE,
                  accepted |-> FALSE, receipts |-> 0, actions |-> 0, holding |-> FALSE, failedAfterAccept |-> FALSE, switched |-> FALSE]

Init ==
  /\ kind = "none" /\ status = "none" /\ waiter = "none" /\ live = FALSE /\ hold = "no"
  /\ closes = 0 /\ told = 0 /\ queued = FALSE
  /\ draftChanged = FALSE /\ outcome = "none" /\ approved = FALSE /\ older = "none" /\ olderCloses = 0 /\ typed = FALSE
  /\ reply = "none"
  /\ flight = "none" /\ callTried = FALSE /\ paused = FALSE
  /\ legacyOpen = TRUE /\ legacySynced = FALSE
  /\ alertShown = TRUE /\ pushThrough = FALSE /\ revoked = FALSE /\ callItemInChat = TRUE
  /\ delivery = EmptyDelivery /\ reask = "none"

\* closeCard(): one card.closed, only while the card is open.
Close(to) ==
  /\ status = "open"
  /\ status' = to /\ closes' = closes + 1

\* The router reads the waiter the ledger names. A live tool call gets the outcome as its return value;
\* a message waiter gets it in the bot's durable queue, written in the same commit as the close.
Route(heard) ==
  IF waiter = "tool"
    THEN /\ told' = IF live /\ heard THEN told + 1 ELSE told
         /\ UNCHANGED queued
    ELSE IF waiter = "message" /\ heard
      THEN queued' = TRUE /\ UNCHANGED told
      ELSE IF waiter = "phone" /\ heard
        THEN /\ told' = told + 1 /\ UNCHANGED queued
        ELSE UNCHANGED <<told, queued>>

BotPostsWaitingCard ==
  /\ status = "none"
  /\ kind' = "wait" /\ status' = "open" /\ waiter' = "tool" /\ live' = TRUE
  /\ UNCHANGED <<hold, closes, told, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<flight, callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>
  /\ UNCHANGED <<delivery, reask>>

BotAsksToSend ==
  /\ status = "none"
  /\ kind' = "gate" /\ status' = "open" /\ waiter' = "tool" /\ live' = TRUE
  /\ UNCHANGED <<hold, closes, told, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<flight, callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>
  /\ UNCHANGED <<delivery, reask>>

BotPostsLaterCard ==
  /\ status = "none"
  /\ kind' = "later" /\ status' = "open" /\ waiter' = "message" /\ live' = FALSE
  /\ UNCHANGED <<hold, closes, told, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<flight, callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>
  /\ UNCHANGED <<delivery, reask>>

BotPostsPhoneApproval ==
  /\ status = "none"
  /\ kind' = "phone" /\ status' = "open" /\ waiter' = "phone" /\ live' = FALSE
  /\ UNCHANGED <<hold, closes, told, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<flight, callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>
  /\ UNCHANGED <<delivery, reask>>

DraftChanges ==
  /\ kind = "gate" /\ ((status = "open" /\ live) \/ outcome = "ready") /\ ~draftChanged
  /\ draftChanged' = TRUE
  /\ UNCHANGED <<kind, status, waiter, live, hold, closes, told, queued, outcome, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<flight, callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>
  /\ UNCHANGED <<delivery, reask>>

\* His answer, from the web, the app or a notification action: card.answer with status "answered".
Approve ==
  /\ Close("answered") /\ Route(TRUE) /\ live' = FALSE
  /\ outcome' = IF waiter = "tool" /\ live THEN "ready" ELSE "told"
  /\ approved' = TRUE
  /\ UNCHANGED <<flight, callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>

DispatchApproved ==
  /\ outcome = "ready"
  /\ outcome' = IF draftChanged THEN "refused" ELSE "sent"
  /\ UNCHANGED <<kind, status, waiter, live, hold, closes, told, queued, draftChanged, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<flight, callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>
  /\ UNCHANGED <<delivery, reask>>

Answer ==
  /\ Close("answered") /\ Route(TRUE) /\ live' = FALSE
  /\ outcome' = "told"
  /\ UNCHANGED approved
  /\ UNCHANGED <<flight, callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>

YouApprove ==
  /\ status = "open" /\ kind = "gate"
  /\ Approve
  /\ UNCHANGED <<kind, waiter, hold, draftChanged, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<flight, callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>
  /\ UNCHANGED <<delivery, reask>>

YouAnswer ==
  /\ status = "open" /\ kind \in {"wait", "later", "phone"}
  /\ Answer
  /\ UNCHANGED <<kind, waiter, hold, draftChanged, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<flight, callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>
  /\ UNCHANGED <<delivery, reask>>

YouDecline ==
  /\ status = "open" /\ kind = "gate"
  /\ Answer
  /\ UNCHANGED <<kind, waiter, hold, draftChanged, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<flight, callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>
  /\ UNCHANGED <<delivery, reask>>

PhoneAnswers ==
  /\ reply = "none" /\ status = "open"
  /\ IF kind = "gate" THEN Approve ELSE Answer
  /\ reply' \in {"ok", "lost"}
  /\ UNCHANGED <<kind, waiter, hold, draftChanged, older, olderCloses, typed>>
  /\ UNCHANGED <<flight, callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>
  /\ UNCHANGED <<delivery, reask>>

\* The phone answers a card someone or something already closed: the result says how it closed.
PhoneAnswersClosedCard ==
  /\ reply = "none" /\ status \in Closed
  /\ reply' = IF StableAnswerIds THEN "already" ELSE "failed"
  /\ UNCHANGED <<kind, status, waiter, live, hold, closes, told, queued, draftChanged, outcome, approved, older, olderCloses, typed>>
  /\ UNCHANGED <<flight, callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>
  /\ UNCHANGED <<delivery, reask>>

\* A retry sends the same command id, so the log hands back the first receipt.
PhoneRetries ==
  /\ reply = "lost"
  /\ reply' = IF StableAnswerIds THEN "ok" ELSE "failed"
  /\ UNCHANGED <<kind, status, waiter, live, hold, closes, told, queued, draftChanged, outcome, approved, older, olderCloses, typed>>
  /\ UNCHANGED <<flight, callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>
  /\ UNCHANGED <<delivery, reask>>

\* He answers a question by typing in the chat. His message reaches the bot as a chat message, and the card
\* closes as answered (reason "typed") in the same commit.
YouTypeInstead ==
  /\ status = "open" /\ kind = "later" /\ ~typed
  /\ typed' = TRUE
  /\ Close("answered") /\ queued' = TRUE /\ outcome' = "told"
  /\ UNCHANGED <<kind, waiter, live, hold, told, draftChanged, approved, older, olderCloses, reply>>
  /\ UNCHANGED <<flight, callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>
  /\ UNCHANGED <<delivery, reask>>

\* The tool call's 25-minute wait runs out: the card expires and the tool returns "he didn't get to it".
TimesOut ==
  /\ status = "open" /\ live
  /\ Close("expired") /\ told' = told + 1 /\ live' = FALSE
  /\ UNCHANGED <<kind, waiter, hold, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<flight, callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>
  /\ UNCHANGED <<delivery, reask>>

\* Stop withdraws the cards still waiting and the cards a take-over holds for that bot. The turn ends,
\* so the tool's return goes nowhere.
LoginPermissionRevoked ==
  /\ kind = "wait" /\ status = "open" /\ live
  /\ Close("withdrawn") /\ live' = FALSE /\ revoked' = TRUE
  /\ UNCHANGED <<kind, waiter, hold, told, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<flight, callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, callItemInChat>>
  /\ UNCHANGED <<delivery, reask>>

YouPressStop ==
  /\ status = "open" /\ (live \/ hold # "no")
  /\ Close("withdrawn") /\ live' = FALSE /\ hold' = "no" /\ paused' = FALSE
  /\ UNCHANGED <<kind, waiter, told, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<flight, callTried, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>
  /\ UNCHANGED <<delivery, reask>>

\* takeover.started {resource, epoch, cards}: the take-over ends the tool's wait, and the event moves each
\* held card's waiter to "message", so his answer or Give back reaches the bot through its queue.
TakeOverFromCard ==
  /\ status = "open" /\ kind = "wait" /\ hold = "no"
  /\ hold' = "card" /\ live' = FALSE /\ waiter' = "message" /\ paused' = TRUE
  /\ UNCHANGED <<kind, status, closes, told, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<flight, callTried, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>
  /\ UNCHANGED <<delivery, reask>>

TakeOverFromDesktopCard ==
  /\ status = "open" /\ kind = "wait" /\ hold = "no"
  /\ hold' = "desktop-card" /\ live' = FALSE /\ waiter' = "message" /\ paused' = TRUE
  /\ UNCHANGED <<kind, status, closes, told, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<flight, callTried, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>
  /\ UNCHANGED <<delivery, reask>>

TakeOverFromScreenButton ==
  /\ status = "open" /\ kind \in {"wait", "gate"} /\ hold = "no"
  /\ hold' = "button" /\ live' = FALSE /\ waiter' = "message" /\ paused' = TRUE
  /\ UNCHANGED <<kind, status, closes, told, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<flight, callTried, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>
  /\ UNCHANGED <<delivery, reask>>

\* takeover.ended {how: "gave-back"}: a held blocked or sign-in card is answered "took over", a held approval
\* is withdrawn (a take-over never approves), whichever button the take-over started from.
GiveBack ==
  /\ hold # "no"
  /\ hold' = "no" /\ paused' = FALSE
  /\ IF status = "open" /\ kind = "wait"
       THEN Close("answered") /\ Route(TRUE) /\ outcome' = "told"
       ELSE IF status = "open"
         THEN Close("withdrawn") /\ UNCHANGED <<told, queued, outcome>>
         ELSE UNCHANGED <<status, closes, told, queued, outcome>>
  /\ UNCHANGED <<kind, waiter, live, draftChanged, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<flight, callTried, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>
  /\ UNCHANGED <<delivery, reask>>

\* takeover.ended {how: "closed"}: closing the screen without Give back withdraws every held card.
YouCloseTakeOver ==
  /\ hold # "no"
  /\ hold' = "no" /\ paused' = FALSE
  /\ IF status = "open" THEN Close("withdrawn") ELSE UNCHANGED <<status, closes>>
  /\ UNCHANGED <<kind, waiter, live, told, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<flight, callTried, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>
  /\ UNCHANGED <<delivery, reask>>

\* A restart loses the process: tool calls and their promises. Startup reads the ledger: it ends every
\* take-over in the log (takeover.ended {how: "restart"}) and withdraws every open card whose waiter is a
\* tool call or a take-over. The bot's durable queue survives.
ChittiRestarts ==
  /\ live' = FALSE /\ hold' = "no" /\ paused' = FALSE /\ flight' = "none"
  /\ IF status = "open" /\ (waiter = "tool" \/ hold # "no")
       THEN Close("withdrawn")
       ELSE UNCHANGED <<status, closes>>
  /\ outcome' = IF outcome = "ready" THEN "refused" ELSE outcome
  /\ UNCHANGED <<kind, waiter, told, queued, draftChanged, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<callTried, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>
  /\ delivery' = [delivery EXCEPT !.running = FALSE, !.accepted = FALSE, !.holding = FALSE]
  /\ UNCHANGED reask

\* The bot's runner drains its queue and the bot hears the answer.
ManagerTakesQueuedAnswer ==
  /\ queued /\ flight = "none" /\ ~paused /\ ~delivery.waiting
  /\ flight' = "manager"
  /\ UNCHANGED <<kind, status, waiter, live, hold, closes, told, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>
  /\ delivery' = [delivery EXCEPT !.running = TRUE]
  /\ UNCHANGED reask

CallTakesQueuedAnswer ==
  /\ queued /\ flight = "none" /\ ~paused /\ ~callTried /\ ~delivery.waiting
  /\ flight' = "call"
  /\ UNCHANGED <<kind, status, waiter, live, hold, closes, told, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>
  /\ UNCHANGED <<delivery, reask>>

CallItemRollsOff ==
  /\ flight = "call" /\ callItemInChat
  /\ callItemInChat' = FALSE
  /\ UNCHANGED <<kind, status, waiter, live, hold, closes, told, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply,
                 flight, callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked>>
  /\ UNCHANGED <<delivery, reask>>

CallRefusesQueuedAnswer ==
  /\ flight = "call"
  /\ flight' = "none" /\ callTried' = TRUE
  /\ UNCHANGED <<kind, status, waiter, live, hold, closes, told, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>
  /\ UNCHANGED <<delivery, reask>>

ManagerReceivesAnswer ==
  /\ queued /\ flight = "manager" /\ ~delivery.accepted
  /\ delivery' = [delivery EXCEPT !.accepted = TRUE,
                    !.receipts = IF @ < 2 THEN @ + 1 ELSE @,
                    !.actions = IF delivery.receipts = 0 \/ (delivery.failedAfterAccept /\ ~FailoverChecksHistory) THEN @ + 1 ELSE @]
  /\ UNCHANGED <<kind, status, waiter, live, hold, closes, told, queued, draftChanged, outcome,
                 approved, older, olderCloses, typed, reply, flight, callTried, paused, legacyOpen,
                 legacySynced, alertShown, pushThrough, revoked, callItemInChat, reask>>

ManagerFailsBeforeAccept ==
  /\ queued /\ flight = "manager" /\ ~delivery.accepted
  /\ flight' = "none"
  /\ IF delivery.retries < MaxAnswerRetries
       THEN /\ delivery' = [delivery EXCEPT !.running = FALSE, !.waiting = TRUE, !.retries = @ + 1]
            /\ UNCHANGED queued
       ELSE /\ delivery' = [delivery EXCEPT !.running = FALSE, !.reported = TRUE]
            /\ queued' = FALSE
  /\ UNCHANGED <<kind, status, waiter, live, hold, closes, told, draftChanged, outcome,
                 approved, older, olderCloses, typed, reply, callTried, paused, legacyOpen,
                 legacySynced, alertShown, pushThrough, revoked, callItemInChat, reask>>

RetryIsReady ==
  /\ delivery.waiting
  /\ delivery' = [delivery EXCEPT !.waiting = FALSE]
  /\ UNCHANGED <<kind, status, waiter, live, hold, closes, told, queued, draftChanged, outcome,
                 approved, older, olderCloses, typed, reply, flight, callTried, paused, legacyOpen,
                 legacySynced, alertShown, pushThrough, revoked, callItemInChat, reask>>

RecordAnswer ==
  /\ queued /\ (flight = "call" \/ (flight = "manager" /\ delivery.accepted))
  /\ queued' = FALSE /\ told' = told + 1 /\ flight' = "none"
  /\ UNCHANGED <<kind, status, waiter, live, hold, closes, draftChanged, outcome, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>
  /\ delivery' = [delivery EXCEPT !.running = FALSE, !.accepted = FALSE, !.holding = (flight = "manager")]
  /\ UNCHANGED reask

\* runManager() ends the accepted answer with an error. It does not start a backup turn.
ManagerFailsAfterAccept ==
  /\ delivery.holding /\ ~delivery.failedAfterAccept
  /\ delivery' = [delivery EXCEPT !.holding = FALSE, !.failedAfterAccept = TRUE]
  /\ UNCHANGED <<kind, status, waiter, live, hold, closes, told, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<flight, callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat, reask>>

\* A failed session that never accepted the answer leaves it queued for another manager.
ManagerFailsOverBeforeAccept ==
  /\ queued /\ flight = "manager" /\ ~delivery.accepted /\ ~delivery.switched
  /\ flight' = "none"
  /\ delivery' = [delivery EXCEPT !.running = FALSE, !.switched = TRUE]
  /\ UNCHANGED <<kind, status, waiter, live, hold, closes, told, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat, reask>>

ManagerFinishesTurn ==
  /\ delivery.holding
  /\ delivery' = [delivery EXCEPT !.holding = FALSE]
  /\ UNCHANGED <<kind, status, waiter, live, hold, closes, told, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<flight, callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat, reask>>

\* The bot posts the same question, composed card or request_approval again. The new card's item.added
\* names the copy it replaces, and the reducer marks that copy superseded in the same event.
BotAsksAgain ==
  /\ status = "open" /\ kind \in {"later", "phone"} /\ older = "none"
  /\ reask' \in IF kind = "phone" THEN {"same", "different"} ELSE {"same"}
  /\ IF reask' = "same"
       THEN older' = "superseded" /\ olderCloses' = olderCloses + 1
       ELSE older' = "open" /\ UNCHANGED olderCloses
  /\ UNCHANGED <<kind, status, waiter, live, hold, closes, told, queued, draftChanged, outcome, approved, typed, reply>>
  /\ UNCHANGED <<flight, callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>
  /\ UNCHANGED delivery

LegacyClientCatchesUp ==
  /\ status \in Closed /\ ~legacySynced
  /\ legacyOpen' = FALSE /\ legacySynced' = TRUE
  /\ UNCHANGED <<kind, status, waiter, live, hold, closes, told, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<flight, callTried, paused, alertShown, pushThrough>>
  /\ UNCHANGED <<revoked, callItemInChat>>
  /\ UNCHANGED <<delivery, reask>>

PushSendsClose ==
  /\ status \in Closed /\ alertShown /\ ~pushThrough
  /\ alertShown' = FALSE
  /\ UNCHANGED <<kind, status, waiter, live, hold, closes, told, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<flight, callTried, paused, legacyOpen, legacySynced, pushThrough>>
  /\ UNCHANGED <<revoked, callItemInChat>>
  /\ UNCHANGED <<delivery, reask>>

PushConfirmsClose ==
  /\ status \in Closed /\ ~alertShown /\ ~pushThrough
  /\ pushThrough' = TRUE
  /\ UNCHANGED <<kind, status, waiter, live, hold, closes, told, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<flight, callTried, paused, legacyOpen, legacySynced, alertShown>>
  /\ UNCHANGED <<revoked, callItemInChat>>
  /\ UNCHANGED <<delivery, reask>>

Done ==
  /\ status \in Closed /\ ~queued /\ reply # "lost"
  /\ UNCHANGED vars

Next ==
  \/ BotPostsWaitingCard \/ BotAsksToSend \/ BotPostsLaterCard \/ BotPostsPhoneApproval \/ DraftChanges \/ BotAsksAgain
  \/ YouApprove \/ DispatchApproved \/ YouAnswer \/ YouDecline \/ PhoneAnswers \/ PhoneAnswersClosedCard \/ PhoneRetries
  \/ YouTypeInstead \/ TimesOut \/ LoginPermissionRevoked \/ YouPressStop
  \/ TakeOverFromCard \/ TakeOverFromDesktopCard \/ TakeOverFromScreenButton \/ GiveBack \/ YouCloseTakeOver
  \/ ChittiRestarts \/ ManagerTakesQueuedAnswer \/ CallTakesQueuedAnswer \/ CallItemRollsOff \/ CallRefusesQueuedAnswer \/ RecordAnswer
  \/ ManagerReceivesAnswer \/ ManagerFailsBeforeAccept \/ RetryIsReady \/ ManagerFailsAfterAccept \/ ManagerFailsOverBeforeAccept \/ ManagerFinishesTurn
  \/ LegacyClientCatchesUp \/ PushSendsClose \/ PushConfirmsClose \/ Done

Delivered == told + (IF queued THEN 1 ELSE 0)

\* A blocked, sign-in or approval card on screen always has something behind it: a tool call waiting
\* or his take-over.
NoDeadCards == (status = "open" /\ kind \in {"wait", "gate"}) => (live \/ hold # "no")
\* A send goes out only if the draft is what you saw.
SendsOnlyWhatYouSaw == outcome = "sent" => ~draftChanged
\* Only your Approve sends, and only on a card you answered.
SendsOnlyOnApproval == outcome = "sent" => approved /\ status = "answered"
\* A card asked again is up once: the older copy never still asks for him.
OnlyNewestCopyAsks == reask = "same" => older # "open"
DistinctActionsStayOpen == reask = "different" => older = "open"
OneCloseEvent ==
  /\ closes = IF status \in Closed THEN 1 ELSE 0
  /\ olderCloses = IF older \in Closed THEN 1 ELSE 0
\* The waiter the ledger names is really there: an open card that says a tool call waits has a live one.
WaiterIsReal == (status = "open" /\ waiter = "tool") => live
AnswerReachesWaiter == status = "answered" => Delivered + (IF delivery.reported THEN 1 ELSE 0) = 1
HandlesAnswerOnce == Delivered <= 1 /\ delivery.actions <= 1
RetryReleasesTurn == delivery.waiting => queued /\ ~delivery.running
ExhaustedRetriesAreReported ==
  /\ delivery.retries <= MaxAnswerRetries
  /\ delivery.reported => delivery.retries = MaxAnswerRetries /\ ~delivery.running /\ ~queued
\* A question he answered by typing doesn't still ask.
TypedAnswerCloses == typed => status # "open"
\* An answer that went through never shows as failed on the phone, even after a retry or a race.
NoFalseFailure == reply # "failed"
InFlightAnswerIsDurable == flight # "none" => queued
TakeOverPausesWaiter == hold # "no" => paused
LegacyClientClearsCard == legacySynced => ~legacyOpen
ClosedAlertIsRetried == pushThrough => ~alertShown
PermissionRevokedCloses == revoked => status = "withdrawn"

ChartStates ==
  /\ kind # "phone" /\ flight # "call" /\ ~callTried /\ callItemInChat
  /\ ~legacySynced /\ alertShown /\ ~pushThrough /\ ~revoked
  /\ delivery.retries = 0 /\ ~delivery.reported /\ ~delivery.failedAfterAccept /\ ~delivery.switched
====

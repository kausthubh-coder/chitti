---- MODULE CardLife ----
EXTENDS Naturals

CONSTANT StableAnswerIds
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
\* closes: card.closed events for this card. told: times the waiter heard this card's outcome.
\* queued: the answer sits in the bot's durable queue (queue.changed in the same commit as card.closed).
\* older: an earlier copy of this "later" card. olderCloses counts the close in the new item.added.
\* reply: what the phone shows after he answers from a notification; "lost" means the HTTP response was lost.
VARIABLES kind, status, waiter, live, hold, closes, told, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply, flight, callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat

vars == <<kind, status, waiter, live, hold, closes, told, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply, flight, callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>

Closed == {"answered", "expired", "superseded", "withdrawn"}

Init ==
  /\ kind = "none" /\ status = "none" /\ waiter = "none" /\ live = FALSE /\ hold = "no"
  /\ closes = 0 /\ told = 0 /\ queued = FALSE
  /\ draftChanged = FALSE /\ outcome = "none" /\ approved = FALSE /\ older = "none" /\ olderCloses = 0 /\ typed = FALSE
  /\ reply = "none"
  /\ flight = "none" /\ callTried = FALSE /\ paused = FALSE
  /\ legacyOpen = TRUE /\ legacySynced = FALSE
  /\ alertShown = TRUE /\ pushThrough = FALSE /\ revoked = FALSE /\ callItemInChat = TRUE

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

BotAsksToSend ==
  /\ status = "none"
  /\ kind' = "gate" /\ status' = "open" /\ waiter' = "tool" /\ live' = TRUE
  /\ UNCHANGED <<hold, closes, told, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<flight, callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>

BotPostsLaterCard ==
  /\ status = "none"
  /\ kind' = "later" /\ status' = "open" /\ waiter' = "message" /\ live' = FALSE
  /\ UNCHANGED <<hold, closes, told, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<flight, callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>

BotPostsPhoneApproval ==
  /\ status = "none"
  /\ kind' = "phone" /\ status' = "open" /\ waiter' = "phone" /\ live' = FALSE
  /\ UNCHANGED <<hold, closes, told, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<flight, callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>

DraftChanges ==
  /\ kind = "gate" /\ status = "open" /\ live /\ ~draftChanged
  /\ draftChanged' = TRUE
  /\ UNCHANGED <<kind, status, waiter, live, hold, closes, told, queued, outcome, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<flight, callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>

\* His answer, from the web, the app or a notification action: card.answer with status "answered".
Approve ==
  /\ Close("answered") /\ Route(TRUE) /\ live' = FALSE
  /\ outcome' = IF waiter = "tool" /\ live THEN IF draftChanged THEN "refused" ELSE "sent" ELSE "told"
  /\ approved' = TRUE
  /\ UNCHANGED <<flight, callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>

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

YouAnswer ==
  /\ status = "open" /\ kind \in {"wait", "later", "phone"}
  /\ Answer
  /\ UNCHANGED <<kind, waiter, hold, draftChanged, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<flight, callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>

YouDecline ==
  /\ status = "open" /\ kind = "gate"
  /\ Answer
  /\ UNCHANGED <<kind, waiter, hold, draftChanged, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<flight, callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>

\* The notification answer commits. Its response can be lost. StableAnswerIds models the stage 3 retry.
PhoneAnswers ==
  /\ reply = "none" /\ status = "open"
  /\ IF kind = "gate" THEN Approve ELSE Answer
  /\ reply' \in {"ok", "lost"}
  /\ UNCHANGED <<kind, waiter, hold, draftChanged, older, olderCloses, typed>>
  /\ UNCHANGED <<flight, callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>

\* The phone answers a card someone or something already closed: the result says how it closed.
PhoneAnswersClosedCard ==
  /\ reply = "none" /\ status \in Closed
  /\ reply' = IF StableAnswerIds THEN "already" ELSE "failed"
  /\ UNCHANGED <<kind, status, waiter, live, hold, closes, told, queued, draftChanged, outcome, approved, older, olderCloses, typed>>
  /\ UNCHANGED <<flight, callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>

\* A retry sends the same command id, so the log hands back the first receipt.
PhoneRetries ==
  /\ reply = "lost"
  /\ reply' = IF StableAnswerIds THEN "ok" ELSE "failed"
  /\ UNCHANGED <<kind, status, waiter, live, hold, closes, told, queued, draftChanged, outcome, approved, older, olderCloses, typed>>
  /\ UNCHANGED <<flight, callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>

\* He answers a question by typing in the chat. His message reaches the bot as a chat message, and the card
\* closes as answered (reason "typed") in the same commit.
YouTypeInstead ==
  /\ status = "open" /\ kind = "later" /\ ~typed
  /\ typed' = TRUE
  /\ Close("answered") /\ queued' = TRUE /\ outcome' = "told"
  /\ UNCHANGED <<kind, waiter, live, hold, told, draftChanged, approved, older, olderCloses, reply>>
  /\ UNCHANGED <<flight, callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>

\* The tool call's 25-minute wait runs out: the card expires and the tool returns "he didn't get to it".
TimesOut ==
  /\ status = "open" /\ live
  /\ Close("expired") /\ told' = told + 1 /\ live' = FALSE
  /\ UNCHANGED <<kind, waiter, hold, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<flight, callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>

\* Stop withdraws the cards still waiting and the cards a take-over holds for that bot. The turn ends,
\* so the tool's return goes nowhere.
LoginPermissionRevoked ==
  /\ kind = "wait" /\ status = "open" /\ live
  /\ Close("withdrawn") /\ live' = FALSE /\ revoked' = TRUE
  /\ UNCHANGED <<kind, waiter, hold, told, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<flight, callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, callItemInChat>>

YouPressStop ==
  /\ status = "open" /\ (live \/ hold # "no")
  /\ Close("withdrawn") /\ live' = FALSE /\ hold' = "no" /\ paused' = FALSE
  /\ UNCHANGED <<kind, waiter, told, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<flight, callTried, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>

\* takeover.started {resource, epoch, cards}: the take-over ends the tool's wait, and the event moves each
\* held card's waiter to "message", so his answer or Give back reaches the bot through its queue.
TakeOverFromCard ==
  /\ status = "open" /\ kind = "wait" /\ hold = "no"
  /\ hold' = "card" /\ live' = FALSE /\ waiter' = "message" /\ paused' = TRUE
  /\ UNCHANGED <<kind, status, closes, told, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<flight, callTried, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>

TakeOverFromDesktopCard ==
  /\ status = "open" /\ kind = "wait" /\ hold = "no"
  /\ hold' = "desktop-card" /\ live' = FALSE /\ waiter' = "message" /\ paused' = TRUE
  /\ UNCHANGED <<kind, status, closes, told, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<flight, callTried, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>

TakeOverFromScreenButton ==
  /\ status = "open" /\ kind \in {"wait", "gate"} /\ hold = "no"
  /\ hold' = "button" /\ live' = FALSE /\ waiter' = "message" /\ paused' = TRUE
  /\ UNCHANGED <<kind, status, closes, told, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<flight, callTried, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>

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

\* takeover.ended {how: "closed"}: closing the screen without Give back withdraws every held card.
YouCloseTakeOver ==
  /\ hold # "no"
  /\ hold' = "no" /\ paused' = FALSE
  /\ IF status = "open" THEN Close("withdrawn") ELSE UNCHANGED <<status, closes>>
  /\ UNCHANGED <<kind, waiter, live, told, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<flight, callTried, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>

\* A restart loses the process: tool calls and their promises. Startup reads the ledger: it ends every
\* take-over in the log (takeover.ended {how: "restart"}) and withdraws every open card whose waiter is a
\* tool call or a take-over. The bot's durable queue survives.
ChittiRestarts ==
  /\ live' = FALSE /\ hold' = "no" /\ paused' = FALSE /\ flight' = "none"
  /\ IF status = "open" /\ (waiter = "tool" \/ hold # "no")
       THEN Close("withdrawn")
       ELSE UNCHANGED <<status, closes>>
  /\ UNCHANGED <<kind, waiter, told, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<callTried, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>

\* The bot's runner drains its queue and the bot hears the answer.
ManagerTakesQueuedAnswer ==
  /\ queued /\ flight = "none" /\ ~paused
  /\ flight' = "manager"
  /\ UNCHANGED <<kind, status, waiter, live, hold, closes, told, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>

CallTakesQueuedAnswer ==
  /\ queued /\ flight = "none" /\ ~paused /\ ~callTried
  /\ flight' = "call"
  /\ UNCHANGED <<kind, status, waiter, live, hold, closes, told, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>

CallItemRollsOff ==
  /\ flight = "call" /\ callItemInChat
  /\ callItemInChat' = FALSE
  /\ UNCHANGED <<kind, status, waiter, live, hold, closes, told, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply,
                 flight, callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked>>

CallRefusesQueuedAnswer ==
  /\ flight = "call"
  /\ flight' = "none" /\ callTried' = TRUE
  /\ UNCHANGED <<kind, status, waiter, live, hold, closes, told, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>

BotHears ==
  /\ queued /\ flight # "none"
  /\ queued' = FALSE /\ told' = told + 1 /\ flight' = "none"
  /\ UNCHANGED <<kind, status, waiter, live, hold, closes, draftChanged, outcome, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>

\* The bot posts the same question, composed card or request_approval again. The new card's item.added
\* names the copy it replaces, and the reducer marks that copy superseded in the same event.
BotAsksAgain ==
  /\ status = "open" /\ kind \in {"later", "phone"} /\ older = "none"
  /\ older' = "superseded" /\ olderCloses' = olderCloses + 1
  /\ UNCHANGED <<kind, status, waiter, live, hold, closes, told, queued, draftChanged, outcome, approved, typed, reply>>
  /\ UNCHANGED <<flight, callTried, paused, legacyOpen, legacySynced, alertShown, pushThrough, revoked, callItemInChat>>

LegacyClientCatchesUp ==
  /\ status \in Closed /\ ~legacySynced
  /\ legacyOpen' = FALSE /\ legacySynced' = TRUE
  /\ UNCHANGED <<kind, status, waiter, live, hold, closes, told, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<flight, callTried, paused, alertShown, pushThrough>>
  /\ UNCHANGED <<revoked, callItemInChat>>

PushSendsClose ==
  /\ status \in Closed /\ alertShown /\ ~pushThrough
  /\ alertShown' = FALSE
  /\ UNCHANGED <<kind, status, waiter, live, hold, closes, told, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<flight, callTried, paused, legacyOpen, legacySynced, pushThrough>>
  /\ UNCHANGED <<revoked, callItemInChat>>

PushConfirmsClose ==
  /\ status \in Closed /\ ~alertShown /\ ~pushThrough
  /\ pushThrough' = TRUE
  /\ UNCHANGED <<kind, status, waiter, live, hold, closes, told, queued, draftChanged, outcome, approved, older, olderCloses, typed, reply>>
  /\ UNCHANGED <<flight, callTried, paused, legacyOpen, legacySynced, alertShown>>
  /\ UNCHANGED <<revoked, callItemInChat>>

Done ==
  /\ status \in Closed /\ ~queued /\ reply # "lost"
  /\ UNCHANGED vars

Next ==
  \/ BotPostsWaitingCard \/ BotAsksToSend \/ BotPostsLaterCard \/ BotPostsPhoneApproval \/ DraftChanges \/ BotAsksAgain
  \/ YouApprove \/ YouAnswer \/ YouDecline \/ PhoneAnswers \/ PhoneAnswersClosedCard \/ PhoneRetries
  \/ YouTypeInstead \/ TimesOut \/ LoginPermissionRevoked \/ YouPressStop
  \/ TakeOverFromCard \/ TakeOverFromDesktopCard \/ TakeOverFromScreenButton \/ GiveBack \/ YouCloseTakeOver
  \/ ChittiRestarts \/ ManagerTakesQueuedAnswer \/ CallTakesQueuedAnswer \/ CallItemRollsOff \/ CallRefusesQueuedAnswer \/ BotHears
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
OnlyNewestCopyAsks == older # "open"
\* Each closed card gets one close, written as card.closed or as a supersedes entry on the new card.
OneCloseEvent ==
  /\ closes = IF status \in Closed THEN 1 ELSE 0
  /\ olderCloses = IF older \in Closed THEN 1 ELSE 0
\* The waiter the ledger names is really there: an open card that says a tool call waits has a live one.
WaiterIsReal == (status = "open" /\ waiter = "tool") => live
\* His answer reaches whoever waits on it, exactly once, across restarts.
AnswerReachesWaiter == status = "answered" => Delivered = 1
\* Nothing hears a card's outcome twice.
TellsOnce == Delivered <= 1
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
====

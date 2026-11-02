---- MODULE CardLife ----
\* One card. Mirrors apps/server/src/cards/cards.ts (ask, release, deliver), the card.answer,
\* turn.stop, screen.take and screen.give cases and the startup loop in apps/server/src/app.ts,
\* endedCards() in packages/core/src/state.logic.ts, and the draft re-read in connections/gatewayTools.ts.
\* kind: "wait" is a blocked or sign-in card, its tool call waits.
\*       "gate" is an approval through cards.ask (send mail, plugin rule on Ask), its tool call waits too.
\*       "later" is ask_question or request_approval, the tool returns at once.
VARIABLES kind, status, waiter, hold, draftChanged, outcome

vars == <<kind, status, waiter, hold, draftChanged, outcome>>

Init ==
  /\ kind = "none" /\ status = "none" /\ waiter = FALSE /\ hold = "no"
  /\ draftChanged = FALSE /\ outcome = "none"

BotPostsWaitingCard ==
  /\ status = "none"
  /\ kind' = "wait" /\ status' = "open" /\ waiter' = TRUE
  /\ UNCHANGED <<hold, draftChanged, outcome>>

BotAsksToSend ==
  /\ status = "none"
  /\ kind' = "gate" /\ status' = "open" /\ waiter' = TRUE
  /\ UNCHANGED <<hold, draftChanged, outcome>>

BotPostsLaterCard ==
  /\ status = "none"
  /\ kind' = "later" /\ status' = "open" /\ waiter' = FALSE
  /\ UNCHANGED <<hold, draftChanged, outcome>>

DraftChanges ==
  /\ kind = "gate" /\ status = "open" /\ waiter /\ ~draftChanged
  /\ draftChanged' = TRUE
  /\ UNCHANGED <<kind, status, waiter, hold, outcome>>

YouApprove ==
  /\ status = "open" /\ kind = "gate" /\ hold = "no"
  /\ status' = "answered" /\ waiter' = FALSE
  /\ outcome' = IF ~waiter THEN "told" ELSE IF draftChanged THEN "refused" ELSE "sent"
  /\ UNCHANGED <<kind, hold, draftChanged>>

YouAnswer ==
  /\ status = "open" /\ kind \in {"wait", "later"} /\ hold = "no"
  /\ status' = "answered" /\ waiter' = FALSE /\ outcome' = "told"
  /\ UNCHANGED <<kind, hold, draftChanged>>

YouDecline ==
  /\ status = "open" /\ kind = "gate" /\ hold = "no"
  /\ status' = "answered" /\ waiter' = FALSE /\ outcome' = "told"
  /\ UNCHANGED <<kind, hold, draftChanged>>

YouTypeInstead ==
  /\ status = "open" /\ kind = "later"
  /\ status' = "closed" /\ outcome' = "told"
  /\ UNCHANGED <<kind, waiter, hold, draftChanged>>

TimesOut ==
  /\ status = "open" /\ waiter
  /\ status' = "closed" /\ waiter' = FALSE
  /\ UNCHANGED <<kind, hold, draftChanged, outcome>>

YouPressStop ==
  /\ status = "open" /\ waiter
  /\ status' = "closed" /\ waiter' = FALSE
  /\ UNCHANGED <<kind, hold, draftChanged, outcome>>

\* cards.release(botId) ends the wait without closing the card; only give-back closes it,
\* and only the card you took over from.
TakeOverFromCard ==
  /\ status = "open" /\ kind = "wait" /\ hold = "no"
  /\ hold' = "card" /\ waiter' = FALSE
  /\ UNCHANGED <<kind, status, draftChanged, outcome>>

TakeOverFromScreenButton ==
  /\ status = "open" /\ kind \in {"wait", "gate"} /\ hold = "no"
  /\ hold' = "button" /\ waiter' = FALSE
  /\ UNCHANGED <<kind, status, draftChanged, outcome>>

GiveBack ==
  /\ hold # "no"
  /\ hold' = "no"
  /\ IF hold = "card"
       THEN status' = "answered" /\ outcome' = "told"
       ELSE UNCHANGED <<status, outcome>>
  /\ UNCHANGED <<kind, waiter, draftChanged>>

\* Startup closes WAITING_CARDS only: blocked and sign-in cards. Approvals stay up.
ChittiRestarts ==
  /\ status = "open" /\ kind # "later"
  /\ hold' = "no" /\ waiter' = FALSE
  /\ status' = IF kind = "wait" THEN "closed" ELSE status
  /\ UNCHANGED <<kind, draftChanged, outcome>>

Done ==
  /\ status \in {"answered", "closed"}
  /\ UNCHANGED vars

Next ==
  \/ BotPostsWaitingCard \/ BotAsksToSend \/ BotPostsLaterCard \/ DraftChanges
  \/ YouApprove \/ YouAnswer \/ YouDecline \/ YouTypeInstead \/ TimesOut \/ YouPressStop
  \/ TakeOverFromCard \/ TakeOverFromScreenButton \/ GiveBack \/ ChittiRestarts \/ Done

\* A card on screen always has something behind it: a tool call waiting, your take-over,
\* or, for a question or request_approval, a bot that will hear your answer as a message.
NoDeadCards == (status = "open" /\ kind # "later") => (waiter \/ hold # "no")
\* A send goes out only if the draft is what you saw.
SendsOnlyWhatYouSaw == outcome = "sent" => ~draftChanged
\* A card that can send never sends once it's closed.
SendsOnlyOnApproval == outcome = "sent" => kind = "gate"
====

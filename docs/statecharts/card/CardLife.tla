---- MODULE CardLife ----
\* One card. Mirrors apps/server/src/cards/cards.ts (ask, release, deliver), the card.answer,
\* turn.stop, screen.take and screen.give cases (closeHeldCards) and the startup loop in apps/server/src/app.ts,
\* endedCards() in packages/core/src/state.logic.ts, and the draft re-read in connections/gatewayTools.ts.
\* kind: "wait" is a blocked or sign-in card, its tool call waits.
\*       "gate" is an approval through cards.ask (send mail, plugin rule on Ask), its tool call waits too.
\*       "later" is ask_question, show_card with answer blocks, or request_approval; the tool returns at once.
\* cards.ask marks the card item waits: true, so "wait" and "gate" cards carry it and "later" cards don't.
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

\* Stop closes the cards still waiting and the cards a take-over is holding for that bot.
YouPressStop ==
  /\ status = "open" /\ (waiter \/ hold # "no")
  /\ status' = "closed" /\ waiter' = FALSE
  /\ UNCHANGED <<kind, hold, draftChanged, outcome>>

\* cards.release(botId) ends the wait without closing the card, and the take-over holds every card it released,
\* plus the card it started from.
TakeOverFromCard ==
  /\ status = "open" /\ kind = "wait" /\ hold = "no"
  /\ hold' = "card" /\ waiter' = FALSE
  /\ UNCHANGED <<kind, status, draftChanged, outcome>>

TakeOverFromScreenButton ==
  /\ status = "open" /\ kind \in {"wait", "gate"} /\ hold = "no"
  /\ hold' = "button" /\ waiter' = FALSE
  /\ UNCHANGED <<kind, status, draftChanged, outcome>>

\* Give back answers a held blocked or sign-in card "took over" and closes a held approval,
\* whichever button the take-over started from.
GiveBack ==
  /\ hold # "no"
  /\ hold' = "no"
  /\ IF status = "open" /\ kind = "wait"
       THEN status' = "answered" /\ outcome' = "told"
       ELSE IF status = "open"
         THEN status' = "closed" /\ UNCHANGED outcome
         ELSE UNCHANGED <<status, outcome>>
  /\ UNCHANGED <<kind, waiter, draftChanged>>

\* Closing the take-over without Give back closes every held card.
YouCloseTakeOver ==
  /\ hold # "no"
  /\ hold' = "no"
  /\ status' = IF status = "open" THEN "closed" ELSE status
  /\ UNCHANGED <<kind, waiter, draftChanged, outcome>>

\* Startup closes every open card with waits: true, so blocked, sign-in and cards.ask approvals.
ChittiRestarts ==
  /\ status = "open" /\ kind # "later"
  /\ hold' = "no" /\ waiter' = FALSE
  /\ status' = "closed"
  /\ UNCHANGED <<kind, draftChanged, outcome>>

Done ==
  /\ status \in {"answered", "closed"}
  /\ UNCHANGED vars

Next ==
  \/ BotPostsWaitingCard \/ BotAsksToSend \/ BotPostsLaterCard \/ DraftChanges
  \/ YouApprove \/ YouAnswer \/ YouDecline \/ YouTypeInstead \/ TimesOut \/ YouPressStop
  \/ TakeOverFromCard \/ TakeOverFromScreenButton \/ GiveBack \/ YouCloseTakeOver \/ ChittiRestarts \/ Done

\* A card on screen always has something behind it: a tool call waiting, your take-over,
\* or, for a question, show_card or request_approval, a bot that will hear your answer as a message.
NoDeadCards == (status = "open" /\ kind # "later") => (waiter \/ hold # "no")
\* A send goes out only if the draft is what you saw.
SendsOnlyWhatYouSaw == outcome = "sent" => ~draftChanged
\* A card that can send never sends once it's closed.
SendsOnlyOnApproval == outcome = "sent" => kind = "gate"
====

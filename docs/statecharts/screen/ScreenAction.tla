---- MODULE ScreenAction ----
EXTENDS Naturals

VARIABLES holder, permit, afterWrite, phase, acted, navigated, answers, calls, turnEnded
vars == <<holder, permit, afterWrite, phase, acted, navigated, answers, calls, turnEnded>>

Tabs == {"blockedTab", "otherTab"}

Init ==
  /\ holder \in {"free", "other"}
  /\ permit = FALSE
  /\ afterWrite = FALSE
  /\ phase = "ready"
  /\ acted = FALSE
  /\ navigated = FALSE
  /\ answers = FALSE
  /\ calls = 0
  /\ turnEnded = FALSE

Acquire ==
  /\ holder = "free"
  /\ ~turnEnded
  /\ holder' = "bot"
  /\ permit' = TRUE
  /\ UNCHANGED <<afterWrite, phase, acted, navigated>>

TakeOver ==
  /\ holder # "you"
  /\ holder' = "you"
  /\ permit' = FALSE
  /\ acted' = FALSE
  /\ navigated' = FALSE
  /\ UNCHANGED <<afterWrite, phase>>

GiveBack ==
  /\ holder \in {"you", "other"}
  /\ holder' = "free"
  /\ UNCHANGED <<permit, afterWrite, phase, acted, navigated>>

Release ==
  /\ holder = "bot"
  /\ holder' = "free"
  /\ permit' = FALSE
  /\ acted' = FALSE
  /\ navigated' = FALSE
  /\ UNCHANGED <<afterWrite, phase>>

CanAct == holder = "bot" /\ permit

Dispatch ==
  /\ CanAct
  /\ phase = "ready"
  /\ acted' = TRUE
  /\ UNCHANGED <<holder, permit, afterWrite, phase, navigated>>

ObserveWrite ==
  /\ acted
  /\ phase = "ready"
  /\ afterWrite' = TRUE
  /\ navigated' = FALSE
  /\ UNCHANGED <<holder, permit, phase, acted>>

DetectFailure ==
  /\ CanAct
  /\ phase = "ready"
  /\ phase' \in {"loading", "reattach"}
  /\ UNCHANGED <<holder, permit, afterWrite, acted, navigated>>

FinishLoading ==
  /\ CanAct
  /\ phase = "loading"
  /\ phase' \in {"ready", "reattach"}
  /\ UNCHANGED <<holder, permit, afterWrite, acted, navigated>>

Reattach ==
  /\ CanAct
  /\ phase = "reattach"
  /\ phase' \in IF afterWrite THEN {"recovered", "blocked"} ELSE {"recovered", "reload"}
  /\ UNCHANGED <<holder, permit, afterWrite, acted, navigated>>

Reload ==
  /\ CanAct
  /\ ~afterWrite
  /\ phase = "reload"
  /\ phase' \in {"recovered", "reopen"}
  /\ navigated' = TRUE
  /\ UNCHANGED <<holder, permit, afterWrite, acted>>

Reopen ==
  /\ CanAct
  /\ ~afterWrite
  /\ phase = "reopen"
  /\ phase' \in {"recovered", "blocked"}
  /\ navigated' = TRUE
  /\ UNCHANGED <<holder, permit, afterWrite, acted>>

ChromeAnswersAgain ==
  /\ ~answers
  /\ answers' = TRUE
  /\ UNCHANGED <<holder, permit, afterWrite, phase, acted, navigated>>

Recheck(askedTab) ==
  /\ CanAct
  /\ phase = "blocked"
  /\ calls' = 1 - calls
  /\ phase' = IF answers THEN "recovered" ELSE "blocked"
  /\ UNCHANGED <<holder, permit, afterWrite, acted, navigated, answers, turnEnded>>

OtherTab ==
  /\ CanAct
  /\ phase = "blocked"
  /\ acted' = TRUE
  /\ UNCHANGED <<holder, permit, afterWrite, phase, navigated, answers, calls, turnEnded>>

OtherTabCanProceed == (CanAct /\ phase = "blocked") => ENABLED OtherTab

AnyRecheck == \E askedTab \in Tabs : Recheck(askedTab)

EndBlockedTurn ==
  /\ phase = "blocked" /\ holder \in {"free", "other"} /\ ~turnEnded
  /\ turnEnded' = TRUE /\ phase' = "ready"
  /\ UNCHANGED <<holder, permit, afterWrite, acted, navigated, answers, calls>>

StartNextTurn ==
  /\ turnEnded /\ turnEnded' = FALSE
  /\ UNCHANGED <<holder, permit, afterWrite, phase, acted, navigated, answers, calls>>

Steps == Acquire \/ TakeOver \/ GiveBack \/ Release \/ Dispatch \/ ObserveWrite \/ DetectFailure \/ FinishLoading \/ Reattach \/ Reload \/ Reopen

Next == \/ Steps /\ UNCHANGED <<answers, calls, turnEnded>>
        \/ ChromeAnswersAgain /\ UNCHANGED <<calls, turnEnded>>
        \/ AnyRecheck
        \/ OtherTab
        \/ EndBlockedTurn
        \/ StartNextTurn

Spec == Init /\ [][Next]_vars /\ WF_vars(Next) /\ SF_vars(AnyRecheck)
BotInputRequiresLease == acted => CanAct
RecoveryRequiresLease == navigated => CanAct
NoNavigationAfterWrite == afterWrite => ~navigated
TakeOverRevokesPermit == holder = "you" => ~permit
BlockedClosesWhenTurnEnds == turnEnded => phase # "blocked"
BlockedEndsWhenChromeAnswers == []<>CanAct => ((phase = "blocked" /\ answers) ~> phase # "blocked")


====

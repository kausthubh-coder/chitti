---- MODULE ScreenAction ----
EXTENDS Naturals

VARIABLES holder, permit, afterWrite, phase, acted, navigated, approvalOrigin, answers, calls
vars == <<holder, permit, afterWrite, phase, acted, navigated, approvalOrigin, answers, calls>>

Tabs == {"blockedTab", "otherTab"}

Init ==
  /\ holder \in {"free", "other"}
  /\ permit = FALSE
  /\ afterWrite = FALSE
  /\ phase = "ready"
  /\ acted = FALSE
  /\ navigated = FALSE
  /\ approvalOrigin = "none"
  /\ answers = FALSE
  /\ calls = 0

Acquire ==
  /\ holder = "free"
  /\ holder' = "bot"
  /\ permit' = TRUE
  /\ UNCHANGED <<afterWrite, phase, acted, navigated, approvalOrigin>>

TakeOver ==
  /\ holder # "you"
  /\ holder' = "you"
  /\ permit' = FALSE
  /\ acted' = FALSE
  /\ navigated' = FALSE /\ approvalOrigin' = "none"
  /\ UNCHANGED <<afterWrite, phase>>

GiveBack ==
  /\ holder \in {"you", "other"}
  /\ holder' = "free"
  /\ UNCHANGED <<permit, afterWrite, phase, acted, navigated, approvalOrigin>>

Release ==
  /\ holder = "bot"
  /\ holder' = "free"
  /\ permit' = FALSE
  /\ acted' = FALSE
  /\ navigated' = FALSE /\ approvalOrigin' = "none"
  /\ UNCHANGED <<afterWrite, phase>>

CanAct == holder = "bot" /\ permit

Dispatch ==
  /\ CanAct
  /\ phase = "ready"
  /\ acted' = TRUE
  /\ UNCHANGED <<holder, permit, afterWrite, phase, navigated, approvalOrigin>>

ObserveWrite ==
  /\ acted
  /\ phase = "ready"
  /\ afterWrite' = TRUE
  /\ navigated' = FALSE
  /\ UNCHANGED <<holder, permit, phase, acted, approvalOrigin>>

DetectFailure ==
  /\ CanAct
  /\ phase = "ready"
  /\ phase' \in {"loading", "reattach"}
  /\ UNCHANGED <<holder, permit, afterWrite, acted, navigated, approvalOrigin>>

FinishLoading ==
  /\ CanAct
  /\ phase = "loading"
  /\ phase' \in {"ready", "reattach"}
  /\ UNCHANGED <<holder, permit, afterWrite, acted, navigated, approvalOrigin>>

Reattach ==
  /\ CanAct
  /\ phase = "reattach"
  /\ phase' \in IF afterWrite THEN {"recovered", "blocked"} ELSE {"recovered", "reload"}
  /\ UNCHANGED <<holder, permit, afterWrite, acted, navigated, approvalOrigin>>

Reload ==
  /\ CanAct
  /\ ~afterWrite
  /\ phase = "reload"
  /\ phase' \in {"recovered", "reopen"}
  /\ navigated' = TRUE
  /\ UNCHANGED <<holder, permit, afterWrite, acted, approvalOrigin>>

Reopen ==
  /\ CanAct
  /\ ~afterWrite
  /\ phase = "reopen"
  /\ phase' \in {"recovered", "blocked"}
  /\ navigated' = TRUE
  /\ UNCHANGED <<holder, permit, afterWrite, acted, approvalOrigin>>

ApprovedDispatch(origin) ==
  /\ CanAct
  /\ phase = "ready"
  /\ origin = "approvedSite"
  /\ acted' = TRUE /\ approvalOrigin' = origin
  /\ UNCHANGED <<holder, permit, afterWrite, phase, navigated>>

ChromeAnswersAgain ==
  /\ ~answers
  /\ answers' = TRUE
  /\ UNCHANGED <<holder, permit, afterWrite, phase, acted, navigated, approvalOrigin>>

Recheck(askedTab) ==
  /\ CanAct
  /\ phase = "blocked"
  /\ calls' = 1 - calls
  /\ phase' = IF answers THEN "recovered" ELSE "blocked"
  /\ UNCHANGED <<holder, permit, afterWrite, acted, navigated, approvalOrigin, answers>>

AnyRecheck == \E askedTab \in Tabs : Recheck(askedTab)

Steps == Acquire \/ TakeOver \/ GiveBack \/ Release \/ Dispatch \/ ObserveWrite \/ DetectFailure \/ FinishLoading \/ Reattach \/ Reload \/ Reopen
        \/ (\E origin \in {"approvedSite", "otherSite"} : ApprovedDispatch(origin))

Next == (Steps /\ UNCHANGED <<answers, calls>>) \/ (ChromeAnswersAgain /\ UNCHANGED calls) \/ AnyRecheck

Spec == Init /\ [][Next]_vars /\ WF_vars(Next) /\ SF_vars(AnyRecheck)
BotInputRequiresLease == acted => CanAct
RecoveryRequiresLease == navigated => CanAct
NoNavigationAfterWrite == afterWrite => ~navigated
TakeOverRevokesPermit == holder = "you" => ~permit
BlockedEndsWhenChromeAnswers == []<>CanAct => ((phase = "blocked" /\ answers) ~> phase # "blocked")

ApprovedInputRequiresLeaseAndOrigin == approvalOrigin # "none" => (CanAct /\ approvalOrigin = "approvedSite")

====

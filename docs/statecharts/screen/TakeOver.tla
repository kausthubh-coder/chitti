---- MODULE TakeOver ----
EXTENDS Naturals, FiniteSets, Sequences
\* One screen, two bots that can want it (their workers count as callers of their bot), Kausthubh,
\* and one need_you card. Mirrors apps/server/src/leases/leases.ts (waitForScreen),
\* screen/screenTools.ts (guard), harness/screenMcp.ts (act), commands.logic.ts (screen.take, screen.give)
\* and cards.ts need_you. The Mac has one caller at a time. One bot's Chrome is the case with one bot.
VARIABLES holder, call, told, lost, turn, card, linked, answers, answeredBy, hands, restarts

vars == <<holder, call, told, lost, turn, card, linked, answers, answeredBy, hands, restarts>>
Callers == {1, 2}
You == 3
Free == 0
MaxHands == 2

Init ==
  /\ holder = Free
  /\ call = [c \in Callers |-> "idle"]
  /\ told = [c \in Callers |-> 0]
  /\ lost = [c \in Callers |-> 0]
  /\ turn = [c \in Callers |-> "run"]
  /\ card = "none" /\ linked = FALSE /\ answers = 0 /\ answeredBy = "none"
  /\ hands = 0 /\ restarts = 0

\* act() asks the guard, which waits in waitForScreen without a time limit.
Ask(c) ==
  /\ turn[c] = "run" /\ call[c] = "idle" /\ ~(c = 1 /\ card = "open")
  /\ call' = [call EXCEPT ![c] = "waiting"]
  /\ UNCHANGED <<holder, told, lost, turn, card, linked, answers, answeredBy, hands, restarts>>

\* waitForScreen takes the lease, the guard sends "held" and the runtime gets the call.
Run(c) ==
  /\ call[c] = "waiting" /\ holder = Free
  /\ holder' = c /\ call' = [call EXCEPT ![c] = "running"]
  /\ UNCHANGED <<told, lost, turn, card, linked, answers, answeredBy, hands, restarts>>

Finish(c) ==
  /\ call[c] = "running" /\ holder = c
  /\ holder' = Free /\ call' = [call EXCEPT ![c] = "idle"]
  /\ UNCHANGED <<told, lost, turn, card, linked, answers, answeredBy, hands, restarts>>

\* screen.take revokes the permit. The guard sends "taken" and the runtime call is cancelled.
\* The turn, the worker and a waiting need_you stay as they were.
Take ==
  /\ holder # You /\ hands < MaxHands
  /\ holder' = You /\ hands' = hands + 1
  /\ call' = [c \in Callers |-> IF call[c] = "running" THEN "cut" ELSE call[c]]
  /\ lost' = [c \in Callers |-> IF call[c] = "running" THEN lost[c] + 1 ELSE lost[c]]
  /\ linked' = (card = "open")
  /\ UNCHANGED <<told, turn, card, answers, answeredBy, restarts>>

\* screen.give. "I'm done" and "I'm stuck" answer the card this takeover started from.
\* Closing the viewer gives the screen back and leaves the card open.
Give(closed) ==
  /\ holder = You /\ holder' = Free
  /\ IF linked /\ card = "open" /\ ~closed
       THEN card' = "answered" /\ answers' = answers + 1 /\ answeredBy' = IF closed THEN "closed" ELSE "done"
       ELSE UNCHANGED <<card, answers, answeredBy>>
  /\ linked' = FALSE
  /\ UNCHANGED <<call, told, lost, turn, hands, restarts>>

\* The cut call waits for the screen again, then returns a note to the same turn instead of running.
Hear(c) ==
  /\ call[c] = "cut" /\ holder = Free
  /\ told' = [told EXCEPT ![c] = @ + 1] /\ call' = [call EXCEPT ![c] = "idle"]
  /\ UNCHANGED <<holder, lost, turn, card, linked, answers, answeredBy, hands, restarts>>

NeedYou ==
  /\ turn[1] = "run" /\ call[1] = "idle" /\ card = "none"
  /\ card' = "open"
  /\ UNCHANGED <<holder, call, told, lost, turn, linked, answers, answeredBy, hands, restarts>>

\* The need_you call returns his answer to the bot.
CardReturns ==
  /\ card = "answered" /\ card' = "returned"
  /\ UNCHANGED <<holder, call, told, lost, turn, linked, answers, answeredBy, hands, restarts>>

\* turn.stop aborts the call, closes the card and ends a takeover of that bot's Chrome.
\* When he has the Mac for another bot too, he keeps it.
Stop(c) ==
  /\ turn[c] = "run"
  /\ turn' = [turn EXCEPT ![c] = "stopped"]
  /\ call' = [call EXCEPT ![c] = "idle"]
  /\ lost' = [lost EXCEPT ![c] = told[c]]
  /\ holder' \in (IF holder = c THEN {Free} ELSE IF holder = You THEN {You, Free} ELSE {holder})
  /\ card' = IF c = 1 /\ card \in {"open", "answered"} THEN "closed" ELSE card
  /\ linked' = (linked /\ c # 1)
  /\ UNCHANGED <<told, answers, answeredBy, hands, restarts>>

\* The harness and its calls end with the server. app.ts drops a bot's lease at start and keeps his.
\* A bot that carries on (SafeRestart.tla) keeps a card he isn't holding, open or just answered, and asks for it again
\* with need_you. Otherwise restartCards closes it, and the resumed bot asks anew.
Restart ==
  /\ restarts < 1 /\ restarts' = restarts + 1
  /\ call' = [c \in Callers |-> "idle"] /\ lost' = told
  /\ holder' = IF holder = You THEN You ELSE Free
  /\ card' \in (IF card \notin {"open", "answered"} THEN {card} ELSE IF linked THEN {"closed"} ELSE {card, "closed"})
  /\ linked' = FALSE
  /\ UNCHANGED <<told, turn, answers, answeredBy, hands>>

Rest == (\A c \in Callers : turn[c] = "stopped") /\ UNCHANGED vars

Next ==
  \/ \E c \in Callers : Ask(c) \/ Run(c) \/ Finish(c) \/ Hear(c) \/ Stop(c)
  \/ Take \/ (\E closed \in BOOLEAN : Give(closed)) \/ NeedYou \/ CardReturns \/ Restart \/ Rest

Spec == Init /\ [][Next]_vars
        /\ WF_vars(\E closed \in BOOLEAN : Give(closed)) /\ \A c \in Callers : SF_vars(Hear(c)) /\ WF_vars(Finish(c))

\* While he drives, no bot call runs.
StaysStillWhileYouDrive == holder = You => \A c \in Callers : call[c] # "running"
\* Two calls never use the screen at once.
OneAtATime == Cardinality({c \in Callers : call[c] = "running"}) <= 1
\* A cut call returns exactly one note, and until then it waits.
CutCallHearsOnce == \A c \in Callers : lost[c] = told[c] + (IF call[c] = "cut" THEN 1 ELSE 0)
\* The card hears one answer at most.
OneAnswer == answers <= 1 /\ (card \in {"answered", "returned"} => answers = 1)
\* Taking over or giving back never ends a turn. Only Stop does.
SameTurn == [][turn' # turn => \E c \in Callers : Stop(c)]_vars
\* The card is answered only by a give back that says so. Closing the viewer never answers it.
ClosingKeepsTheCard == answeredBy # "closed"
\* Only he, or Stop, ends his takeover. A restart never hands the screen back.
RestartKeepsHisScreen == [][Restart => (holder = You => holder' = You)]_vars
\* A cut call returns once he gives the screen back.
CutCallReturns == \A c \in Callers : call[c] = "cut" ~> call[c] # "cut"
====

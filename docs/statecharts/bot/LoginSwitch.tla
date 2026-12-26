---- MODULE LoginSwitch ----
\* One request with one irreversible action, over two ordered logins. Mirrors apps/server/src/bots/runner.ts
\* (runManager, retry, takeOut, recordLimits, waitForManager, recap) and selectCrew() in crew.logic.ts.
\* room is whether a login can really run; seen is what selectCrew() believes from saved limits and sign-in state.
\* logged is the action's step in the event log, written before the action runs; knows is what the running session was told.
EXTENDS Naturals

VARIABLES room, seen, request, at, logged, knows, acted, timer, notices, outs, restarts, silences
vars == <<room, seen, request, at, logged, knows, acted, timer, notices, outs, restarts, silences>>

Logins == {1, 2}
Ready == {l \in Logins : seen[l]}
First == IF 1 \in Ready THEN 1 ELSE 2

Init ==
  /\ room = [l \in Logins |-> TRUE] /\ seen = [l \in Logins |-> TRUE]
  /\ request = "waiting" /\ at = 0 /\ timer = TRUE
  /\ logged = FALSE /\ knows = FALSE /\ acted = 0 /\ notices = 0
  /\ outs = 0 /\ restarts = 0 /\ silences = 0

\* drain() and retry(): the first login believed ready runs the request, told what the log holds.
Start ==
  /\ request = "waiting" /\ Ready # {}
  /\ request' = "running" /\ at' = First /\ knows' = logged /\ timer' = FALSE /\ notices' = 0
  /\ UNCHANGED <<room, seen, logged, acted, outs, restarts, silences>>

\* waitForManager(): with every login out, one notice and a timer at the earliest return.
Wait ==
  /\ request = "waiting" /\ Ready = {} /\ (~timer \/ notices = 0)
  /\ timer' = TRUE /\ notices' = 1
  /\ UNCHANGED <<room, seen, request, at, logged, knows, acted, outs, restarts, silences>>

Act ==
  /\ request = "running" /\ room[at] /\ ~knows
  /\ logged' = TRUE /\ knows' = TRUE /\ acted' = acted + 1
  /\ UNCHANGED <<room, seen, request, at, timer, notices, outs, restarts, silences>>

Finish ==
  /\ request = "running" /\ room[at] /\ knows
  /\ request' = "done" /\ at' = 0
  /\ UNCHANGED <<room, seen, logged, knows, acted, timer, notices, outs, restarts, silences>>

\* A limit, an outage or a sign-out, at any moment.
RunsOut(l) ==
  /\ room[l] /\ outs < 3
  /\ room' = [room EXCEPT ![l] = FALSE] /\ outs' = outs + 1
  /\ UNCHANGED <<seen, request, at, logged, knows, acted, timer, notices, restarts, silences>>

\* watchSilence(): a model that sends nothing for ten minutes is stopped between two calls. The same login gets the
\* request once more, told what the log holds; a second silence ends it with a message to him.
GoesSilent ==
  /\ request = "running" /\ room[at]
  /\ silences' = silences + 1 /\ at' = 0
  /\ request' = IF silences = 0 THEN "waiting" ELSE "stopped"
  /\ UNCHANGED <<room, seen, logged, knows, acted, timer, notices, outs, restarts>>

\* takeOut(): only the login that failed is taken out, and the same request waits for the next pick.
CutOff ==
  /\ request = "running" /\ ~room[at]
  /\ seen' = [seen EXCEPT ![at] = FALSE] /\ request' = "waiting" /\ at' = 0
  /\ UNCHANGED <<room, logged, knows, acted, timer, notices, outs, restarts, silences>>

Resets(l) ==
  /\ ~room[l]
  /\ room' = [room EXCEPT ![l] = TRUE]
  /\ UNCHANGED <<seen, request, at, logged, knows, acted, timer, notices, outs, restarts, silences>>

\* The saved limit has ended, or refreshLimits() read the account again.
SeenAgain(l) ==
  /\ room[l] /\ ~seen[l]
  /\ seen' = [seen EXCEPT ![l] = TRUE]
  /\ UNCHANGED <<room, request, at, logged, knows, acted, timer, notices, outs, restarts, silences>>

\* The queue, the limits and the steps are in the event log. The timer and the running session's memory are not.
Restart ==
  /\ restarts < 2 /\ request \notin {"done", "stopped"}
  /\ request' = "waiting" /\ at' = 0 /\ knows' = FALSE /\ timer' = FALSE /\ restarts' = restarts + 1 /\ silences' = 0
  /\ UNCHANGED <<room, seen, logged, acted, notices, outs>>

Next ==
  \/ Start \/ Wait \/ Act \/ Finish \/ CutOff \/ GoesSilent \/ Restart
  \/ \E l \in Logins : RunsOut(l) \/ Resets(l) \/ SeenAgain(l)

Spec == Init /\ [][Next]_vars /\ WF_vars(Start) /\ WF_vars(Wait) /\ WF_vars(Act) /\ WF_vars(Finish) /\ WF_vars(CutOff)
             /\ \A l \in Logins : WF_vars(Resets(l)) /\ WF_vars(SeenAgain(l))

ActsOnce == acted <= 1
SilentWhileOneHasRoom == notices > 0 => request = "waiting"
OnlyTheSpentLoginIsSkipped == [][\A l \in Logins : (seen[l] /\ ~seen'[l]) => ~room[l]]_vars
StopsOnlyAfterTwoSilences == request = "stopped" => silences = 2
RequestIsAnswered == <>(request \in {"done", "stopped"})
====

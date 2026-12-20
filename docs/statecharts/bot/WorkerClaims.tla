---- MODULE WorkerClaims ----
EXTENDS FiniteSets, Naturals
VARIABLES running, stopping, claims, revision, attempt, staleReport
vars == <<running, stopping, claims, revision, attempt, staleReport>>
Workers == {"first", "second"}
Resources == {"account", "form"}

Init == /\ running = {} /\ stopping = {}
        /\ claims = [w \in Workers |-> {}]
        /\ revision = [w \in Workers |-> 0]
        /\ attempt = revision
        /\ staleReport = FALSE

\* runner.work reserves the added keys before cancelling the previous attempt.
Assign(w, keys) ==
  /\ w \notin stopping
  /\ revision[w] < 2
  /\ \A other \in running \ {w} : claims[other] \cap keys = {}
  /\ claims' = [claims EXCEPT ![w] = @ \cup keys]
  /\ revision' = [revision EXCEPT ![w] = IF w \in running THEN @ + 1 ELSE 0]
  /\ running' = running \cup {w}
  /\ UNCHANGED <<stopping, attempt, staleReport>>

Stop(w) ==
  /\ w \in running
  /\ stopping' = stopping \cup {w}
  /\ UNCHANGED <<running, claims, revision, attempt, staleReport>>

\* startWorker waits for the old run to exit, then takes the latest revision.
Replace(w) ==
  /\ w \in running \ stopping
  /\ attempt[w] # revision[w]
  /\ attempt' = [attempt EXCEPT ![w] = revision[w]]
  /\ UNCHANGED <<running, stopping, claims, revision, staleReport>>

\* Only finishWorker releases claims. Stop discards even a late success.
EndWork(w) ==
  /\ w \in running
  /\ w \in stopping \/ attempt[w] = revision[w]
  /\ staleReport' = (w \notin stopping /\ attempt[w] # revision[w])
  /\ running' = running \ {w}
  /\ stopping' = stopping \ {w}
  /\ claims' = [claims EXCEPT ![w] = {}]
  /\ revision' = [revision EXCEPT ![w] = 0]
  /\ attempt' = [attempt EXCEPT ![w] = 0]

Next == \E w \in Workers : Stop(w) \/ Replace(w) \/ EndWork(w) \/ (\E keys \in SUBSET Resources : Assign(w, keys))
Spec == Init /\ [][Next]_vars
OneOwner == claims["first"] \cap claims["second"] = {}
FinishedReleases == \A w \in Workers \ running : claims[w] = {}
OnlyCurrentRevisionReports == ~staleReport
====

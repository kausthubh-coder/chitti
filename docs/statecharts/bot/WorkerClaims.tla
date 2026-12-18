---- MODULE WorkerClaims ----
EXTENDS FiniteSets
VARIABLES running, stopping, claims
vars == <<running, stopping, claims>>
Workers == {"first", "second"}
Resources == {"account", "form"}

Init == /\ running = {} /\ stopping = {}
        /\ claims = [w \in Workers |-> {}]

Assign(w, keys) ==
  /\ w \notin stopping
  /\ \A other \in running \ {w} : claims[other] \cap keys = {}
  /\ claims' = [claims EXCEPT ![w] = @ \cup keys]
  /\ running' = running \cup {w}
  /\ UNCHANGED stopping

Stop(w) ==
  /\ w \in running
  /\ stopping' = stopping \cup {w}
  /\ UNCHANGED <<running, claims>>

EndWork(w) ==
  /\ w \in running
  /\ running' = running \ {w}
  /\ stopping' = stopping \ {w}
  /\ claims' = [claims EXCEPT ![w] = {}]

Next == \E w \in Workers : Stop(w) \/ EndWork(w) \/ (\E keys \in SUBSET Resources : Assign(w, keys))
Spec == Init /\ [][Next]_vars
OneOwner == claims["first"] \cap claims["second"] = {}
FinishedReleases == \A w \in Workers \ running : claims[w] = {}
====

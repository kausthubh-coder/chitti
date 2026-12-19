---- MODULE BrowserQueue ----
EXTENDS Sequences, FiniteSets, Naturals
VARIABLES queue, active, pending, human, revoked
vars == <<queue, active, pending, human, revoked>>
Workers == {1, 2, 3}
Members(q) == {q[i] : i \in 1..Len(q)}
Init == /\ queue = <<>> /\ active = {} /\ pending = Workers
        /\ human = FALSE /\ revoked = {}

\* holdBrowser in leases.ts registers even waiting permits for revocation.
Join(w) == /\ ~human /\ w \in pending
           /\ queue' = Append(queue, w) /\ pending' = pending \ {w}
           /\ UNCHANGED <<human, active, revoked>>

Begin(w) == /\ w \in Members(queue) \ active /\ w = Head(queue)
            /\ w \notin revoked /\ active' = active \cup {w}
            /\ UNCHANGED <<human, queue, pending, revoked>>

\* End includes disconnect, timeout and cancellation. A result check stays in the same action.
End(w) == /\ w \in Members(queue)
          /\ queue' = SelectSeq(queue, LAMBDA x : x # w)
          /\ active' = active \ {w}
          /\ UNCHANGED <<human, pending, revoked>>

Take == /\ ~human /\ human' = TRUE /\ revoked' = revoked \cup Members(queue)
        /\ active' = {} /\ UNCHANGED <<pending, queue>>
Give == /\ human /\ human' = FALSE /\ UNCHANGED <<active, queue, pending, revoked>>
Next == Take \/ Give \/ (\E w \in Workers : Join(w) \/ Begin(w) \/ End(w))
Spec == Init /\ [][Next]_vars
OneWriter == Cardinality(active) <= 1
InOrder == \A w \in active : Len(queue) > 0 /\ w = Head(queue)
NoStaleInput == active \cap revoked = {} /\ (human => active = {})
====

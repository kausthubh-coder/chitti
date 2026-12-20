---- MODULE MemoryRefresh ----
EXTENDS Naturals, Sequences
VARIABLES generation, allowed, snapshots, seen, pending, context
access == <<generation, allowed>>
session == <<snapshots, seen, pending, context>>
vars == <<access, session>>
Current == IF allowed THEN generation ELSE 0

Init == /\ generation = 1 /\ allowed \in BOOLEAN
        /\ snapshots = <<Current>> /\ seen = 1 /\ pending = {} /\ context = Current

ChangeGrant ==
  /\ allowed' = ~allowed
  /\ UNCHANGED <<generation, session>>

\* bot.deleted strips grants. A new bot with the same name has a different createdSeq.
ReplaceSource ==
  /\ generation = 1 /\ generation' = 2 /\ allowed' = FALSE
  /\ UNCHANGED session

\* runner.send waits for the prior steer before sampling the current grants.
Send ==
  /\ pending = {}
  /\ Len(snapshots) < 3
  /\ LET reset == snapshots[seen] # Current
     IN context' = IF reset THEN Current ELSE context
  /\ snapshots' = Append(snapshots, Current)
  /\ pending' = pending \cup {Len(snapshots')}
  /\ UNCHANGED <<access, seen>>

Acknowledge(i) ==
  /\ i \in pending
  /\ seen' = IF i > seen THEN i ELSE seen
  /\ pending' = pending \ {i}
  /\ UNCHANGED <<access, snapshots, context>>

Next == ChangeGrant \/ ReplaceSource \/ Send \/ (\E i \in pending : Acknowledge(i))
RefreshOnAccessChange == context = snapshots[Len(snapshots)]
SeenNeverRewinds == \A i \in DOMAIN snapshots \ pending : i <= seen
====

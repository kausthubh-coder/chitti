---- MODULE ReviewLifetime ----
VARIABLES decision, expired, claimed, running, cleaned
vars == <<decision, expired, claimed, running, cleaned>>

Init == /\ decision = "open" /\ expired = FALSE /\ claimed = FALSE /\ running = TRUE /\ cleaned = FALSE

Answer == /\ decision = "open" /\ ~expired
          /\ decision' \in {"approve", "decline", "withdraw"}
          /\ UNCHANGED <<expired, claimed, running>> /\ cleaned' = FALSE

Claim == /\ decision = "approve" /\ ~expired /\ ~claimed /\ running
         /\ claimed' = TRUE /\ UNCHANGED <<decision, expired, running>> /\ cleaned' = FALSE

Expire == /\ ~expired /\ expired' = TRUE
          /\ UNCHANGED <<decision, claimed, running>> /\ cleaned' = FALSE

\* hasPendingTabApproval in screenApproval.ts, evaluated at sweep and service restart in browsers.ts.
Keep == ~expired /\ (decision = "open" \/ (decision = "approve" /\ ~claimed))
Cleanup == /\ running /\ running' = Keep /\ cleaned' = TRUE
           /\ UNCHANGED <<decision, expired, claimed>>

Next == Answer \/ Claim \/ Expire \/ Cleanup \/ (~running /\ UNCHANGED vars)
WaitingKeepsTab == (decision = "open" /\ ~expired) => running
ApprovedKeepsTab == (decision = "approve" /\ ~expired /\ ~claimed) => running
CleanupReleasesTab == (cleaned /\ (expired \/ claimed \/ decision \in {"decline", "withdraw"})) => ~running
====

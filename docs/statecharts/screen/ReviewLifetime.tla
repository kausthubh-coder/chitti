---- MODULE ReviewLifetime ----
VARIABLES decision, expired, claimed, running, cleaned, retried
vars == <<decision, expired, claimed, running, cleaned, retried>>

Init == /\ decision = "open" /\ expired = FALSE /\ claimed = FALSE /\ running = TRUE /\ cleaned = FALSE /\ retried = "none"

Answer == /\ decision = "open" /\ ~expired
          /\ decision' \in {"approve", "decline", "withdraw"}
          /\ UNCHANGED <<expired, claimed, running>> /\ cleaned' = FALSE /\ retried' = "none"

Claim == /\ decision = "approve" /\ ~expired /\ ~claimed /\ running
         /\ claimed' = TRUE /\ UNCHANGED <<decision, expired, running>> /\ cleaned' = FALSE /\ retried' = "none"

Expire == /\ ~expired /\ expired' = TRUE
          /\ UNCHANGED <<decision, claimed, running>> /\ cleaned' = FALSE /\ retried' = "none"

\* hasPendingTabApproval in screenApproval.ts, evaluated at sweep and service restart in browsers.ts.
Keep == ~expired /\ (decision = "open" \/ (decision = "approve" /\ ~claimed))
Cleanup == /\ running /\ running' = Keep /\ cleaned' = TRUE /\ retried' = "none"
           /\ UNCHANGED <<decision, expired, claimed>>

Repeat ==
  /\ running
  /\ retried' = IF Keep THEN "reuse" ELSE "new"
  /\ UNCHANGED <<decision, expired, claimed, running, cleaned>>

Next == Repeat \/ Answer \/ Claim \/ Expire \/ Cleanup \/ (~running /\ UNCHANGED vars)
WaitingKeepsTab == (decision = "open" /\ ~expired) => running
ApprovedKeepsTab == (decision = "approve" /\ ~expired /\ ~claimed) => running
CleanupReleasesTab == (cleaned /\ (expired \/ claimed \/ decision \in {"decline", "withdraw"})) => ~running
ExactRetryKeepsDecision == (retried = "reuse" => ~expired /\ ~claimed /\ decision \in {"open", "approve"})
                            /\ (retried = "new" => expired \/ claimed \/ decision \in {"decline", "withdraw"})
====

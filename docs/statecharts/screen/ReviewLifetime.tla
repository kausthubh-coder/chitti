---- MODULE ReviewLifetime ----
VARIABLES decision, expired, claimed, running, cleaned, retried, written
vars == <<decision, expired, claimed, running, cleaned, retried, written>>

Init == /\ decision = "open" /\ expired = FALSE /\ claimed = FALSE /\ running = TRUE /\ cleaned = FALSE /\ retried = "none" /\ written = FALSE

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

\* cards.ts request_approval and eventLog.ts writtenSince check the same proposal after a refusal.
WriteAgain(private) ==
  /\ decision = "decline" /\ ~written
  /\ written' = ~private /\ retried' = "none"
  /\ UNCHANGED <<decision, expired, claimed, running, cleaned>>

Retry == IF decision = "decline" /\ ~written THEN "refuse" ELSE IF Keep THEN "reuse" ELSE "new"
Repeat ==
  /\ running /\ retried' = Retry
  /\ UNCHANGED <<decision, expired, claimed, running, cleaned>>

ReopenAndRetry ==
  /\ ~running /\ decision = "decline"
  /\ running' = TRUE /\ cleaned' = FALSE /\ retried' = Retry
  /\ UNCHANGED <<decision, expired, claimed, written>>

Next == (\E private \in BOOLEAN : WriteAgain(private)) \/ ReopenAndRetry
        \/ ((Repeat \/ Answer \/ Claim \/ Expire \/ Cleanup) /\ UNCHANGED written)
        \/ (~running /\ UNCHANGED vars)
WaitingKeepsTab == (decision = "open" /\ ~expired) => running
ApprovedKeepsTab == (decision = "approve" /\ ~expired /\ ~claimed) => running
CleanupReleasesTab == (cleaned /\ (expired \/ claimed \/ decision \in {"decline", "withdraw"})) => ~running
ExactRetryKeepsDecision == (retried = "reuse" => ~expired /\ ~claimed /\ decision \in {"open", "approve"})
                            /\ (retried = "new" => expired \/ claimed \/ decision \in {"decline", "withdraw"})
RefusalSurvivesRestart == retried # "none" => ((retried = "refuse") = (decision = "decline" /\ ~written))
====

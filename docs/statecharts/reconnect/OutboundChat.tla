---- MODULE OutboundChat ----
VARIABLES scope, phase, rows, accepted, typing, draft, sentId, badRetry
vars == <<scope, phase, rows, accepted, typing, draft, sentId, badRetry>>
Scopes == {"same", "user", "device", "ledger", "bot"}
Receipts == {"missing", "unknown", "accepted", "rejected"}

\* deliveryStorage restores two pending sends. Follow one while the user types another draft.
Init ==
  /\ scope \in Scopes /\ phase = "reload" /\ rows = {"first", "second"}
  /\ accepted = {} /\ typing = FALSE /\ draft = "" /\ sentId = "" /\ badRetry = FALSE

Connect ==
  /\ phase = "reload"
  /\ phase' = IF scope = "same" THEN "checking" ELSE "closed"
  /\ rows' = IF scope = "same" THEN rows ELSE {}
  /\ UNCHANGED <<scope, accepted, typing, draft, sentId, badRetry>>

TypeNext ==
  /\ phase \notin {"reload", "closed"} /\ ~typing
  /\ typing' = TRUE /\ draft' = "next"
  /\ UNCHANGED <<scope, phase, rows, accepted, sentId, badRetry>>

\* delivery.check only accepts a retry from the missing state. The user presses Check for an unknown result.
Press ==
  /\ phase \in {"unknown", "missing"}
  /\ phase' = IF phase = "missing" THEN "retry" ELSE "checking"
  /\ UNCHANGED <<scope, rows, accepted, typing, draft, sentId, badRetry>>

\* A connection or bot replacement invalidates a check while the receipt request waits.
ChangeScope ==
  /\ phase \in {"checking", "retry"}
  /\ scope' \in Scopes \ {"same"}
  /\ UNCHANGED <<phase, rows, accepted, typing, draft, sentId, badRetry>>

\* The fresh receipt read and sendChatOnce dispatch have no intervening wait.
Result(receipt) ==
  /\ phase \in {"checking", "retry"} /\ scope = "same" /\ "first" \in rows
  /\ LET send == phase = "retry" /\ receipt = "missing"
     IN /\ sentId' = IF send THEN "first" ELSE sentId
        /\ badRetry' = (send /\ (phase # "retry" \/ receipt # "missing" \/ scope # "same"))
        /\ phase' = IF send THEN "sending" ELSE receipt
  /\ rows' = IF receipt = "accepted" THEN rows \ {"first"} ELSE rows
  /\ accepted' = IF receipt = "accepted" THEN accepted \cup {"first"} ELSE accepted
  /\ UNCHANGED <<scope, typing, draft>>

\* settle ignores a different command ID and removes only the matching row.
LateReceipt(id) ==
  /\ phase \in {"sending", "checking", "retry", "unknown", "missing"} /\ scope = "same"
  /\ phase' = IF id = "first" THEN "accepted" ELSE phase
  /\ rows' = rows \ {id}
  /\ accepted' = accepted \cup {id}
  /\ UNCHANGED <<scope, typing, draft, sentId, badRetry>>

Refresh ==
  /\ phase = "sending" /\ phase' = "checking"
  /\ UNCHANGED <<scope, rows, accepted, typing, draft, sentId, badRetry>>

Next == Connect \/ TypeNext \/ Press \/ ChangeScope \/ Refresh
        \/ (\E receipt \in Receipts : Result(receipt))
        \/ (\E id \in {"first", "second"} : LateReceipt(id))
        \/ ((scope # "same" \/ phase \in {"accepted", "rejected", "closed"}) /\ UNCHANGED vars)

RetryNeedsFreshMiss == ~badRetry
SameCommandId == sentId \in {"", "first"}
MatchingReceiptOnly == scope = "same" => rows = ({"first", "second"} \ accepted)
KeepNewDraft == typing => draft = "next"
====

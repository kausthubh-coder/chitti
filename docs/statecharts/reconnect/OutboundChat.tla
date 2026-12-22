---- MODULE OutboundChat ----
EXTENDS Naturals
VARIABLES scope, phase, rows, sent, wire, runs, answers, typing, draft, wrongScope, cuts
vars == <<scope, phase, rows, sent, wire, runs, answers, typing, draft, wrongScope, cuts>>
Scopes == {"same", "user", "device", "ledger", "bot"}
Messages == {"first", "second"}
Answered(m) == \E answer \in {"accepted", "rejected"} : <<m, answer>> \in answers

\* deliveryStorage restores two pending sends. The Mac may have run either one before the page reloaded.
Init ==
  /\ scope \in Scopes /\ phase = "away" /\ rows = Messages /\ sent = {}
  /\ wire = {} /\ answers \in {{}, {<<"first", "accepted">>}, {<<"first", "rejected">>}}
  /\ runs = [m \in Messages |-> IF Answered(m) THEN 1 ELSE 0]
  /\ typing = FALSE /\ draft = "" /\ wrongScope = FALSE /\ cuts = 0

\* delivery.sync compares the user, device, ledger and bot, then dispatches every pending row with its own ID.
Connect ==
  /\ phase = "away" /\ phase' = "online"
  /\ rows' = IF scope = "same" THEN rows ELSE {}
  /\ sent' = rows'
  /\ wire' = sent'
  /\ wrongScope' = (wrongScope \/ (scope # "same" /\ wire' # {}))
  /\ UNCHANGED <<scope, runs, answers, typing, draft, cuts>>

\* eventLog.commit runs a command ID once and answers a repeat from the saved receipt.
Run(m) ==
  /\ m \in wire /\ ~Answered(m) /\ wire' = wire \ {m}
  /\ runs' = [runs EXCEPT ![m] = @ + 1]
  /\ \E answer \in {"accepted", "rejected"} : answers' = answers \cup {<<m, answer>>}
  /\ UNCHANGED <<scope, phase, rows, sent, typing, draft, wrongScope, cuts>>
Repeat(m) ==
  /\ m \in wire /\ Answered(m) /\ wire' = wire \ {m}
  /\ UNCHANGED <<scope, phase, rows, sent, runs, answers, typing, draft, wrongScope, cuts>>

\* settle removes an accepted row and keeps a rejected one for Edit.
Receipt(m) ==
  /\ phase = "online" /\ m \in sent /\ m \notin wire
  /\ sent' = sent \ {m}
  /\ rows' = IF <<m, "accepted">> \in answers THEN rows \ {m} ELSE rows
  /\ UNCHANGED <<scope, phase, wire, runs, answers, typing, draft, wrongScope, cuts>>

\* A dropped line loses receipts. A command already on the wire may still reach the Mac.
Cut ==
  /\ phase = "online" /\ cuts < 2 /\ cuts' = cuts + 1 /\ phase' = "away"
  /\ sent' = {} /\ wire' \in SUBSET wire
  /\ UNCHANGED <<scope, rows, runs, answers, typing, draft, wrongScope>>

TypeNext ==
  /\ ~typing /\ typing' = TRUE /\ draft' = "next"
  /\ UNCHANGED <<scope, phase, rows, sent, wire, runs, answers, wrongScope, cuts>>

Next == Connect \/ Cut \/ TypeNext \/ (\E m \in Messages : Run(m) \/ Repeat(m) \/ Receipt(m))
        \/ (phase = "online" /\ sent = {} /\ UNCHANGED vars)

RunsOnce == \A m \in Messages : runs[m] <= 1
NothingLost == scope = "same" => \A m \in Messages \ rows : <<m, "accepted">> \in answers /\ runs[m] = 1
OnlyHisSessionSends == ~wrongScope
KeepNewDraft == typing => draft = "next"
====

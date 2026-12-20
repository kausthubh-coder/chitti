---- MODULE WorkLog ----
EXTENDS Sequences
VARIABLES scope, source, edited, changedChat, extraction, granted, lastRead, unrelated
record == <<scope, source, edited>>
reads == <<granted, lastRead>>
vars == <<record, changedChat, extraction, reads, unrelated>>

\* One saved report and a candidate from a different message being extracted by notes.ts.
Init ==
  /\ scope = "owner" /\ source = TRUE /\ edited = FALSE
  /\ changedChat = FALSE /\ extraction = "pending"
  /\ granted \in BOOLEAN /\ lastRead = <<>> /\ unrelated = FALSE

NewChat ==
  /\ extraction = "pending" /\ changedChat' = TRUE
  /\ UNCHANGED <<record, extraction, reads, unrelated>>

OtherBotWrites ==
  /\ extraction = "pending" /\ unrelated' = TRUE
  /\ UNCHANGED <<record, changedChat, extraction, reads>>

\* state.logic.ts discards the source link after changing a quote or moving its scope.
Edit(next) ==
  /\ extraction = "pending" /\ scope # "removed" /\ scope' = next
  /\ edited' = TRUE /\ source' = FALSE
  /\ UNCHANGED <<changedChat, extraction, reads, unrelated>>

\* createNoteTaker rechecks the chat and the owner's memoryChanges after the model returns.
Complete ==
  /\ extraction = "pending"
  /\ extraction' = IF changedChat \/ edited THEN "discarded" ELSE "saved"
  /\ UNCHANGED <<record, changedChat, reads, unrelated>>

ChangeGrant ==
  /\ granted' = ~granted
  /\ UNCHANGED <<record, changedChat, extraction, lastRead, unrelated>>

\* memory.logic.ts canReadFact applies even to exact ID lookups and pinned reports.
Read(kind) ==
  /\ LET scopes == IF granted THEN {"reader", "everyone", "owner"} ELSE {"reader", "everyone"}
         visible == scope \in scopes /\ (kind = "fact" \/ scope \in {"reader", "everyone"})
     IN lastRead' = IF visible THEN <<scope, kind>> ELSE <<>>
  /\ UNCHANGED <<record, changedChat, extraction, granted, unrelated>>

Next == NewChat \/ Complete \/ ChangeGrant \/ OtherBotWrites
        \/ \E kind \in {"report", "fact"} : Read(kind)
        \/ \E next \in {"owner", "everyone", "removed"} : Edit(next)

OriginalSourceOnly == edited => ~source
PrivateReportsStayPrivate == lastRead # <<"owner", "report">>
LateNotesCannotOverwrite == extraction = "saved" => ~changedChat /\ ~edited
UnrelatedWritesDoNotBlock == unrelated /\ ~changedChat /\ ~edited => extraction # "discarded"
====

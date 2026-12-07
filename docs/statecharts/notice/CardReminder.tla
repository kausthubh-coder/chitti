---- MODULE CardReminder ----
EXTENDS Naturals, FiniteSets

Phones == {"one", "two"}
VARIABLES open, watching, now, pending, sends, firstSuccess, remindedAt, records
vars == <<open, watching, now, pending, sends, firstSuccess, remindedAt, records>>

Init ==
  /\ open = TRUE /\ watching = FALSE /\ now = 1
  /\ pending = Phones
  /\ sends = [phone \in Phones |-> 0]
  /\ firstSuccess = 0 /\ remindedAt = 0 /\ records = 0

Wait ==
  /\ now = 1 /\ now' = 2
  /\ UNCHANGED <<open, watching, pending, sends, firstSuccess, remindedAt, records>>

WatchOrLeave ==
  /\ watching' = ~watching
  /\ UNCHANGED <<open, now, pending, sends, firstSuccess, remindedAt, records>>

Close ==
  /\ open /\ open' = FALSE
  /\ UNCHANGED <<watching, now, pending, sends, firstSuccess, remindedAt, records>>

TakeReminder(phone) ==
  /\ phone \in pending
  /\ pending' = pending \ {phone}
  /\ sends' = [sends EXCEPT ![phone] = IF open /\ ~watching THEN now ELSE 0]
  /\ UNCHANGED <<open, watching, now, firstSuccess, remindedAt, records>>

FinishSend(phone, success) ==
  /\ sends[phone] > 0
  /\ sends' = [sends EXCEPT ![phone] = 0]
  /\ firstSuccess' = IF success /\ firstSuccess = 0 THEN sends[phone] ELSE firstSuccess
  /\ IF success /\ remindedAt = 0
       THEN /\ remindedAt' = sends[phone] /\ records' = records + 1
       ELSE UNCHANGED <<remindedAt, records>>
  /\ UNCHANGED <<open, watching, now, pending>>

Restart ==
  /\ \E phone \in Phones : sends[phone] > 0
  /\ sends' = [phone \in Phones |-> 0]
  /\ UNCHANGED <<open, watching, now, pending, firstSuccess, remindedAt, records>>

Next ==
  \/ Wait \/ WatchOrLeave \/ Close \/ Restart
  \/ \E phone \in Phones : TakeReminder(phone) \/ \E success \in BOOLEAN : FinishSend(phone, success)

ReminderTimeMatchesFirstSuccess == remindedAt = firstSuccess
OneReminderTimePerCard == records = IF remindedAt = 0 THEN 0 ELSE 1
====

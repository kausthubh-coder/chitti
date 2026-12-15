---- MODULE VoiceDecision ----
EXTENDS Naturals
VARIABLES open, pending, eligible, accepted, wrong
vars == <<open, pending, eligible, accepted, wrong>>

Init == open = {} /\ pending = 0 /\ eligible = 0 /\ accepted = FALSE /\ wrong = FALSE

Show(id) ==
  /\ id \notin open
  /\ open' = open \cup {id}
  /\ pending' = IF open = {} THEN id ELSE 0
  /\ eligible' = IF open' = {id} THEN id ELSE 0
  /\ accepted' = FALSE
  /\ UNCHANGED wrong

Delivered ==
  /\ pending # 0
  /\ accepted' = TRUE
  /\ UNCHANGED <<open, pending, eligible, wrong>>

Interrupt ==
  /\ pending' = 0 /\ eligible' = 0 /\ accepted' = FALSE
  /\ UNCHANGED <<open, wrong>>

Close(id) ==
  /\ id \in open
  /\ open' = open \ {id}
  /\ pending' = IF pending = id THEN 0 ELSE pending
  /\ eligible' = 0
  /\ accepted' = FALSE
  /\ UNCHANGED wrong

Yes ==
  /\ pending # 0 /\ accepted
  /\ wrong' = (wrong \/ ~accepted \/ pending # eligible \/ open # {pending})
  /\ open' = open \ {pending}
  /\ pending' = 0 /\ eligible' = 0 /\ accepted' = FALSE

Next == (\E id \in {1, 2}: Show(id) \/ Close(id)) \/ Delivered \/ Interrupt \/ Yes \/ UNCHANGED vars
Spec == Init /\ [][Next]_vars
NoStaleYes == ~wrong
====

---- MODULE VoiceDecision ----
EXTENDS Naturals
CONSTANT Cards
VARIABLES shown, open, queue, cue, stage, began, clean, wrong
vars == <<shown, open, queue, cue, stage, began, clean, wrong>>

Init ==
  /\ shown = {} /\ open = {} /\ queue = {}
  /\ cue = 0 /\ stage = "none" /\ began = "no"
  /\ clean = {} /\ wrong = FALSE

Show(id) ==
  /\ id \notin shown
  /\ shown' = shown \cup {id} /\ open' = open \cup {id} /\ queue' = queue \cup {id}
  /\ cue' = 0 /\ stage' = "none" /\ clean' = {}
  /\ UNCHANGED <<began, wrong>>

Ask(id) ==
  /\ id \in queue /\ stage # "asking" /\ began = "no"
  /\ queue' = queue \ {id}
  /\ cue' = IF open = {id} THEN id ELSE 0
  /\ stage' = IF open = {id} THEN "asking" ELSE "none"
  /\ clean' = {}
  /\ UNCHANGED <<shown, open, began, wrong>>

QuestionSpoken(aloud) ==
  /\ cue # 0 /\ stage = "asking"
  /\ stage' = IF aloud THEN "spoken" ELSE "unasked"
  /\ UNCHANGED <<shown, open, queue, cue, began, clean, wrong>>

DevicePlays ==
  /\ cue # 0 /\ stage = "spoken"
  /\ stage' = "heard" /\ clean' = {cue}
  /\ UNCHANGED <<shown, open, queue, cue, began, wrong>>

StartsTalking ==
  /\ began = "no"
  /\ began' = IF stage = "heard" THEN "after" ELSE "before"
  /\ UNCHANGED <<shown, open, queue, cue, stage, clean, wrong>>

SaysYes ==
  /\ began # "no" /\ began' = "no"
  /\ LET settles == cue # 0 /\ stage = "heard" /\ began = "after"
     IN /\ wrong' = (wrong \/ (settles /\ (cue \notin clean \/ open # {cue})))
        /\ open' = IF settles THEN open \ {cue} ELSE open
  /\ cue' = 0 /\ stage' = "none" /\ clean' = {}
  /\ UNCHANGED <<shown, queue>>

SaysSomethingElse ==
  /\ began # "no" /\ began' = "no"
  /\ cue' = 0 /\ stage' = "none" /\ clean' = {}
  /\ UNCHANGED <<shown, open, queue, wrong>>

Types ==
  /\ cue' = 0 /\ stage' = "none" /\ clean' = {} /\ queue' = {}
  /\ UNCHANGED <<shown, open, began, wrong>>

Close(id) ==
  /\ id \in open
  /\ open' = open \ {id}
  /\ cue' = IF cue = id THEN 0 ELSE cue
  /\ stage' = IF cue = id THEN "none" ELSE stage
  /\ UNCHANGED <<shown, queue, began, clean, wrong>>

LineGoes ==
  /\ queue' = IF cue = 0 THEN queue ELSE queue \cup {cue}
  /\ cue' = 0 /\ stage' = "none" /\ clean' = {} /\ began' = "no"
  /\ UNCHANGED <<shown, open, wrong>>

Next ==
  \/ \E id \in Cards: Show(id) \/ Ask(id) \/ Close(id)
  \/ \E aloud \in BOOLEAN: QuestionSpoken(aloud)
  \/ DevicePlays \/ StartsTalking \/ SaysYes \/ SaysSomethingElse \/ Types \/ LineGoes
  \/ UNCHANGED vars
Spec == Init /\ [][Next]_vars
NoStaleYes == ~wrong
====

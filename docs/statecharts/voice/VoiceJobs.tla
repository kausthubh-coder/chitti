---- MODULE VoiceJobs ----
EXTENDS Naturals, FiniteSets
CONSTANTS Jobs, MaxVersion, MaxRestarts
VARIABLES wants, version, work, workOn, knows, owed, wrong, restarts, up, passed
vars == <<wants, version, work, workOn, knows, owed, wrong, restarts, up, passed>>

Init ==
  /\ wants = [j \in Jobs |-> "nothing"] /\ version = [j \in Jobs |-> 1]
  /\ work = [j \in Jobs |-> "none"] /\ workOn = [j \in Jobs |-> 0]
  /\ knows = [j \in Jobs |-> "none"] /\ owed = {} /\ wrong = {}
  /\ restarts = 0 /\ up = TRUE /\ passed = {}

About(j) == {line \in owed : line[1] = j}
ResultsOf(j) == {line \in owed : line[1] = j /\ line[2] = "result"}

HeAsks(j) ==
  /\ up /\ wants[j] = "nothing"
  /\ wants' = [wants EXCEPT ![j] = "it done"] /\ knows' = [knows EXCEPT ![j] = "going"]
  /\ work' = [work EXCEPT ![j] = "running"] /\ workOn' = [workOn EXCEPT ![j] = version[j]]
  /\ UNCHANGED <<version, owed, wrong, restarts, up, passed>>

HeChangesIt(j) ==
  /\ up /\ wants[j] = "it done" /\ knows[j] = "going" /\ version[j] < MaxVersion
  /\ version' = [version EXCEPT ![j] = @ + 1]
  /\ work' = [work EXCEPT ![j] = "running"] /\ workOn' = [workOn EXCEPT ![j] = version[j] + 1]
  /\ owed' = owed \ ResultsOf(j)
  /\ UNCHANGED <<wants, knows, wrong, restarts, up, passed>>

HeCallsItOff(j) ==
  /\ up /\ wants[j] = "it done" /\ knows[j] = "going"
  /\ wants' = [wants EXCEPT ![j] = "it stopped"] /\ knows' = [knows EXCEPT ![j] = "stopping"]
  /\ UNCHANGED <<version, work, workOn, owed, wrong, restarts, up, passed>>

WorkFinishes(j) ==
  /\ up /\ work[j] = "running" /\ work' = [work EXCEPT ![j] = "finished"]
  /\ owed' = owed \cup {<<j, "result", workOn[j]>>}
  /\ UNCHANGED <<wants, version, workOn, knows, wrong, restarts, up, passed>>

TheStopLands(j) ==
  /\ up /\ knows[j] = "stopping" /\ work[j] = "running"
  /\ work' = [work EXCEPT ![j] = "stopped"]
  /\ UNCHANGED <<wants, version, workOn, knows, owed, wrong, restarts, up, passed>>

TheCallSeesItStopped(j) ==
  /\ up /\ knows[j] = "stopping" /\ work[j] = "stopped"
  /\ knows' = [knows EXCEPT ![j] = "none"]
  /\ owed' = (owed \ ResultsOf(j)) \cup {<<j, "stopped", 0>>}
  /\ UNCHANGED <<wants, version, work, workOn, wrong, restarts, up, passed>>

TheCallSeesItWasTooLate(j) ==
  /\ up /\ knows[j] = "stopping" /\ work[j] = "finished"
  /\ knows' = [knows EXCEPT ![j] = "going"] /\ owed' = owed \cup {<<j, "too late", 0>>}
  /\ UNCHANGED <<wants, version, work, workOn, wrong, restarts, up, passed>>

NobodyConfirms(j) ==
  /\ up /\ knows[j] = "stopping" /\ work[j] = "running"
  /\ knows' = [knows EXCEPT ![j] = "going"] /\ passed' = passed \cup {j}
  /\ UNCHANGED <<wants, version, work, workOn, owed, wrong, restarts, up>>

TheManagerStopsIt(j) ==
  /\ up /\ j \in passed /\ work[j] = "running" /\ work' = [work EXCEPT ![j] = "stopped"]
  /\ UNCHANGED <<wants, version, workOn, knows, owed, wrong, restarts, up, passed>>

IsWrong(line) ==
  \/ line[2] = "result" /\ line[3] # version[line[1]]
  \/ line[2] = "stopped" /\ work[line[1]] # "stopped"
  \/ line[2] = "too late" /\ work[line[1]] # "finished"

TheVoiceSays(line) ==
  /\ up /\ line \in owed /\ owed' = owed \ {line}
  /\ wrong' = IF IsWrong(line) THEN wrong \cup {line} ELSE wrong
  /\ UNCHANGED <<wants, version, work, workOn, knows, restarts, up, passed>>

ChittiRestarts ==
  /\ up /\ restarts < MaxRestarts /\ up' = FALSE /\ restarts' = restarts + 1
  /\ owed' = {line \in owed : line[2] = "result"}
  /\ UNCHANGED <<wants, version, work, workOn, knows, wrong, passed>>

TheCallComesBack ==
  /\ ~up /\ up' = TRUE
  /\ knows' = [j \in Jobs |-> IF work[j] = "running" THEN "going" ELSE "none"]
  /\ UNCHANGED <<wants, version, work, workOn, owed, wrong, restarts, passed>>

Next ==
  \/ \E j \in Jobs : HeAsks(j) \/ HeChangesIt(j) \/ HeCallsItOff(j) \/ WorkFinishes(j) \/ TheStopLands(j)
       \/ TheCallSeesItStopped(j) \/ TheCallSeesItWasTooLate(j) \/ NobodyConfirms(j) \/ TheManagerStopsIt(j)
  \/ \E line \in owed : TheVoiceSays(line)
  \/ ChittiRestarts \/ TheCallComesBack

Spec == Init /\ [][Next]_vars
  /\ WF_vars(TheCallComesBack)
  /\ \A j \in Jobs : WF_vars(WorkFinishes(j)) /\ WF_vars(TheCallSeesItStopped(j)) /\ WF_vars(TheCallSeesItWasTooLate(j))
  /\ \A line \in Jobs \X {"result", "stopped", "too late"} \X (0..MaxVersion) : WF_vars(TheVoiceSays(line))

NothingWrongIsSaid == wrong = {}
OnlyWhatHeCalledOffStops == \A j \in Jobs : work[j] = "stopped" => wants[j] = "it stopped"
StoppedMeansStopped == \A j \in Jobs : <<j, "stopped", 0>> \in owed => work[j] = "stopped"
AStopIsAnswered == \A j \in Jobs : (knows[j] = "stopping") ~> (knows[j] # "stopping")
WhatIsReadyIsSaid == \A j \in Jobs : (About(j) # {}) ~> (About(j) = {})
====

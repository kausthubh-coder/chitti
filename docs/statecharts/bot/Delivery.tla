---- MODULE Delivery ----
EXTENDS Naturals

CONSTANTS MaxCalls, MaxCuts

\* One message for a bot that is busy: his card answer, his chat message, a worker's report or a result from his phone.
\* bots/runner.ts keeps it (tellManager, send, markRead, drain), harness/claude/claudeHarness.ts hands it over (Inbox) and
\* restart/safePoint.ts holds the calls. The bot has one session per login.
\* queued: Chitti still keeps it. handed: Claude has it and hasn't read it. reads: how often a session read it.
\* marked: Chitti saved that this session read it (readIn). told: a call's result told the bot that he said STOP.
\* call: "asked" waits at the gate, "running" is under way.
\* holding: Chitti lets no new call begin, for an update, his message to a routine, or a changed task.
VARIABLES turn, session, call, calls, made, queued, handed, reads, marked, told, stopped, holding, cuts

vars == <<turn, session, call, calls, made, queued, handed, reads, marked, told, stopped, holding, cuts>>
Sessions == {1, 2}

Init ==
  /\ turn = "run" /\ session = 1 /\ call = "none" /\ calls = 0
  /\ made = FALSE /\ queued = FALSE /\ handed = FALSE
  /\ reads = [s \in Sessions |-> 0] /\ marked = [s \in Sessions |-> FALSE]
  /\ told = FALSE /\ stopped = FALSE /\ holding = FALSE /\ cuts = 0

Read == reads' = [reads EXCEPT ![session] = @ + 1] /\ marked' = [marked EXCEPT ![session] = TRUE]

MessageComes ==
  /\ ~made /\ ~stopped
  /\ made' = TRUE /\ queued' = TRUE
  /\ UNCHANGED <<turn, session, call, calls, handed, reads, marked, told, stopped, holding, cuts>>

\* steer() pushes with priority "next": the call in hand goes on.
HandOver ==
  /\ turn = "run" /\ queued /\ ~handed /\ ~marked[session]
  /\ handed' = TRUE
  /\ UNCHANGED <<turn, session, call, calls, made, queued, reads, marked, told, stopped, holding, cuts>>

BotAsks ==
  /\ turn = "run" /\ call = "none" /\ calls < MaxCalls
  /\ call' = "asked" /\ calls' = calls + 1
  /\ UNCHANGED <<turn, session, made, queued, handed, reads, marked, told, stopped, holding, cuts>>

CallBegins ==
  /\ call = "asked" /\ ~holding
  /\ call' = "running"
  /\ UNCHANGED <<turn, session, calls, made, queued, handed, reads, marked, told, stopped, holding, cuts>>

\* The bot reads what was handed over together with the call's result.
CallEnds ==
  /\ call = "running"
  /\ call' = "none"
  /\ IF handed THEN Read /\ handed' = FALSE ELSE UNCHANGED <<handed, reads, marked>>
  /\ UNCHANGED <<turn, session, calls, made, queued, told, stopped, holding, cuts>>

\* A message handed over after the last call gets its own answer in the same run.
ReadsAfterItsWords ==
  /\ turn = "run" /\ call = "none" /\ handed
  /\ Read /\ handed' = FALSE
  /\ UNCHANGED <<turn, session, call, calls, made, queued, told, stopped, holding, cuts>>

TurnEnds ==
  /\ turn = "run" /\ call = "none" /\ ~handed
  /\ turn' = "none" /\ queued' = (queued /\ ~marked[session])
  /\ UNCHANGED <<session, call, calls, made, handed, reads, marked, told, stopped, holding, cuts>>

Hold ==
  /\ turn = "run" /\ ~holding /\ cuts < MaxCuts
  /\ holding' = TRUE
  /\ UNCHANGED <<turn, session, call, calls, made, queued, handed, reads, marked, told, stopped, cuts>>

\* A call that waits at the gate is refused in Chitti's words, and Claude gives back what it hasn't read (takeBack).
EndsBetweenCalls ==
  /\ turn = "run" /\ holding /\ call # "running"
  /\ turn' = "cut" /\ call' = "none" /\ handed' = FALSE
  /\ UNCHANGED <<session, calls, made, queued, reads, marked, told, stopped, holding, cuts>>

\* A crash cuts the running call. Its result says that nobody knows how it ended, not that he stopped it.
Crash ==
  /\ turn = "run" /\ cuts < MaxCuts
  /\ turn' = "cut" /\ call' = "none" /\ handed' = FALSE
  /\ UNCHANGED <<session, calls, made, queued, reads, marked, told, stopped, holding, cuts>>

GoesOn ==
  /\ turn = "cut"
  /\ turn' = "run" /\ holding' = FALSE /\ cuts' = cuts + 1
  /\ UNCHANGED <<session, call, calls, made, queued, handed, reads, marked, told, stopped>>

\* The login ran out while the message was still queued. The next login's session has read nothing.
MovesLogin ==
  /\ turn = "run" /\ session = 1 /\ (made => queued)
  /\ session' = 2 /\ call' = "none" /\ handed' = FALSE
  /\ UNCHANGED <<turn, calls, made, queued, reads, marked, told, stopped, holding, cuts>>

YouPressStop ==
  /\ turn = "run"
  /\ stopped' = TRUE /\ turn' = "none" /\ told' = (call # "none")
  /\ call' = "none" /\ handed' = FALSE /\ queued' = FALSE
  /\ UNCHANGED <<session, calls, made, reads, marked, holding, cuts>>

\* drain() with no turn running.
MessageStartsATurn ==
  /\ turn = "none" /\ queued
  /\ turn' = "run" /\ queued' = FALSE /\ Read
  /\ UNCHANGED <<session, call, calls, made, handed, told, stopped, holding, cuts>>

Rest ==
  /\ turn = "none" /\ ~queued /\ (made \/ stopped)
  /\ UNCHANGED vars

Next ==
  \/ MessageComes \/ HandOver \/ BotAsks \/ CallBegins \/ CallEnds \/ ReadsAfterItsWords \/ TurnEnds
  \/ Hold \/ EndsBetweenCalls \/ Crash \/ GoesOn \/ MovesLogin \/ YouPressStop \/ MessageStartsATurn \/ Rest

Fair == WF_vars(HandOver) /\ WF_vars(CallBegins) /\ WF_vars(CallEnds) /\ WF_vars(ReadsAfterItsWords) /\ WF_vars(TurnEnds)
  /\ WF_vars(EndsBetweenCalls) /\ WF_vars(GoesOn) /\ WF_vars(MessageStartsATurn)

Spec == Init /\ [][Next]_vars /\ Fair

\* A session reads a message once, also across an update or a crash.
ReadOnce == \A s \in Sessions : reads[s] <= 1
\* Only his Stop tells the bot that he stopped it.
OnlyStopReadsAsStop == told => stopped
\* A message is read or still kept, unless he pressed Stop.
NothingLost == made /\ ~stopped => queued \/ reads[session] = 1
\* Every message reaches the session that is at work.
MessageIsRead == made ~> (reads[session] = 1 \/ stopped)
====

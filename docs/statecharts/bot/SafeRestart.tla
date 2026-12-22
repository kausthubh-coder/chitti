---- MODULE SafeRestart ----
EXTENDS Naturals

CONSTANTS Manager, Worker, MaxRestarts, MaxAsks

\* An update stops Chitti between two calls of a bot, and the bot carries on. restart/safePoint.ts holds and counts
\* calls, park() in app.ts and bots/runner.ts stops, restart/stoppedWork.ts keeps what goes on, scripts/release.mjs asks.
\* Each session has one step that must not happen twice. The manager's step needs his yes.
\* asking: the deploy asked in the last 30 s. ready: it was told yes and sends the stop next.
\* call: "held" waits at the gate, "running" has not acted yet, "acted" has and still has to return.
\* did counts what the step did in the world. knows: the session has its result.
\* long: the call has run for 2 minutes. fresh: he said yes and the action hasn't finished, for 5 minutes at most.
\* kept: stopped-work.json is on disk. checks: the session was cut off, so it looks before it acts.
VARIABLES server, asking, asks, ready, call, did, knows, long, drives, drove, yes, fresh, kept, checks, restarts

vars == <<server, asking, asks, ready, call, did, knows, long, drives, drove, yes, fresh, kept, checks, restarts>>
deploy == <<asking, asks, ready>>
his == <<drives, drove, yes, fresh>>

Sessions == {Manager, Worker}
Each(value) == [s \in Sessions |-> value]

Init ==
  /\ server = "up" /\ asking = FALSE /\ asks = 0 /\ ready = FALSE
  /\ call = Each("none") /\ did = Each(0) /\ knows = Each(FALSE) /\ long = Each(FALSE) /\ checks = Each(FALSE)
  /\ drives = FALSE /\ drove = FALSE /\ yes = FALSE /\ fresh = FALSE
  /\ kept = FALSE /\ restarts = 0

Running == {s \in Sessions : call[s] \in {"running", "acted"}}
InTheWay == drives \/ fresh \/ \E s \in Running : long[s]
Holding == server = "stopping" \/ (server = "up" /\ asking /\ ~InTheWay)

\* POST /api/restart, every 2 s.
DeployAsks ==
  /\ server = "up" /\ ~asking /\ ~ready /\ asks < MaxAsks
  /\ asking' = TRUE /\ asks' = asks + 1
  /\ UNCHANGED <<server, ready, call, did, knows, long, his, kept, checks, restarts>>

\* ask() says ready while calls are held and none runs. The deploy then sends SIGTERM.
SaysReady ==
  /\ asking /\ Holding /\ server = "up" /\ Running = {} /\ ~ready /\ restarts < MaxRestarts
  /\ ready' = TRUE
  /\ UNCHANGED <<server, asking, asks, call, did, knows, long, his, kept, checks, restarts>>

\* The deploy gave up, or a newer one replaced it.
AskLapses ==
  /\ asking /\ ~ready /\ asking' = FALSE
  /\ UNCHANGED <<server, asks, ready, call, did, knows, long, his, kept, checks, restarts>>

BeginCall(s) ==
  /\ server # "down" /\ call[s] = "none" /\ ~knows[s] /\ ~checks[s] /\ (s = Manager => yes)
  /\ call' = [call EXCEPT ![s] = IF Holding THEN "held" ELSE "running"]
  /\ UNCHANGED <<server, deploy, did, knows, long, his, kept, checks, restarts>>

LetGo(s) ==
  /\ call[s] = "held" /\ ~Holding
  /\ call' = [call EXCEPT ![s] = "running"]
  /\ UNCHANGED <<server, deploy, did, knows, long, his, kept, checks, restarts>>

Act(s) ==
  /\ call[s] = "running"
  /\ call' = [call EXCEPT ![s] = "acted"] /\ did' = [did EXCEPT ![s] = @ + 1]
  /\ UNCHANGED <<server, deploy, knows, long, his, kept, checks, restarts>>

RunsLong(s) ==
  /\ s \in Running /\ ~long[s]
  /\ long' = [long EXCEPT ![s] = TRUE]
  /\ UNCHANGED <<server, deploy, call, did, knows, his, kept, checks, restarts>>

\* The gate counts the finished call. The turn's end or five calls settle what he approved.
Return(s) ==
  /\ call[s] = "acted"
  /\ call' = [call EXCEPT ![s] = "none"] /\ knows' = [knows EXCEPT ![s] = TRUE] /\ long' = [long EXCEPT ![s] = FALSE]
  /\ fresh' = (fresh /\ s # Manager)
  /\ UNCHANGED <<server, deploy, did, drives, drove, yes, kept, checks, restarts>>

YouAllow ==
  /\ server = "up" /\ ~yes
  /\ yes' = TRUE /\ fresh' = TRUE
  /\ UNCHANGED <<server, deploy, call, did, knows, long, drives, drove, kept, checks, restarts>>

FiveMinutesPass ==
  /\ fresh /\ fresh' = FALSE
  /\ UNCHANGED <<server, deploy, call, did, knows, long, drives, drove, yes, kept, checks, restarts>>

YouTakeOver ==
  /\ server = "up" /\ ~drove
  /\ drives' = TRUE /\ drove' = TRUE
  /\ UNCHANGED <<server, deploy, call, did, knows, long, yes, fresh, kept, checks, restarts>>

YouGiveBack ==
  /\ server = "up" /\ drives /\ drives' = FALSE
  /\ UNCHANGED <<server, deploy, call, did, knows, long, drove, yes, fresh, kept, checks, restarts>>

\* SIGTERM from the deploy after ready, from deploy --now, or from the Mac shutting down.
StopArrives ==
  /\ server = "up" /\ restarts < MaxRestarts
  /\ server' = "stopping"
  /\ UNCHANGED <<deploy, call, did, knows, long, his, kept, checks, restarts>>

\* safePoint.stop() waits 6 s for running calls. A bot with a call still out is left out of the file.
\* Held calls are refused, and the model hears that they did not run.
Stopped ==
  /\ server = "stopping"
  /\ server' = "down" /\ kept' = (Running = {})
  /\ call' = Each("none") /\ long' = Each(FALSE) /\ asking' = FALSE /\ ready' = FALSE
  /\ UNCHANGED <<asks, did, knows, his, checks, restarts>>

\* The process dies without writing the file.
Crash ==
  /\ server # "down" /\ restarts < MaxRestarts
  /\ server' = "down" /\ kept' = FALSE
  /\ call' = Each("none") /\ long' = Each(FALSE) /\ asking' = FALSE /\ ready' = FALSE
  /\ UNCHANGED <<asks, did, knows, his, checks, restarts>>

\* takeStoppedWork() reads the file and deletes it. With it the sessions carry on, without it they check first.
Starts ==
  /\ server = "down"
  /\ server' = "up" /\ restarts' = restarts + 1 /\ kept' = FALSE /\ fresh' = FALSE
  /\ checks' = [s \in Sessions |-> ~knows[s] /\ (checks[s] \/ ~kept)]
  /\ UNCHANGED <<deploy, call, did, knows, long, drives, drove, yes>>

Checks(s) ==
  /\ server = "up" /\ checks[s]
  /\ checks' = [checks EXCEPT ![s] = FALSE] /\ knows' = [knows EXCEPT ![s] = did[s] > 0]
  /\ UNCHANGED <<server, deploy, call, did, long, his, kept, restarts>>

Done == server = "up" /\ (\A s \in Sessions : knows[s]) /\ UNCHANGED vars

Next ==
  \/ DeployAsks \/ SaysReady \/ AskLapses
  \/ \E s \in Sessions : BeginCall(s) \/ LetGo(s) \/ Act(s) \/ RunsLong(s) \/ Return(s) \/ Checks(s)
  \/ YouAllow \/ FiveMinutesPass \/ YouTakeOver \/ YouGiveBack
  \/ StopArrives \/ Stopped \/ Crash \/ Starts \/ Done

Fair ==
  /\ WF_vars(AskLapses) /\ WF_vars(YouAllow) /\ WF_vars(Stopped) /\ WF_vars(Starts)
  /\ WF_vars(ready /\ StopArrives)
  /\ \A s \in Sessions :
       WF_vars(BeginCall(s)) /\ WF_vars(LetGo(s)) /\ WF_vars(Act(s)) /\ WF_vars(Return(s)) /\ WF_vars(Checks(s))
Spec == Init /\ [][Next]_vars /\ Fair

\* A step that can't be undone happens once, through updates, forced stops and crashes.
ActsOnce == \A s \in Sessions : did[s] <= 1
\* The deploy is never told yes while a call runs, he drives, or his yes is being acted on.
ReadyMeansStill == [][~ready /\ ready' => Running = {} /\ ~drives /\ ~fresh]_vars
\* No call starts once Chitti stops, or while it is down.
NothingStartsWhileStopping ==
  [][server # "up" => \A s \in Sessions : call'[s] = "running" => call[s] = "running"]_vars
\* A bot carries on without checking only when it has the result of everything it did.
CarriesOnKnowing == kept => \A s \in Sessions : did[s] > 0 => knows[s] \/ checks[s]
\* While he has the screen or his yes is fresh, no deploy holds a bot's calls.
HeKeepsWorkingBots == (server = "up" /\ (drives \/ fresh)) => ~Holding
\* A held call runs or is refused in the end, also when the deploy goes away.
HeldCallMovesOn == \A s \in Sessions : call[s] = "held" ~> call[s] # "held"
\* The job finishes.
JobFinishes == <>(\A s \in Sessions : knows[s])
====

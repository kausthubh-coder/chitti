---- MODULE StoppedJob ----
EXTENDS Naturals

CONSTANTS MaxStarts, MaxBreaks, MaxPauses, MaxRestarts

\* Chitti can't open a bot's Chrome, so the bot stops his job. bots/stoppedJobs.ts saves the job, tests Chrome and
\* starts the bot again. The job here has one step in Chrome.
\* turn: "none", "job", "talk" (he wrote about something else) or "stopping" (after Stop, until its last call returns).
\* used: this job turn called Chrome, so it may end. saved: the job in jobs.stopped, "waiting" or "going".
\* queued: Chitti's message waits in the bot's queue. refused: Chrome failed once and the bot said that it will go on.
VARIABLES chrome, breaks, turn, used, saved, starts, queued, did, finished, refused, paused, pauses, stopped, gaveUp,
          talked, asked, restarts

his == <<paused, pauses, talked, asked>>
vars == <<chrome, breaks, turn, used, saved, starts, queued, did, finished, refused, paused, pauses, stopped, gaveUp,
          talked, asked, restarts>>

Init ==
  /\ chrome = "works" /\ breaks = 0 /\ turn = "job" /\ used = FALSE /\ saved = "none" /\ starts = 0 /\ queued = FALSE
  /\ did = FALSE /\ finished = FALSE /\ refused = FALSE /\ paused = FALSE /\ pauses = 0 /\ stopped = FALSE
  /\ gaveUp = FALSE /\ talked = FALSE /\ asked = FALSE /\ restarts = 0

ChromeBreaks ==
  /\ chrome = "works" /\ breaks < MaxBreaks
  /\ chrome' = "broken" /\ breaks' = breaks + 1
  /\ UNCHANGED <<turn, used, saved, starts, queued, did, finished, refused, stopped, gaveUp, restarts, his>>

ChromeWorksAgain ==
  /\ chrome = "broken" /\ chrome' = "works"
  /\ UNCHANGED <<breaks, turn, used, saved, starts, queued, did, finished, refused, stopped, gaveUp, restarts, his>>

\* connected(): the job is saved in the same moment that Chrome fails, so nothing that ends the turn can lose it.
BotUsesChrome ==
  /\ turn = "job" /\ ~did /\ used' = TRUE
  /\ IF chrome = "works"
       THEN /\ did' = TRUE /\ saved' = (IF saved = "none" THEN "none" ELSE "going") /\ UNCHANGED refused
       ELSE /\ saved' = "waiting" /\ refused' = TRUE /\ UNCHANGED did
  /\ UNCHANGED <<chrome, breaks, turn, starts, queued, finished, stopped, gaveUp, restarts, his>>

\* A bot that is started for a job that is done sees that and ends. When it ends without Chrome, Chitti can't tell that
\* from small talk, so a job that waits still gets a start. finished: the turn that did the step ended.
TurnEnds ==
  /\ turn = "talk" \/ (turn = "job" /\ (used \/ did))
  /\ turn' = "none" /\ used' = FALSE
  /\ finished' = (finished \/ (turn = "job" /\ did /\ used))
  /\ saved' = (IF saved = "going" THEN "none" ELSE saved)
  /\ UNCHANGED <<chrome, breaks, starts, queued, did, refused, stopped, gaveUp, restarts, his>>

\* A call that returns after Stop saves nothing.
StopEnds ==
  /\ turn = "stopping" /\ turn' = "none"
  /\ UNCHANGED <<chrome, breaks, used, saved, starts, queued, did, finished, refused, stopped, gaveUp, restarts, his>>

Idle == turn = "none" /\ ~queued /\ ~paused /\ saved # "none"

\* test(): the saved job and the message are one commit.
ChittiStartsJob ==
  /\ Idle /\ chrome = "works" /\ starts < MaxStarts
  /\ saved' = "going" /\ starts' = starts + 1 /\ queued' = TRUE
  /\ UNCHANGED <<chrome, breaks, turn, used, did, finished, refused, stopped, gaveUp, restarts, his>>

\* Chitti started it often enough, or Chrome was broken for a day.
ChittiGivesUp ==
  /\ Idle /\ (chrome = "works" => starts >= MaxStarts)
  /\ saved' = "none" /\ gaveUp' = TRUE
  /\ UNCHANGED <<chrome, breaks, turn, used, starts, queued, did, finished, refused, stopped, restarts, his>>

QueueStarts ==
  /\ queued /\ turn = "none" /\ ~paused
  /\ queued' = FALSE /\ turn' = "job"
  /\ UNCHANGED <<chrome, breaks, used, saved, starts, did, finished, refused, stopped, gaveUp, restarts, his>>

YouTalk ==
  /\ ~talked /\ turn = "none" /\ ~queued /\ ~paused
  /\ talked' = TRUE /\ turn' = "talk" /\ stopped' = FALSE
  /\ refused' = (refused /\ ~stopped)
  /\ UNCHANGED <<chrome, breaks, used, saved, starts, queued, did, finished, gaveUp, restarts, paused, pauses, asked>>

\* He writes "try again" himself.
YouAskAgain ==
  /\ ~asked /\ turn = "none" /\ ~queued /\ ~paused
  /\ asked' = TRUE /\ turn' = "job" /\ stopped' = FALSE
  /\ refused' = (refused /\ ~stopped)
  /\ UNCHANGED <<chrome, breaks, used, saved, starts, queued, did, finished, gaveUp, restarts, paused, pauses, talked>>

\* Stop also drops the saved job of a bot that isn't working.
YouPressStop ==
  /\ turn # "stopping" /\ ~stopped
  /\ stopped' = TRUE /\ turn' = (IF turn = "none" THEN "none" ELSE "stopping") /\ used' = FALSE
  /\ saved' = "none" /\ queued' = FALSE
  /\ UNCHANGED <<chrome, breaks, starts, did, finished, refused, gaveUp, restarts, his>>

\* The turn is cut off. A job that was going waits again.
YouPause ==
  /\ ~paused /\ pauses < MaxPauses
  /\ paused' = TRUE /\ pauses' = pauses + 1 /\ turn' = "none" /\ used' = FALSE
  /\ saved' = (IF turn = "job" /\ saved = "going" THEN "waiting" ELSE saved)
  /\ UNCHANGED <<chrome, breaks, starts, queued, did, finished, refused, stopped, gaveUp, restarts, talked, asked>>

YouResume ==
  /\ paused /\ paused' = FALSE
  /\ UNCHANGED <<chrome, breaks, turn, used, saved, starts, queued, did, finished, refused, stopped, gaveUp, restarts,
                 pauses, talked, asked>>

\* An update carries the turn on (SafeRestart.tla) and the bot may end it without another call. After a crash
\* the bot starts the turn again (RESUME_AFTER_RESTART).
ChittiRestarts ==
  /\ restarts < MaxRestarts /\ restarts' = restarts + 1
  /\ used' \in {used, FALSE}
  /\ UNCHANGED <<chrome, breaks, turn, saved, starts, queued, did, finished, refused, stopped, gaveUp, his>>

Next ==
  \/ ChromeBreaks \/ ChromeWorksAgain \/ BotUsesChrome \/ TurnEnds \/ StopEnds \/ ChittiStartsJob \/ ChittiGivesUp
  \/ QueueStarts \/ YouTalk \/ YouAskAgain \/ YouPressStop \/ YouPause \/ YouResume \/ ChittiRestarts
  \/ UNCHANGED vars

Fair ==
  /\ WF_vars(ChromeWorksAgain) /\ WF_vars(BotUsesChrome) /\ WF_vars(TurnEnds) /\ WF_vars(StopEnds)
  /\ WF_vars(ChittiStartsJob \/ ChittiGivesUp) /\ WF_vars(QueueStarts) /\ WF_vars(YouResume)
Spec == Init /\ [][Next]_vars /\ Fair

ChittiStarts == queued' /\ ~queued

\* After Stop nothing starts the bot until he writes.
StopMeansStop == stopped => turn \in {"none", "stopping"} /\ ~queued /\ saved = "none"
\* Chitti starts a job a limited number of times, also when each start is cut off.
LimitedStarts == starts <= MaxStarts
\* Chitti never starts a job while a turn runs.
OneTurnAtATime == queued => turn = "none"
\* While he has the bot paused, Chitti doesn't start it.
PausedStaysStill == [][paused => ~ChittiStarts]_vars
\* A job isn't started again after the turn that finished it.
FinishedStaysFinished == [][finished => ~ChittiStarts]_vars
\* After "I'll go on when Chrome works", the job gets done, or he pressed Stop, or the bot says that it gave up.
PromiseKept == refused ~> (did \/ stopped \/ gaveUp)
====

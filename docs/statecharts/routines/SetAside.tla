---- MODULE SetAside ----
\* One timed run in the routine's own session, and his messages in the chat's session.
\* Mirrors drain(), stepAside(), hasOpenRun(), settle(), stop() and the set-aside branch of runManager() in
\* apps/server/src/bots/runner.ts, and the restart in openRoutineHistory() and createChitti() (app.ts).
\* call is the model call in flight: "none", "run" or "chat". run is the run in the history: "waiting", "open",
\* "done" or "skipped". parked is the queue entry that resumes the run. helper is a job the run handed off, and report
\* its report on the way back to the run. inbox counts his waiting messages, asked those the chat's call is answering.
\* closing is a call he stopped, until it returns.
\* Ghost for the rules: ends counts how often the run ended.
EXTENDS Integers

MaxMessages == 2

VARIABLES call, run, parked, helper, report, inbox, asked, wrote, closing, stops, restarts, ends
vars == <<call, run, parked, helper, report, inbox, asked, wrote, closing, stops, restarts, ends>>

Init ==
  /\ call = "none" /\ run = "waiting" /\ parked = FALSE /\ helper = "none" /\ report = FALSE
  /\ inbox = 0 /\ asked = 0 /\ wrote = 0 /\ closing = FALSE /\ stops = 0 /\ restarts = 0 /\ ends = 0

HeldOpen == parked \/ report \/ helper = "working"
Free == call = "none" /\ ~closing

\* send(): his message always waits in the queue first. A chat call takes it in by steering.
YouWrite ==
  /\ wrote < MaxMessages /\ wrote' = wrote + 1
  /\ IF call = "chat" /\ ~closing THEN asked' = asked + 1 /\ UNCHANGED inbox ELSE inbox' = inbox + 1 /\ UNCHANGED asked
  /\ UNCHANGED <<call, run, parked, helper, report, closing, stops, restarts, ends>>

\* drain(): with a run in flight and his message waiting, the run steps aside once its tool call in hand is
\* over, two minutes at most. Its turn ends and a queue entry keeps it.
StepAside ==
  /\ call = "run" /\ ~closing /\ inbox > 0
  /\ call' = "none" /\ parked' = TRUE
  /\ UNCHANGED <<run, helper, report, inbox, asked, wrote, closing, stops, restarts, ends>>

\* drain(): his messages go before everything else, also while a run is held open.
AnswerHim ==
  /\ Free /\ inbox > 0
  /\ call' = "chat" /\ asked' = inbox /\ inbox' = 0
  /\ UNCHANGED <<run, parked, helper, report, wrote, closing, stops, restarts, ends>>

ChatEnds ==
  /\ call = "chat" /\ ~closing
  /\ call' = "none" /\ asked' = 0
  /\ UNCHANGED <<run, parked, helper, report, inbox, wrote, closing, stops, restarts, ends>>

RunStarts ==
  /\ Free /\ inbox = 0 /\ run = "waiting"
  /\ call' = "run" /\ run' = "open"
  /\ UNCHANGED <<parked, helper, report, inbox, asked, wrote, closing, stops, restarts, ends>>

RunResumes ==
  /\ Free /\ inbox = 0 /\ run = "open" /\ (parked \/ report)
  /\ call' = "run"
  /\ IF report THEN report' = FALSE /\ UNCHANGED parked ELSE parked' = FALSE /\ UNCHANGED report
  /\ UNCHANGED <<run, helper, inbox, asked, wrote, closing, stops, restarts, ends>>

RunHandsOff ==
  /\ call = "run" /\ ~closing /\ helper = "none"
  /\ helper' = "working"
  /\ UNCHANGED <<call, run, parked, report, inbox, asked, wrote, closing, stops, restarts, ends>>

HelperReports ==
  /\ helper = "working"
  /\ helper' = "ended" /\ report' = TRUE
  /\ UNCHANGED <<call, run, parked, inbox, asked, wrote, closing, stops, restarts, ends>>

\* The run's call ends by itself, also while it waits to step aside.
RunCallEnds ==
  /\ call = "run" /\ ~closing
  /\ call' = "none"
  /\ UNCHANGED <<run, parked, helper, report, inbox, asked, wrote, closing, stops, restarts, ends>>

\* endRoutineRuns(): only once nothing holds the run open.
RunEnds ==
  /\ Free /\ run = "open" /\ ~HeldOpen
  /\ run' = "done" /\ ends' = ends + 1
  /\ UNCHANGED <<call, parked, helper, report, inbox, asked, wrote, closing, stops, restarts>>

\* stop(): the queue, the reports and the helpers go, the run ends skipped, and the call in flight is cut off.
YouStop ==
  /\ stops = 0 /\ (call # "none" \/ HeldOpen) /\ stops' = 1
  /\ parked' = FALSE /\ report' = FALSE /\ inbox' = 0 /\ asked' = 0
  /\ helper' = (IF helper = "working" THEN "ended" ELSE helper)
  /\ run' = (IF run = "open" THEN "skipped" ELSE run) /\ ends' = (IF run = "open" THEN ends + 1 ELSE ends)
  /\ closing' = (call # "none")
  /\ UNCHANGED <<call, wrote, restarts>>

CallCloses ==
  /\ closing /\ closing' = FALSE /\ call' = "none"
  /\ UNCHANGED <<run, parked, helper, report, inbox, asked, wrote, stops, restarts, ends>>

\* The open run ends skipped, and drain() drops the entries that belonged to it. A turn he started resumes.
ChittiRestarts ==
  /\ restarts = 0 /\ restarts' = 1
  /\ parked' = FALSE /\ report' = FALSE /\ closing' = FALSE
  /\ helper' = (IF helper = "working" THEN "ended" ELSE helper)
  /\ run' = (IF run = "open" THEN "skipped" ELSE run) /\ ends' = (IF run = "open" THEN ends + 1 ELSE ends)
  /\ inbox' = inbox + asked /\ asked' = 0 /\ call' = "none"
  /\ UNCHANGED <<wrote, stops>>

\* An update stopped the bot between two calls (bot/SafeRestart.tla). The run stays open, the call and the helper go on in
\* their own sessions, and what waited in the queue still waits.
ChittiCarriesOn ==
  /\ restarts = 0 /\ restarts' = 1 /\ ~closing /\ (call # "none" \/ helper = "working")
  /\ UNCHANGED <<call, run, parked, helper, report, inbox, asked, wrote, closing, stops, ends>>

Done == Free /\ inbox = 0 /\ run \in {"done", "skipped"} /\ UNCHANGED vars

Next ==
  \/ YouWrite \/ StepAside \/ AnswerHim \/ ChatEnds \/ RunStarts \/ RunResumes \/ RunHandsOff \/ HelperReports
  \/ RunCallEnds \/ RunEnds \/ YouStop \/ CallCloses \/ ChittiRestarts \/ ChittiCarriesOn \/ Done

Fair ==
  /\ WF_vars(StepAside) /\ WF_vars(AnswerHim) /\ WF_vars(ChatEnds) /\ WF_vars(RunStarts) /\ WF_vars(RunResumes)
  /\ WF_vars(HelperReports) /\ WF_vars(RunCallEnds) /\ WF_vars(RunEnds) /\ WF_vars(CallCloses)
Spec == Init /\ [][Next]_vars /\ Fair

\* A run ends once, and never while something of it still waits.
RunEndsOnce == ends <= 1
EndedRunLeavesNothing == run \in {"done", "skipped"} => ~parked /\ ~report /\ (call # "run" \/ closing)
\* An open run is in a call, waits to resume, or is about to end. Setting it aside never loses it.
SetAsideRunIsKept == [][StepAside => parked']_vars
\* While his message waits, no run starts or resumes.
HeGoesFirst == [][(inbox > 0 /\ call # "run") => call' # "run"]_vars
\* What he writes is answered or stopped, and every run ends.
HeIsAnswered == (inbox > 0) ~> (inbox = 0)
EveryRunEnds == (run = "open") ~> (run \in {"done", "skipped"})
====

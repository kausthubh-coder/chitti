---- MODULE WorkerClaims ----
EXTENDS FiniteSets, Naturals
VARIABLES running, stopping, claims, revision, attempt, staleReport, questions, withdrawn, wrongStop, staleReview
decisions == <<questions, withdrawn, wrongStop, staleReview>>
vars == <<running, stopping, claims, revision, attempt, staleReport, decisions>>
Workers == {"first", "second"}
Resources == {"account", "form"}

Init == /\ running = {} /\ stopping = {}
        /\ claims = [w \in Workers |-> {}]
        /\ revision = [w \in Workers |-> 0]
        /\ attempt = revision
        /\ staleReport = FALSE
        /\ questions = {} /\ withdrawn = {} /\ wrongStop = FALSE /\ staleReview = FALSE

\* runner.work reserves the added keys before cancelling the previous attempt.
Assign(w, keys) ==
  /\ w \notin stopping
  /\ revision[w] < 2
  /\ \A other \in running \ {w} : claims[other] \cap keys = {}
  /\ claims' = [claims EXCEPT ![w] = @ \cup keys]
  /\ revision' = [revision EXCEPT ![w] = IF w \in running THEN @ + 1 ELSE 0]
  /\ running' = running \cup {w}
  /\ UNCHANGED <<stopping, attempt, staleReport, decisions>>

Stop(w) ==
  /\ w \in running
  /\ stopping' = stopping \cup {w}
  /\ UNCHANGED <<running, claims, revision, attempt, staleReport, decisions>>

\* commands.logic.ts work.stop and runner.assignment check the displayed job and revision.
\* The transaction withdraws open message cards for this work ID, including earlier revisions.
StopShown(w, shown, rev) ==
  /\ w \in running \ withdrawn
  /\ shown = w /\ rev = revision[w]
  /\ stopping' = stopping \cup {w}
  /\ withdrawn' = withdrawn \cup {w}
  /\ questions' = questions \ {w}
  /\ wrongStop' = (shown # w \/ rev # revision[w] \/ (questions \ {w}) # questions')
  /\ UNCHANGED <<running, claims, revision, attempt, staleReport, staleReview>>

\* A card review may return after Stop. cards.ts checks again before it posts.
PostQuestion(w, shown, rev) ==
  /\ w \in running \ withdrawn
  /\ shown = w /\ rev = revision[w]
  /\ staleReview' = (shown # w \/ rev # revision[w])
  /\ questions' = questions \cup {w}
  /\ UNCHANGED <<running, stopping, claims, revision, attempt, staleReport, withdrawn, wrongStop>>

\* startWorker waits for the old run to exit, then takes the latest revision.
Replace(w) ==
  /\ w \in running \ stopping
  /\ attempt[w] # revision[w]
  /\ attempt' = [attempt EXCEPT ![w] = revision[w]]
  /\ UNCHANGED <<running, stopping, claims, revision, staleReport, decisions>>

\* Only finishWorker releases claims. Stop discards even a late success.
EndWork(w) ==
  /\ w \in running
  /\ w \in stopping \/ attempt[w] = revision[w]
  /\ staleReport' = (w \notin stopping /\ attempt[w] # revision[w])
  /\ running' = running \ {w}
  /\ stopping' = stopping \ {w}
  /\ questions' = questions \ {w} /\ withdrawn' = withdrawn \ {w} /\ UNCHANGED <<wrongStop, staleReview>>
  /\ claims' = [claims EXCEPT ![w] = {}]
  /\ revision' = [revision EXCEPT ![w] = 0]
  /\ attempt' = [attempt EXCEPT ![w] = 0]

Next == \E w \in Workers :
          \/ Stop(w) \/ Replace(w) \/ EndWork(w)
          \/ \E shown \in Workers \cup {"ended"}, rev \in 0..2 :
               StopShown(w, shown, rev) \/ PostQuestion(w, shown, rev)
          \/ \E keys \in SUBSET Resources : Assign(w, keys)
Spec == Init /\ [][Next]_vars
OneOwner == claims["first"] \cap claims["second"] = {}
FinishedReleases == \A w \in Workers \ running : claims[w] = {}
OnlyCurrentRevisionReports == ~staleReport
StopTheShownAssignment == ~wrongStop
StoppedWorkerCannotAsk == withdrawn \cap questions = {}
ReviewMatchesAssignment == ~staleReview
====

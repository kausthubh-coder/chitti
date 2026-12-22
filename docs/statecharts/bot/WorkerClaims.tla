---- MODULE WorkerClaims ----
EXTENDS FiniteSets, Naturals
VARIABLES running, stopping, claims, revision, attempt, staleReport, questions, withdrawn, wrongStop, staleReview,
          managerTurn, managerClaims
decisions == <<questions, withdrawn, wrongStop, staleReview>>
manager == <<managerTurn, managerClaims>>
vars == <<running, stopping, claims, revision, attempt, staleReport, decisions, manager>>
Workers == {"first", "second"}
Things == {"page", "other page", "mac"}

Init == /\ running = {} /\ stopping = {}
        /\ claims = [w \in Workers |-> {}]
        /\ revision = [w \in Workers |-> 0]
        /\ attempt = revision
        /\ staleReport = FALSE
        /\ questions = {} /\ withdrawn = {} /\ wrongStop = FALSE /\ staleReview = FALSE
        /\ managerTurn = FALSE /\ managerClaims = {}

ManagerStarts ==
  /\ ~managerTurn
  /\ managerTurn' = TRUE
  /\ UNCHANGED <<managerClaims, running, stopping, claims, revision, attempt, staleReport, decisions>>

ManagerEnds ==
  /\ managerTurn
  /\ managerTurn' = FALSE /\ managerClaims' = {}
  /\ UNCHANGED <<running, stopping, claims, revision, attempt, staleReport, decisions>>

\* runner.claim: confirm_action claims its page and the first Mac call claims the Mac's apps.
ManagerClaims(thing) ==
  /\ managerTurn
  /\ \A w \in running : thing \notin claims[w]
  /\ managerClaims' = managerClaims \cup {thing}
  /\ UNCHANGED <<managerTurn, running, stopping, claims, revision, attempt, staleReport, decisions>>

HelperClaims(w, thing) ==
  /\ w \in running
  /\ thing \notin managerClaims
  /\ \A other \in running \ {w} : thing \notin claims[other]
  /\ claims' = [claims EXCEPT ![w] = @ \cup {thing}]
  /\ UNCHANGED <<running, stopping, revision, attempt, staleReport, decisions, manager>>

\* runner.work claims the pages in the brief before it cancels the previous attempt.
\* The manager gives those pages and the Mac up with the job.
Assign(w, pages) ==
  /\ w \notin stopping
  /\ revision[w] < 2
  /\ \A other \in running \ {w} : claims[other] \cap pages = {}
  /\ claims' = [claims EXCEPT ![w] = @ \cup pages]
  /\ managerClaims' = managerClaims \ (pages \cup {"mac"})
  /\ revision' = [revision EXCEPT ![w] = IF w \in running THEN @ + 1 ELSE 0]
  /\ running' = running \cup {w}
  /\ UNCHANGED <<managerTurn, stopping, attempt, staleReport, decisions>>

Stop(w) ==
  /\ w \in running
  /\ stopping' = stopping \cup {w}
  /\ UNCHANGED <<running, claims, revision, attempt, staleReport, decisions, manager>>

\* commands.logic.ts work.stop and runner.assignment check the displayed job and revision.
\* The transaction withdraws open message cards for this work ID, including earlier revisions.
StopShown(w, shown, rev) ==
  /\ w \in running \ withdrawn
  /\ shown = w /\ rev = revision[w]
  /\ stopping' = stopping \cup {w}
  /\ withdrawn' = withdrawn \cup {w}
  /\ questions' = questions \ {w}
  /\ wrongStop' = (shown # w \/ rev # revision[w] \/ (questions \ {w}) # questions')
  /\ UNCHANGED <<running, claims, revision, attempt, staleReport, staleReview, manager>>

\* A card review may return after Stop. cards.ts checks again before it posts.
PostQuestion(w, shown, rev) ==
  /\ w \in running \ withdrawn
  /\ shown = w /\ rev = revision[w]
  /\ staleReview' = (shown # w \/ rev # revision[w])
  /\ questions' = questions \cup {w}
  /\ UNCHANGED <<running, stopping, claims, revision, attempt, staleReport, withdrawn, wrongStop, manager>>

\* startWorker waits for the old run to exit, then takes the latest revision.
Replace(w) ==
  /\ w \in running \ stopping
  /\ attempt[w] # revision[w]
  /\ attempt' = [attempt EXCEPT ![w] = revision[w]]
  /\ UNCHANGED <<running, stopping, claims, revision, staleReport, decisions, manager>>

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
  /\ UNCHANGED manager

Next == ManagerStarts \/ ManagerEnds \/ \E w \in Workers :
          \/ Stop(w) \/ Replace(w) \/ EndWork(w)
          \/ \E shown \in Workers \cup {"ended"}, rev \in 0..2 :
               StopShown(w, shown, rev) \/ PostQuestion(w, shown, rev)
          \/ \E pages \in SUBSET (Things \ {"mac"}) : Assign(w, pages)
          \/ \E thing \in Things : ManagerClaims(thing) \/ HelperClaims(w, thing)
Spec == Init /\ [][Next]_vars
OneOwner == claims["first"] \cap claims["second"] = {}
FinishedReleases == \A w \in Workers \ running : claims[w] = {}
OnlyCurrentRevisionReports == ~staleReport
StopTheShownAssignment == ~wrongStop
StoppedWorkerCannotAsk == withdrawn \cap questions = {}
ReviewMatchesAssignment == ~staleReview
\* The manager and a helper never fill in the same page or drive the Mac at the same time.
ManagerSharesNothing == \A w \in running : claims[w] \cap managerClaims = {}
====

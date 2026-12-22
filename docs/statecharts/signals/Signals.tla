---- MODULE Signals ----
\* One bot, errands, with routines that watch Gmail and phone notifications.
\* WebhookRuns models the other entry into receive(): once a managed hook has its approved target and can sign
\* a delivery, provisioning does not block routeSignal(). The receipt and matched signal land together.
\* Mirrors apps/server/src/signals/signals.ts (receive, plan, deliver hands the runner a signal turn; its text()
\* takes what waits, putBack() returns it after a failed try, done() ends it; the turn.ended, bot.resumed and
\* signals.returned re-plans; the startup plan), runManager in apps/server/src/bots/runner.ts (it opens the browser,
\* asks text() and only then starts the turn; a failed try puts the signals back and the retry asks again after its
\* own waits), apps/server/src/signals/gmail.ts, and the signal.matched, signals.ran, signals.returned,
\* routine.updated, bot.updated, rule.saved and turn.ended cases in packages/core/src/state.logic.ts.
\* "old" is an email already in the inbox when watching starts, "mail" a new email, "ride" a phone notification.
\* The emails match routine "wa", "ride" matches "rides" and "cars". After he edits "rides" to watch another app the
\* ride matches only "cars". "chat" matches none. Time(s) orders each source; with one seen slot, storing the email
\* evicts the ride.
\* turn: "idle"; "trying" (a model call has the signals); "retrying" (that call failed, the runner waits before asking
\* again); "running" (the model works on them); "ordinary" (a turn for his own message).
\* access is what the bot may use; allowed is the sources whose read rule is Allow. assoc[s] is the routines a
\* waiting signal was matched to. inflight and inCapped are what the current try took. handed means the runner holds
\* a signal turn and may be waiting before it asks for text. label is the ↻ routine label waiting for the next reply.
\* aside: his message stopped the run, which waits for his answer. resumed holds what the bot had already heard in a run
\* cut before it ended, so hearing it again on the resume isn't a second wake.
\* seenSeq is the bounded seen cache; horizon[src] is the newest time evicted from it.
\* Ghosts for the rules: told, leak, missed, stale, readNever, checkedNever, consumedPaused, wrongLabel, old.
EXTENDS Integers, FiniteSets, Sequences

Gmail == {"old", "mail"}
Phone == {"ride", "chat"}
Signals == Gmail \cup Phone
Sources == {"gmail", "phone"}
Matching == {"old", "mail", "ride"}
Routines(s) == IF s \in Gmail THEN {"wa"} ELSE IF s = "ride" THEN {"rides", "cars"} ELSE {}
Source(s) == IF s \in Gmail THEN "gmail" ELSE "phone"
Time(s) == IF s \in {"old", "ride"} THEN 1 ELSE IF s = "mail" THEN 2 ELSE 3
PendingMax == 1
Cap == 1
SeenMax == 1

VARIABLES inbox, marked, before, old, kept, pending, capped, told, runs, turn, posted, ended, timer,
  access, allowed, dropped, leak, readNever, checkedNever, seenSeq, horizon, paused, tookOver,
  handed, assoc, edited, missed, stale, inflight, inCapped, failedOnce, label, wrongLabel, consumedPaused, wrote,
  aside, resumed, extra, cutOnce, cutTook, unanswered, runTook

vars == <<inbox, marked, before, old, kept, pending, capped, told, runs, turn, posted, ended, timer,
  access, allowed, dropped, leak, readNever, checkedNever, seenSeq, horizon, paused, tookOver,
  handed, assoc, edited, missed, stale, inflight, inCapped, failedOnce, label, wrongLabel, consumedPaused, wrote,
  aside, resumed, extra, cutOnce, cutTook, unanswered, runTook>>

Matches(s) == IF edited THEN Routines(s) \ {"rides"} ELSE Routines(s)
Readable(src) == src \in access \cap allowed
Seen(s) == (\E i \in 1..Len(seenSeq): seenSeq[i] = s) \/ Time(s) <= horizon[Source(s)]

Init ==
  /\ inbox = {"old"} /\ marked = FALSE /\ before = {} /\ old = {}
  /\ kept = {} /\ pending = {} /\ capped = {}
  /\ told = [s \in Signals |-> 0] /\ runs = 0
  /\ turn = "idle" /\ posted = FALSE /\ ended = "none" /\ timer = FALSE
  /\ access = Sources /\ allowed = Sources /\ dropped = {}
  /\ leak = FALSE /\ readNever = FALSE /\ checkedNever = FALSE
  /\ seenSeq = <<>> /\ horizon = [src \in Sources |-> 0]
  /\ paused = FALSE /\ tookOver = FALSE /\ handed = FALSE
  /\ assoc = [s \in Signals |-> {}] /\ edited = FALSE /\ missed = FALSE /\ stale = FALSE
  /\ inflight = {} /\ inCapped = {} /\ failedOnce = FALSE
  /\ label = "none" /\ wrongLabel = FALSE /\ consumedPaused = FALSE /\ wrote = FALSE
  /\ aside = FALSE /\ resumed = {} /\ extra = FALSE /\ cutOnce = FALSE /\ cutTook = {}
  /\ unanswered = FALSE /\ runTook = {}

Remember(s) ==
  IF Len(seenSeq) < SeenMax
    THEN seenSeq' = Append(seenSeq, s) /\ UNCHANGED horizon
    ELSE LET gone == Head(seenSeq)
         IN /\ seenSeq' = Append(Tail(seenSeq), s)
            /\ horizon' = [horizon EXCEPT ![Source(gone)] = IF Time(gone) > @ THEN Time(gone) ELSE @]

\* receive(): a seen signal is a duplicate; one no readable routine wants is dropped unlogged; else stored, planned.
Receive(s) ==
  IF Seen(s) \/ Matches(s) = {} \/ ~Readable(Source(s))
    THEN UNCHANGED <<seenSeq, horizon, kept, pending, capped, timer, readNever, assoc, aside, resumed, extra, cutOnce, cutTook, unanswered, runTook>>
    ELSE /\ Remember(s)
         /\ kept' = kept \cup {s}
         /\ readNever' = (readNever \/ Source(s) \notin allowed)
         /\ IF Cardinality(pending) < PendingMax
              THEN pending' = pending \cup {s} /\ assoc' = [assoc EXCEPT ![s] = Matches(s)] /\ UNCHANGED capped
              ELSE capped' = capped \cup {s} /\ UNCHANGED <<pending, assoc>>
         /\ timer' = TRUE

\* text(): the runner asked after its waits. It takes everything waiting, as the bot can read it now, into one try.
TakeNow ==
  /\ inflight' = pending /\ inCapped' = capped /\ pending' = {} /\ capped' = {}
  /\ runs' = runs + 1
  /\ leak' = (leak \/ \E s \in pending: ~Readable(Source(s)))
  /\ missed' = (missed \/ \E s \in pending: ~(Matches(s) \subseteq assoc[s]))
  /\ stale' = (stale \/ \E s \in pending: ~(assoc[s] \subseteq Matches(s)))
  /\ consumedPaused' = (consumedPaused \/ paused)
  /\ label' = "signal"
  /\ turn' = "trying"
  /\ runTook' = runTook \cup pending

MailArrives ==
  /\ "mail" \notin inbox
  /\ inbox' = inbox \cup {"mail"}
  /\ UNCHANGED <<marked, before, old, kept, pending, capped, told, runs, turn, posted, ended, timer,
       access, allowed, dropped, leak, readNever, checkedNever, seenSeq, horizon, paused, tookOver,
       handed, assoc, edited, missed, stale, inflight, inCapped, failedOnce, label, wrongLabel, consumedPaused, wrote, aside, resumed, extra, cutOnce, cutTook, unanswered, runTook>>

GmailMarksStart ==
  /\ ~marked /\ Readable("gmail")
  /\ marked' = TRUE /\ before' = inbox /\ old' = inbox
  /\ UNCHANGED <<inbox, kept, pending, capped, told, runs, turn, posted, ended, timer,
       access, allowed, dropped, leak, readNever, checkedNever, seenSeq, horizon, paused, tookOver,
       handed, assoc, edited, missed, stale, inflight, inCapped, failedOnce, label, wrongLabel, consumedPaused, wrote, aside, resumed, extra, cutOnce, cutTook, unanswered, runTook>>

\* Each later check lists mail newer than the cursor, with a minute of overlap. Only a readable account is checked.
GmailChecks ==
  /\ marked /\ Readable("gmail")
  /\ checkedNever' = (checkedNever \/ "gmail" \notin allowed)
  /\ \E m \in inbox \ before: Receive(m)
  /\ UNCHANGED <<inbox, marked, before, old, told, runs, turn, posted, ended,
       access, allowed, dropped, leak, paused, tookOver,
       handed, edited, missed, stale, inflight, inCapped, failedOnce, label, wrongLabel, consumedPaused, wrote, aside, resumed, extra, cutOnce, cutTook, unanswered, runTook>>

\* The phone posts a notification; a failed post is retried, so the same one can arrive again, also much later.
PhonePosts ==
  /\ \E s \in Phone: Receive(s)
  /\ UNCHANGED <<inbox, marked, before, old, told, runs, turn, posted, ended,
       access, allowed, dropped, leak, checkedNever, paused, tookOver,
       handed, edited, missed, stale, inflight, inCapped, failedOnce, label, wrongLabel, consumedPaused, wrote, aside, resumed, extra, cutOnce, cutTook, unanswered, runTook>>

\* deliver(): when the timer fires on an idle, unpaused bot under the hourly cap, Chitti hands the runner a turn.
Deliver ==
  /\ timer /\ turn = "idle" /\ pending # {} /\ runs < Cap /\ ~paused /\ ~handed
  /\ handed' = TRUE /\ timer' = FALSE
  /\ UNCHANGED <<inbox, marked, before, old, kept, pending, capped, told, runs, turn, posted, ended,
       access, allowed, dropped, leak, readNever, checkedNever, seenSeq, horizon, paused, tookOver,
       assoc, edited, missed, stale, inflight, inCapped, failedOnce, label, wrongLabel, consumedPaused, wrote, aside, resumed, extra, cutOnce, cutTook, unanswered, runTook>>

\* After opening the browser the runner asks for text. A paused bot, a bot already in a turn, or nothing left to
\* tell gets no text, and no turn starts; the signals keep waiting for the resume or the turn's end.
RunnerTakes ==
  /\ handed
  /\ handed' = FALSE
  /\ IF paused \/ turn # "idle" \/ pending = {}
       THEN UNCHANGED <<pending, capped, runs, leak, missed, stale, consumedPaused, label, turn, inflight, inCapped, runTook>>
       ELSE TakeNow
  /\ UNCHANGED <<inbox, marked, before, old, kept, told, posted, ended, timer,
       access, allowed, dropped, readNever, checkedNever, seenSeq, horizon, paused, tookOver,
       assoc, edited, failedOnce, wrongLabel, wrote, aside, resumed, extra, cutOnce, cutTook, unanswered>>

\* The model call goes through: the bot has the signals.
TryWorks ==
  /\ turn = "trying"
  /\ told' = [s \in Signals |-> IF s \in (inflight \cup inCapped) \ resumed THEN told[s] + 1 ELSE told[s]]
  /\ resumed' = {}
  /\ turn' = "running" /\ posted' = FALSE /\ ended' = "none"
  /\ UNCHANGED <<inbox, marked, before, old, kept, pending, capped, runs, timer, inflight, inCapped,
       access, allowed, dropped, leak, readNever, checkedNever, seenSeq, horizon, paused, tookOver,
       handed, assoc, edited, missed, stale, failedOnce, label, wrongLabel, consumedPaused, wrote, aside, extra, cutOnce, cutTook, unanswered, runTook>>

\* The model call fails (a lost session or a usage limit, once in the model): the try puts back what the bot can
\* still read, uncounted, and the runner retries after its own waits.
TryFails ==
  /\ turn = "trying" /\ ~failedOnce
  /\ failedOnce' = TRUE
  /\ LET back == {s \in inflight: Readable(Source(s)) /\ (assoc[s] \cap Matches(s)) # {}}
     IN /\ assoc' = [s \in Signals |-> IF s \in back THEN assoc[s] \cap Matches(s) ELSE assoc[s]]
        /\ pending' = IF back # {} THEN back ELSE pending
        /\ capped' = IF back # {} THEN capped \cup pending \cup inCapped ELSE capped
        /\ dropped' = dropped \cup (inflight \ back) \cup (IF back = {} THEN inCapped ELSE {})
  /\ runs' = runs - 1
  /\ inflight' = {} /\ inCapped' = {}
  /\ turn' = "retrying"
  /\ UNCHANGED <<inbox, marked, before, old, kept, told, posted, ended, timer,
       access, allowed, leak, readNever, checkedNever, seenSeq, horizon, paused, tookOver,
       handed, edited, missed, stale, label, wrongLabel, consumedPaused, wrote, aside, resumed, extra, cutOnce, cutTook, unanswered, runTook>>

\* The retry asks again after its waits: paused or nothing left ends the turn, else it takes what waits now.
RetryTakes ==
  /\ turn = "retrying"
  /\ IF paused \/ pending = {}
       THEN /\ turn' = "idle" /\ label' = "none" /\ timer' = (pending # {}) /\ runTook' = {}
            /\ UNCHANGED <<pending, capped, runs, leak, missed, stale, consumedPaused, inflight, inCapped>>
       ELSE TakeNow /\ UNCHANGED timer
  /\ UNCHANGED <<inbox, marked, before, old, kept, told, posted, ended,
       access, allowed, dropped, readNever, checkedNever, seenSeq, horizon, paused, tookOver,
       handed, assoc, edited, failedOnce, wrongLabel, wrote, aside, resumed, extra, cutOnce, cutTook, unanswered>>

\* The timer fires during a turn or a pause: deliver() does nothing; the turn's end or the resume plans again.
TimerFiresWhileBusy ==
  /\ timer /\ (turn # "idle" \/ paused)
  /\ timer' = FALSE
  /\ UNCHANGED <<inbox, marked, before, old, kept, pending, capped, told, runs, turn, posted, ended,
       access, allowed, dropped, leak, readNever, checkedNever, seenSeq, horizon, paused, tookOver,
       handed, assoc, edited, missed, stale, inflight, inCapped, failedOnce, label, wrongLabel, consumedPaused, wrote, aside, resumed, extra, cutOnce, cutTook, unanswered, runTook>>

\* The bot writes him a message with the routine label.
BotTellsHim ==
  /\ turn = "running"
  /\ turn' = "idle" /\ runTook' = {} /\ inflight' = {} /\ inCapped' = {}
  /\ posted' = TRUE /\ ended' = "message" /\ label' = "none"
  /\ timer' = (pending # {})
  /\ UNCHANGED <<inbox, marked, before, old, kept, pending, capped, told, runs, access, allowed, dropped, leak, readNever, checkedNever, seenSeq, horizon, paused, tookOver, handed, assoc, edited, missed, stale, failedOnce, wrongLabel, consumedPaused, wrote, aside, resumed, extra, cutOnce, cutTook, unanswered>>

\* The bot answers exactly [quiet]: the runner posts nothing.
BotStaysQuiet ==
  /\ turn = "running"
  /\ turn' = "idle" /\ runTook' = {} /\ inflight' = {} /\ inCapped' = {}
  /\ ended' = "quiet" /\ label' = "none"
  /\ timer' = (pending # {})
  /\ UNCHANGED <<inbox, marked, before, old, kept, pending, capped, told, runs, posted, access, allowed, dropped, leak, readNever, checkedNever, seenSeq, horizon, paused, tookOver, handed, assoc, edited, missed, stale, failedOnce, wrongLabel, consumedPaused, wrote, aside, resumed, extra, cutOnce, cutTook, unanswered>>

\* He writes to the bot (once in the model) and an ordinary turn in the chat's own session starts. A signal call in
\* flight, or its retry, steps aside: the runner stops it, puts back what it had, uncounted, and keeps the run open.
YouWrite ==
  /\ ~wrote /\ ~paused
  /\ wrote' = TRUE /\ unanswered' = TRUE
  /\ turn' = "ordinary" /\ label' = "none"
  /\ aside' = (aside \/ turn \in {"trying", "running", "retrying"})
  /\ IF turn \in {"trying", "running"}
       THEN LET back == {s \in inflight: Readable(Source(s)) /\ (assoc[s] \cap Matches(s)) # {}}
            IN /\ assoc' = [s \in Signals |-> IF s \in back THEN assoc[s] \cap Matches(s) ELSE assoc[s]]
               /\ pending' = IF back # {} THEN back ELSE pending
               /\ capped' = IF back # {} THEN capped \cup pending \cup inCapped ELSE capped
               /\ dropped' = dropped \cup (inflight \ back) \cup (IF back = {} THEN inCapped ELSE {})
               /\ resumed' = IF turn = "running" THEN inflight \cup inCapped ELSE resumed
               /\ runs' = runs - 1 /\ inflight' = {} /\ inCapped' = {}
       ELSE UNCHANGED <<assoc, pending, capped, dropped, resumed, runs, inflight, inCapped>>
  /\ UNCHANGED <<inbox, marked, before, old, kept, told, posted, ended, timer, access, allowed, leak, readNever, checkedNever, seenSeq, horizon, paused, tookOver, handed, edited, missed, stale, failedOnce, wrongLabel, consumedPaused, extra, cutOnce, cutTook, runTook>>

\* He has his answer. A run that stepped aside asks for its signals again, in its own session.
OrdinaryReply ==
  /\ turn = "ordinary"
  /\ wrongLabel' = (wrongLabel \/ label = "signal")
  /\ turn' = (IF aside THEN "retrying" ELSE "idle") /\ aside' = FALSE
  /\ label' = "none" /\ posted' = TRUE /\ ended' = "message" /\ unanswered' = FALSE
  /\ timer' = (pending # {})
  /\ UNCHANGED <<inbox, marked, before, old, kept, pending, capped, told, runs,
       access, allowed, dropped, leak, readNever, checkedNever, seenSeq, horizon, paused, tookOver,
       handed, assoc, edited, missed, stale, inflight, inCapped, failedOnce, consumedPaused, wrote, resumed, extra, cutOnce, cutTook, runTook>>

\* The oldest signal turn ages out of the last hour.
HourPasses ==
  /\ runs > 0
  /\ runs' = runs - 1
  /\ UNCHANGED <<inbox, marked, before, old, kept, pending, capped, told, turn, posted, ended, timer,
       access, allowed, dropped, leak, readNever, checkedNever, seenSeq, horizon, paused, tookOver,
       handed, assoc, edited, missed, stale, inflight, inCapped, failedOnce, label, wrongLabel, consumedPaused, wrote, aside, resumed, extra, cutOnce, cutTook, unanswered, runTook>>

\* The event log keeps seen ids, horizons, pending, capped and runs; the cursor file keeps marked; the chat keeps his
\* messages. Timers and a turn the runner held are lost. openRoutineHistory() ends every routine run left open as
\* skipped ("Chitti restarted during the run"), one that stepped aside included, and discards the signals it took that
\* wait again. What it took is dropped on purpose. Startup resumes a cut-off turn he started.
ChittiRestarts ==
  LET routineTurn == turn \in {"trying", "running", "retrying"} \/ aside
      discarded == IF routineTurn THEN pending \cap runTook ELSE {}
  IN /\ handed' = FALSE /\ label' = "none"
     /\ turn' = IF turn = "ordinary" THEN "ordinary" ELSE "idle"
     /\ pending' = pending \ discarded
     /\ capped' = IF pending' = {} THEN {} ELSE capped
     /\ dropped' = dropped \cup discarded \cup (IF routineTurn THEN inflight \cup inCapped ELSE {})
                  \cup (IF pending' = {} THEN capped ELSE {})
     /\ timer' = (pending' # {})
     /\ inflight' = {} /\ inCapped' = {} /\ aside' = FALSE /\ extra' = FALSE
     /\ runTook' = {}
     /\ UNCHANGED <<inbox, marked, before, old, kept, told, runs, posted, ended, access, allowed, leak, readNever, checkedNever, seenSeq, horizon, paused, tookOver, assoc, edited, missed, stale, failedOnce, wrongLabel, consumedPaused, wrote, resumed, cutOnce, cutTook, unanswered>>

\* An update stopped the bot between two calls (bot/SafeRestart.tla). The turn that has the signals goes on with them in its
\* own session, and its run stays open. A run that waited for a retry or stepped aside had put its signals back: startup
\* plans them again, and the run ends when the turn does.
ChittiCarriesOn ==
  /\ turn # "idle" /\ ~paused
  /\ handed' = FALSE /\ extra' = FALSE /\ aside' = FALSE
  /\ turn' = (IF turn = "retrying" THEN "idle" ELSE turn)
  /\ label' = (IF turn = "retrying" THEN "none" ELSE label)
  /\ runTook' = (IF turn \in {"trying", "running"} THEN runTook ELSE {})
  /\ timer' = (pending # {})
  /\ UNCHANGED <<inbox, marked, before, old, kept, pending, capped, told, runs, posted, ended, access, allowed, dropped, leak, readNever, checkedNever, seenSeq, horizon, paused, tookOver, assoc, edited, missed, stale, inflight, inCapped, failedOnce, wrongLabel, consumedPaused, wrote, resumed, cutOnce, cutTook, unanswered>>

\* He pauses the bot (once in the model), while it is idle or waiting to retry.
YouPause ==
  /\ ~tookOver /\ turn \in {"idle", "retrying"}
  /\ paused' = TRUE /\ tookOver' = TRUE
  /\ UNCHANGED <<inbox, marked, before, old, kept, pending, capped, told, runs, turn, posted, ended, timer,
       access, allowed, dropped, leak, readNever, checkedNever, seenSeq, horizon,
       handed, assoc, edited, missed, stale, inflight, inCapped, failedOnce, label, wrongLabel, consumedPaused, wrote, aside, resumed, extra, cutOnce, cutTook, unanswered, runTook>>

\* He resumes the bot, and bot.resumed plans delivery again.
YouResume ==
  /\ paused
  /\ paused' = FALSE /\ timer' = (pending # {})
  /\ UNCHANGED <<turn, aside, inbox, marked, before, old, kept, pending, capped, told, runs, posted, ended, access, allowed, dropped, leak, readNever, checkedNever, seenSeq, horizon, tookOver, handed, assoc, edited, missed, stale, inflight, inCapped, failedOnce, label, wrongLabel, consumedPaused, wrote, resumed, extra, cutOnce, cutTook, unanswered, runTook>>

Close(src) ==
  LET gone == {s \in pending: Source(s) = src}
      left == pending \ gone
  IN /\ pending' = left
     /\ capped' = IF left = {} THEN {} ELSE capped
     /\ dropped' = dropped \cup gone \cup (IF left = {} THEN capped ELSE {})

\* He pauses the bot while a model call is out and the harness hasn't taken it yet (no event from it): the call is cut
\* off, and what it took goes back, uncounted, for after he resumes it.
TryInterrupted ==
  /\ turn = "trying" /\ ~tookOver
  /\ paused' = TRUE /\ tookOver' = TRUE /\ cutOnce' = TRUE /\ cutTook' = inflight
  /\ LET back == {s \in inflight: Readable(Source(s)) /\ (assoc[s] \cap Matches(s)) # {}}
     IN /\ assoc' = [s \in Signals |-> IF s \in back THEN assoc[s] \cap Matches(s) ELSE assoc[s]]
        /\ pending' = IF back # {} THEN back ELSE pending
        /\ capped' = IF back # {} THEN capped \cup pending \cup inCapped ELSE capped
        /\ dropped' = dropped \cup (inflight \ back) \cup (IF back = {} THEN inCapped ELSE {})
  /\ runs' = runs - 1
  /\ inflight' = {} /\ inCapped' = {}
  /\ turn' = "idle" /\ label' = "none" /\ runTook' = {}
  /\ UNCHANGED <<inbox, marked, before, old, kept, told, posted, ended, timer, access, allowed, leak, readNever, checkedNever, seenSeq, horizon, handed, edited, missed, stale, failedOnce, wrongLabel, consumedPaused, wrote, aside, resumed, extra, unanswered>>

\* In the old runner his message could start a second model call while a retry waited; that call ends here.
ExtraReply ==
  /\ extra
  /\ extra' = FALSE
  /\ UNCHANGED <<inbox, marked, before, old, kept, pending, capped, told, runs, turn, posted, ended, timer, access, allowed, dropped, leak, readNever, checkedNever, seenSeq, horizon, paused, tookOver, handed, assoc, edited, missed, stale, inflight, inCapped, failedOnce, label, wrongLabel, consumedPaused, wrote, aside, resumed, cutOnce, cutTook, unanswered, runTook>>

\* He takes away the bot's Gmail account or Notifications plugin (bot.updated).
YouTakeAccess ==
  /\ \E src \in access: access' = access \ {src} /\ Close(src)
  /\ UNCHANGED <<inbox, marked, before, old, kept, told, runs, turn, posted, ended, timer,
       allowed, leak, readNever, checkedNever, seenSeq, horizon, paused, tookOver,
       handed, assoc, edited, missed, stale, inflight, inCapped, failedOnce, label, wrongLabel, consumedPaused, wrote, aside, resumed, extra, cutOnce, cutTook, unanswered, runTook>>

\* He sets the read rule for Gmail or Notifications to Asks or Never (rule.saved).
YouStopReading ==
  /\ \E src \in allowed: allowed' = allowed \ {src} /\ Close(src)
  /\ UNCHANGED <<inbox, marked, before, old, kept, told, runs, turn, posted, ended, timer,
       access, leak, readNever, checkedNever, seenSeq, horizon, paused, tookOver,
       handed, assoc, edited, missed, stale, inflight, inCapped, failedOnce, label, wrongLabel, consumedPaused, wrote, aside, resumed, extra, cutOnce, cutTook, unanswered, runTook>>

\* He edits "rides" to watch another app (routine.updated with a new trigger): waiting signals lose "rides".
YouEditWatch ==
  /\ ~edited
  /\ edited' = TRUE
  /\ LET keep == [s \in Signals |-> IF s \in pending THEN assoc[s] \ {"rides"} ELSE assoc[s]]
         left == {s \in pending: keep[s] # {}}
     IN /\ assoc' = keep
        /\ pending' = left
        /\ capped' = IF left = {} THEN {} ELSE capped
        /\ dropped' = dropped \cup (pending \ left) \cup (IF left = {} THEN capped ELSE {})
  /\ UNCHANGED <<inbox, marked, before, old, kept, told, runs, turn, posted, ended, timer,
       access, allowed, leak, readNever, checkedNever, seenSeq, horizon, paused, tookOver,
       handed, missed, stale, inflight, inCapped, failedOnce, label, wrongLabel, consumedPaused, wrote, aside, resumed, extra, cutOnce, cutTook, unanswered, runTook>>

Next ==
  \/ MailArrives \/ GmailMarksStart \/ GmailChecks \/ PhonePosts
  \/ Deliver \/ RunnerTakes \/ TryWorks \/ TryFails \/ RetryTakes \/ TimerFiresWhileBusy
  \/ BotTellsHim \/ BotStaysQuiet \/ YouWrite \/ OrdinaryReply \/ HourPasses \/ ChittiRestarts \/ ChittiCarriesOn
  \/ YouPause \/ YouResume \/ YouTakeAccess \/ YouStopReading \/ YouEditWatch \/ TryInterrupted \/ ExtraReply

\* The runner's asking is strongly fair: restarts can't keep throwing away the turn it holds forever.
Spec ==
  /\ Init /\ [][Next]_vars
  /\ WF_vars(Deliver) /\ SF_vars(RunnerTakes) /\ WF_vars(TryWorks) /\ WF_vars(RetryTakes)
  /\ WF_vars(TimerFiresWhileBusy) /\ WF_vars(BotTellsHim \/ BotStaysQuiet) /\ WF_vars(OrdinaryReply)
  /\ WF_vars(HourPasses) /\ WF_vars(YouResume) /\ WF_vars(ExtraReply)

\* Signals-live.cfg checks the liveness rule on a narrower run, because its graph over every state doesn't fit on
\* this Mac's disk: no watch edits, no read-rule changes, and he doesn't write. A pause, retries, restarts and
\* taking away access stay in.
LiveSmall == ~edited /\ allowed = Sources /\ ~wrote

\* Signals-chart.cfg draws a smaller run: access and read rules stay as they are, no edit, no pause, he doesn't write, mail
\* never arrives before the first check, and states that differ only in ghosts or the seen cache merge.
ChartSmall ==
  /\ allowed = Sources /\ access = Sources /\ ~edited /\ ~wrote /\ ~tookOver /\ ~cutOnce /\ "mail" \notin before
ChartView == <<marked, inbox, before, kept, pending, capped, runs, turn, ended, timer, access, paused, tookOver,
  handed, inflight, inCapped>>

\* One signal never wakes the bot twice, also after it left the seen cache. Resuming a cut run is the same wake.
NoDoubleWake == \A s \in Signals: told[s] <= 1
\* Every stored signal is waiting, in a try, dropped on purpose, or was told.
MatchedSignalReachesBot == \A s \in kept: s \in pending \cup capped \cup inflight \cup inCapped \cup dropped \/ told[s] > 0
\* No more signal turns in an hour than the cap.
NoWakeStorm == runs <= Cap
\* A signal turn that ends quietly posted nothing.
QuietMeansNoMessage == ended = "quiet" => ~posted
\* Only signals a routine wants are ever stored.
UnmatchedNeverStored == kept \subseteq Matching
\* Mail that was already there when watching started never fires.
OldMailNeverFires == old \cap kept = {}
\* Every stored signal is told to the bot in the end, unless it was dropped on purpose.
MatchedSignalIsHeard == \A s \in Signals: (s \in kept) ~> (told[s] > 0 \/ s \in dropped)
\* A try names every routine of the bot that wants the signal.
EveryRoutineHears == ~missed
\* A try never names a routine for a signal it matched under a trigger he has since changed.
EditDropsOldMatches == ~stale
\* No try, first or retry, carries a signal from access he took away or a source he stopped it reading.
RevokedNeverDelivers == ~leak
\* Nothing is checked or stored for a source whose read rule isn't Allow.
NeverReadsWhenRuleSaysNever == ~readNever /\ ~checkedNever
\* Nothing is taken while he has the bot's screen.
PausedNeverConsumes == ~consumedPaused
\* A reply to him never carries a signal's routine label, also when he wrote while a signal call was out.
QuietLeavesNoLabel == ~wrongLabel
\* A message he wrote is answered before any signal call goes on: until the reply comes, the chat's turn has it.
HeGetsAnAnswer == unanswered => turn = "ordinary"
\* Never two model calls for one bot at once.
OneModelCallPerBot == ~(extra /\ turn \in {"trying", "running"})
\* What a call cut off before the harness took it had is waiting again, dropped on purpose, or was told.
InterruptedReturns == \A s \in cutTook: s \in pending \cup capped \cup inflight \cup inCapped \cup dropped \/ told[s] > 0
====

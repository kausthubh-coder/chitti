---- MODULE Handoff ----
EXTENDS Naturals
\* One asking bot, one asked bot. Mirrors apps/server/src/handoff/handoffTools.ts (ask_bot, reply_bot and
\* followUpHandoffs), the handoff.* cases in packages/core/src/state.logic.ts, openHandoffs() in chat.logic.ts,
\* and the startup in app.ts (resume the bots cut off mid-turn, pickUp every queue, then handoffs.restarted()).
\* The limit is OPEN_HANDOFFS_PER_BOT = 3. A question sent while school is paused waits in school's queue: it is
\* unread until school's turn takes it in, and a paused turn can end with it still waiting. A question school's turn
\* has had is fresh until that turn ends without reply_bot; then it is nudged once. When a turn ends with a nudged one
\* still open, it closes as unanswered. A turn end leaves unread questions alone. Stop closes every open one at once.
\* asked: "idle" (no turn), "turn" (a turn runs), "queued" (no turn, a message waits because school is paused).
\* All nudged handoffs share one reminder message, since a turn end closes the older ones as it sends the next.
\* reminderSeen: school's turn has taken in that reminder. A turn takes in its queue before it can end.
\* Every answer or closed note to errands is counted when it is told, then heard or waiting in errands' queue.
\* Every reminder is counted when it is sent, then seen by school's turn, waiting unseen, or dropped by Stop.
\* remindedUnread counts reminders sent about a question that was still unread.
CONSTANT Limit
VARIABLES fresh, unread, nudged, reminderSeen, asked, askedPaused, askerPaused,
          told, heard, waiting, reminded, seen, dropped, remindedUnread

vars == <<fresh, unread, nudged, reminderSeen, asked, askedPaused, askerPaused, told, heard, waiting, reminded, seen,
          dropped, remindedUnread>>

open == fresh + unread + nudged
unseen == IF reminderSeen THEN 0 ELSE nudged

Tell(n) ==
  /\ told' = told + n
  /\ IF askerPaused THEN waiting' = waiting + n /\ UNCHANGED heard ELSE heard' = heard + n /\ UNCHANGED waiting

\* followUpHandoffs' turnEnded(): close the nudged ones as unanswered, nudge the ones school's turn had and tell school.
FollowUp(paused) ==
  LET remind == fresh
  IN /\ fresh' = 0 /\ unread' = fresh + unread - remind /\ nudged' = remind
     /\ reminderSeen' = FALSE /\ reminded' = reminded + remind
     /\ remindedUnread' = remindedUnread + (unread - unread')
     /\ asked' = IF remind = 0 /\ unread' = 0 THEN "idle" ELSE IF paused THEN "queued" ELSE "turn"

Init ==
  /\ fresh = 0 /\ unread = 0 /\ nudged = 0 /\ reminderSeen = FALSE /\ asked = "idle"
  /\ askedPaused = FALSE /\ askerPaused = FALSE
  /\ told = 0 /\ heard = 0 /\ waiting = 0 /\ reminded = 0 /\ seen = 0 /\ dropped = 0 /\ remindedUnread = 0

\* handoffTools.ts deliver commits the question and queue entry together. drain waits for a busy manager.
BotAsks ==
  /\ open < Limit
  /\ unread' = unread + 1 /\ UNCHANGED fresh
  /\ asked' = IF asked = "idle" THEN (IF askedPaused THEN "queued" ELSE "turn") ELSE asked
  /\ UNCHANGED <<nudged, reminderSeen, askedPaused, askerPaused, told, heard, waiting, reminded, seen, dropped,
                 remindedUnread>>

AskedBotReadsQueue ==
  /\ asked = "turn" /\ ~askedPaused /\ unread > 0
  /\ fresh' = fresh + unread /\ unread' = 0
  /\ UNCHANGED <<nudged, reminderSeen, asked, askedPaused, askerPaused, told, heard, waiting, reminded, seen, dropped,
                 remindedUnread>>

AskedBotSeesReminder ==
  /\ asked = "turn" /\ unseen > 0
  /\ reminderSeen' = TRUE /\ seen' = seen + nudged
  /\ UNCHANGED <<fresh, unread, nudged, asked, askedPaused, askerPaused, told, heard, waiting, reminded, dropped,
                 remindedUnread>>

AskedBotReplies ==
  /\ asked = "turn" /\ unseen = 0
  /\ \/ fresh > 0 /\ fresh' = fresh - 1 /\ UNCHANGED <<nudged, reminderSeen>>
     \/ nudged > 0 /\ nudged' = nudged - 1 /\ reminderSeen' = (nudged' > 0) /\ UNCHANGED fresh
  /\ told' = told + 1 /\ waiting' = waiting + 1 /\ UNCHANGED heard
  /\ UNCHANGED <<unread, asked, askedPaused, askerPaused, reminded, seen, dropped, remindedUnread>>

\* settle(): a turn ends once its queue is empty, or while school is paused.
AskedBotTurnEnds ==
  /\ asked = "turn" /\ unseen = 0 /\ (askedPaused \/ unread = 0)
  /\ FollowUp(askedPaused)
  /\ Tell(nudged)
  /\ UNCHANGED <<askedPaused, askerPaused, seen, dropped>>

YouStopAskedBot ==
  /\ fresh' = 0 /\ unread' = 0 /\ nudged' = 0 /\ reminderSeen' = FALSE /\ asked' = "idle"
  /\ dropped' = dropped + unseen
  /\ Tell(open)
  /\ UNCHANGED <<askedPaused, askerPaused, reminded, seen, remindedUnread>>

YouWriteToAskedBot ==
  /\ asked = "idle"
  /\ asked' = IF askedPaused THEN "queued" ELSE "turn"
  /\ UNCHANGED <<fresh, unread, nudged, reminderSeen, askedPaused, askerPaused, told, heard, waiting, reminded, seen,
                 dropped, remindedUnread>>

AskedPauses ==
  /\ ~askedPaused
  /\ askedPaused' = TRUE
  /\ UNCHANGED <<fresh, unread, nudged, reminderSeen, asked, askerPaused, told, heard, waiting, reminded, seen,
                 dropped, remindedUnread>>

AskedResumes ==
  /\ askedPaused
  /\ askedPaused' = FALSE
  /\ asked' = IF asked = "queued" THEN "turn" ELSE asked
  /\ UNCHANGED <<fresh, unread, nudged, reminderSeen, askerPaused, told, heard, waiting, reminded, seen, dropped,
                 remindedUnread>>

AskerPauses ==
  /\ ~askerPaused
  /\ askerPaused' = TRUE
  /\ UNCHANGED <<fresh, unread, nudged, reminderSeen, asked, askedPaused, told, heard, waiting, reminded, seen,
                 dropped, remindedUnread>>

AskerResumes ==
  /\ askerPaused
  /\ askerPaused' = FALSE /\ heard' = heard + waiting /\ waiting' = 0
  /\ UNCHANGED <<fresh, unread, nudged, reminderSeen, asked, askedPaused, told, reminded, seen, dropped,
                 remindedUnread>>

\* Pauses are in memory, so a restart clears them. The runner's queue is in the event log, so errands' news survives.
\* A bot cut off mid-turn is resumed and pickUp() starts one with a waiting message: both are mid-turn.
\* Then restarted() follows up only an asked bot that is still idle, as if its turn had ended.
ChittiRestarts ==
  /\ askedPaused' = FALSE /\ askerPaused' = FALSE
  /\ IF asked = "idle" /\ open > 0
       THEN FollowUp(FALSE) /\ told' = told + nudged /\ heard' = heard + nudged
       ELSE /\ asked' = IF asked = "queued" THEN "turn" ELSE asked
            /\ UNCHANGED <<fresh, unread, nudged, reminderSeen, reminded, told, heard, remindedUnread>>
  /\ UNCHANGED <<waiting, seen, dropped>>

AskerPicksUp ==
  /\ waiting > 0 /\ ~askerPaused
  /\ heard' = heard + waiting /\ waiting' = 0
  /\ UNCHANGED <<fresh, unread, nudged, reminderSeen, asked, askedPaused, askerPaused, told, reminded, seen, dropped,
                 remindedUnread>>

Next ==
  \/ BotAsks \/ AskedBotReadsQueue \/ AskedBotSeesReminder \/ AskedBotReplies \/ AskedBotTurnEnds \/ YouStopAskedBot
  \/ YouWriteToAskedBot \/ AskedPauses \/ AskedResumes \/ AskerPauses \/ AskerResumes \/ ChittiRestarts
  \/ AskerPicksUp

\* TLC explores up to three notes to errands and two reminders.
Small == told <= 3 /\ reminded <= 2
\* The chart merges states that differ only in counts. It explores fewer states, so use it to draw, never to check.
ChartView == <<fresh, unread, nudged, reminderSeen, asked, askedPaused, askerPaused, waiting > 0,
               told = heard + waiting, reminded = seen + unseen + dropped, remindedUnread = 0>>

\* A question another bot holds is being worked on, so "Talking to school…" is true.
NoStuckQuestion == open > 0 => asked /= "idle"
\* Stuck questions don't use up the three a bot may have out.
BotCanStillAsk == ~(open = Limit /\ asked = "idle")
\* An answer that was sent reaches the bot that asked: it is heard or waiting in errands' queue.
AnswerReachesAsker == told = heard + waiting
\* errands hears "school didn't answer" only after a turn of school's that had the reminder has ended:
\* every reminder is seen by school's turn, still waiting, or dropped by Stop.
ReminderGetsATurn == reminded = seen + unseen + dropped
\* school is reminded only about a question that a turn of its own has had.
ReminderAfterQuestion == remindedUnread = 0
====

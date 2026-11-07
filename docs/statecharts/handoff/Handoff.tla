---- MODULE Handoff ----
EXTENDS Naturals
\* One asking bot, one asked bot. Mirrors apps/server/src/handoff/handoffTools.ts (ask_bot, reply_bot and
\* followUpHandoffs), the handoff.* cases in packages/core/src/state.logic.ts, openHandoffs() in chat.logic.ts,
\* and the startup in app.ts (resume the bots cut off mid-turn, pickUp every queue, then handoffs.restarted()).
\* The limit is OPEN_HANDOFFS_PER_BOT = 3. An open handoff is fresh until the asked bot's turn ends without
\* reply_bot; then it is nudged once. When a turn ends with a nudged one still open, it closes as unanswered.
\* Stop on the asked bot closes every open one at once.
\* asked: "idle" (no turn), "turn" (a turn runs), "queued" (no turn, a message waits because school is paused).
\* All nudged handoffs share one reminder message, since a turn end closes the older ones as it sends the next.
\* reminderSeen: school's turn has taken in that reminder. A turn takes in its queue before it can end.
CONSTANT Limit
VARIABLES fresh, nudged, reminderSeen, asked, askedPaused, askerPaused, answerQueued, answerLost, closedEarly

vars == <<fresh, nudged, reminderSeen, asked, askedPaused, askerPaused, answerQueued, answerLost, closedEarly>>

open == fresh + nudged
unseen == nudged > 0 /\ ~reminderSeen

\* errands' queued news may leave only when Chitti hands it over. School's unseen reminder may leave only when
\* school takes it in or he presses Stop; it stays put when the same reminder is still out and no newer one replaced it.
Track(handsOver, seesOrStops) ==
  /\ answerLost' = (answerQueued /\ ~answerQueued' /\ ~handsOver)
  /\ closedEarly' = (unseen /\ ~seesOrStops /\ ~(nudged' = nudged /\ ~reminderSeen' /\ fresh' >= fresh))

\* followUpHandoffs' turnEnded(): close the nudged ones as unanswered, nudge the fresh ones and tell school.
FollowUp(paused) ==
  /\ fresh' = 0 /\ nudged' = fresh /\ reminderSeen' = FALSE
  /\ asked' = IF fresh = 0 THEN "idle" ELSE IF paused THEN "queued" ELSE "turn"

Init ==
  /\ fresh = 0 /\ nudged = 0 /\ reminderSeen = FALSE /\ asked = "idle" /\ askedPaused = FALSE
  /\ askerPaused = FALSE /\ answerQueued = FALSE /\ answerLost = FALSE /\ closedEarly = FALSE

BotAsks ==
  /\ open < Limit
  /\ fresh' = fresh + 1
  /\ asked' = IF asked = "idle" THEN (IF askedPaused THEN "queued" ELSE "turn") ELSE asked
  /\ UNCHANGED <<nudged, reminderSeen, askedPaused, askerPaused, answerQueued>>
  /\ Track(FALSE, FALSE)

AskedBotSeesReminder ==
  /\ asked = "turn" /\ unseen
  /\ reminderSeen' = TRUE
  /\ UNCHANGED <<fresh, nudged, asked, askedPaused, askerPaused, answerQueued>>
  /\ Track(FALSE, TRUE)

AskedBotReplies ==
  /\ asked = "turn" /\ ~unseen
  /\ \/ fresh > 0 /\ fresh' = fresh - 1 /\ UNCHANGED <<nudged, reminderSeen>>
     \/ nudged > 0 /\ nudged' = nudged - 1 /\ reminderSeen' = (nudged' > 0) /\ UNCHANGED fresh
  /\ answerQueued' = (answerQueued \/ askerPaused)
  /\ UNCHANGED <<asked, askedPaused, askerPaused>>
  /\ Track(FALSE, FALSE)

AskedBotTurnEnds ==
  /\ asked = "turn" /\ ~unseen
  /\ FollowUp(askedPaused)
  /\ answerQueued' = (answerQueued \/ (askerPaused /\ nudged > 0))
  /\ UNCHANGED <<askedPaused, askerPaused>>
  /\ Track(FALSE, FALSE)

YouStopAskedBot ==
  /\ fresh' = 0 /\ nudged' = 0 /\ reminderSeen' = FALSE /\ asked' = "idle"
  /\ answerQueued' = (answerQueued \/ (askerPaused /\ open > 0))
  /\ UNCHANGED <<askedPaused, askerPaused>>
  /\ Track(FALSE, TRUE)

YouWriteToAskedBot ==
  /\ asked = "idle"
  /\ asked' = IF askedPaused THEN "queued" ELSE "turn"
  /\ UNCHANGED <<fresh, nudged, reminderSeen, askedPaused, askerPaused, answerQueued>>
  /\ Track(FALSE, FALSE)

AskedPauses ==
  /\ ~askedPaused
  /\ askedPaused' = TRUE
  /\ UNCHANGED <<fresh, nudged, reminderSeen, asked, askerPaused, answerQueued>>
  /\ Track(FALSE, FALSE)

AskedResumes ==
  /\ askedPaused
  /\ askedPaused' = FALSE
  /\ asked' = IF asked = "queued" THEN "turn" ELSE asked
  /\ UNCHANGED <<fresh, nudged, reminderSeen, askerPaused, answerQueued>>
  /\ Track(FALSE, FALSE)

AskerPauses ==
  /\ ~askerPaused
  /\ askerPaused' = TRUE
  /\ UNCHANGED <<fresh, nudged, reminderSeen, asked, askedPaused, answerQueued>>
  /\ Track(FALSE, FALSE)

AskerResumes ==
  /\ askerPaused
  /\ askerPaused' = FALSE /\ answerQueued' = FALSE
  /\ UNCHANGED <<fresh, nudged, reminderSeen, asked, askedPaused>>
  /\ Track(TRUE, FALSE)

\* Pauses are in memory, so a restart clears them. The runner's queue is in the event log, so errands' news survives.
\* A bot cut off mid-turn is resumed and pickUp() starts one with a waiting message: both are mid-turn.
\* Then restarted() follows up only an asked bot that is still idle, as if its turn had ended.
ChittiRestarts ==
  /\ askedPaused' = FALSE /\ askerPaused' = FALSE /\ answerQueued' = answerQueued
  /\ IF asked = "idle" /\ open > 0
       THEN FollowUp(FALSE)
       ELSE /\ asked' = IF asked = "queued" THEN "turn" ELSE asked
            /\ UNCHANGED <<fresh, nudged, reminderSeen>>
  /\ Track(FALSE, FALSE)

AskerPicksUp ==
  /\ answerQueued /\ ~askerPaused
  /\ answerQueued' = FALSE
  /\ UNCHANGED <<fresh, nudged, reminderSeen, asked, askedPaused, askerPaused>>
  /\ Track(TRUE, FALSE)

Next ==
  \/ BotAsks \/ AskedBotSeesReminder \/ AskedBotReplies \/ AskedBotTurnEnds \/ YouStopAskedBot
  \/ YouWriteToAskedBot \/ AskedPauses \/ AskedResumes \/ AskerPauses \/ AskerResumes \/ ChittiRestarts
  \/ AskerPicksUp

\* A question another bot holds is being worked on, so "Talking to school…" is true.
NoStuckQuestion == open > 0 => asked /= "idle"
\* Stuck questions don't use up the three a bot may have out.
BotCanStillAsk == ~(open = Limit /\ asked = "idle")
\* An answer that was sent reaches the bot that asked.
AnswerReachesAsker == ~answerLost
\* errands hears "school didn't answer" only after a turn of school's that had the reminder has ended.
ReminderGetsATurn == ~closedEarly
====

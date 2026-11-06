---- MODULE Handoff ----
EXTENDS Naturals
\* One asking bot, one asked bot. Mirrors apps/server/src/handoff/handoffTools.ts (ask_bot, reply_bot and
\* followUpHandoffs), the handoff.* cases in packages/core/src/state.logic.ts and openHandoffs() in chat.logic.ts.
\* The limit is OPEN_HANDOFFS_PER_BOT = 3. An open handoff is fresh until the asked bot's turn ends without
\* reply_bot; then it is nudged once. When a turn ends with a nudged one still open, it closes as unanswered.
\* Stop on the asked bot closes every open one at once. "working" means a turn runs or a message waits for one.
CONSTANT Limit
VARIABLES fresh, nudged, asked, askerPaused, answerQueued, answerLost

vars == <<fresh, nudged, asked, askerPaused, answerQueued, answerLost>>

open == fresh + nudged

Init ==
  /\ fresh = 0 /\ nudged = 0 /\ asked = "idle"
  /\ askerPaused = FALSE /\ answerQueued = FALSE /\ answerLost = FALSE

BotAsks ==
  /\ open < Limit
  /\ fresh' = fresh + 1 /\ asked' = "working" /\ answerLost' = FALSE
  /\ UNCHANGED <<nudged, askerPaused, answerQueued>>

AskedBotReplies ==
  /\ asked = "working"
  /\ \/ fresh > 0 /\ fresh' = fresh - 1 /\ UNCHANGED nudged
     \/ nudged > 0 /\ nudged' = nudged - 1 /\ UNCHANGED fresh
  /\ answerQueued' = (answerQueued \/ askerPaused)
  /\ answerLost' = FALSE
  /\ UNCHANGED <<asked, askerPaused>>

AskedBotTurnEnds ==
  /\ asked = "working"
  /\ fresh' = 0 /\ nudged' = fresh
  /\ asked' = IF fresh > 0 THEN "working" ELSE "idle"
  /\ answerQueued' = (answerQueued \/ (askerPaused /\ nudged > 0))
  /\ answerLost' = FALSE
  /\ UNCHANGED askerPaused

YouStopAskedBot ==
  /\ fresh' = 0 /\ nudged' = 0 /\ asked' = "idle"
  /\ answerQueued' = (answerQueued \/ (askerPaused /\ open > 0))
  /\ answerLost' = FALSE
  /\ UNCHANGED askerPaused

YouWriteToAskedBot ==
  /\ asked = "idle"
  /\ asked' = "working" /\ answerLost' = FALSE
  /\ UNCHANGED <<fresh, nudged, askerPaused, answerQueued>>

AskerPauses ==
  /\ ~askerPaused
  /\ askerPaused' = TRUE /\ answerLost' = FALSE
  /\ UNCHANGED <<fresh, nudged, asked, answerQueued>>

AskerResumes ==
  /\ askerPaused
  /\ askerPaused' = FALSE /\ answerQueued' = FALSE /\ answerLost' = FALSE
  /\ UNCHANGED <<fresh, nudged, asked>>

\* A bot cut off mid-turn is resumed; an asked bot with open handoffs and no turn is treated as if its turn ended.
\* The runner's queue is in the event log, so a waiting answer survives the restart (answerQueued' = answerQueued);
\* pickUp() then hands it to the asker. An answer is lost when a restart drops it from the queue.
ChittiRestarts ==
  /\ askerPaused' = FALSE /\ answerQueued' = answerQueued
  /\ answerLost' = (answerQueued /\ ~answerQueued')
  /\ UNCHANGED <<fresh, nudged, asked>>

AskerPicksUp ==
  /\ answerQueued /\ ~askerPaused
  /\ answerQueued' = FALSE /\ answerLost' = FALSE
  /\ UNCHANGED <<fresh, nudged, asked, askerPaused>>

Next ==
  \/ BotAsks \/ AskedBotReplies \/ AskedBotTurnEnds \/ YouStopAskedBot \/ YouWriteToAskedBot
  \/ AskerPauses \/ AskerResumes \/ ChittiRestarts \/ AskerPicksUp

\* A question another bot holds is being worked on, so "Talking to school…" is true.
NoStuckQuestion == open > 0 => asked = "working"
\* Stuck questions don't use up the three a bot may have out.
BotCanStillAsk == ~(open = Limit /\ asked = "idle")
\* An answer that was sent reaches the bot that asked.
AnswerReachesAsker == ~answerLost
====

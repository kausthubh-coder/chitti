---- MODULE Handoff ----
EXTENDS Naturals
\* One asking bot, one asked bot. Mirrors apps/server/src/handoff/handoffTools.ts, the note flip in
\* packages/core/src/state.logic.ts and openHandoffs() in chat.logic.ts. The limit is OPEN_HANDOFFS_PER_BOT = 3.
CONSTANT Limit
VARIABLES open, asked, askerPaused, answerQueued, answerLost

vars == <<open, asked, askerPaused, answerQueued, answerLost>>

Init == open = 0 /\ asked = "idle" /\ askerPaused = FALSE /\ answerQueued = FALSE /\ answerLost = FALSE

BotAsks ==
  /\ open < Limit
  /\ open' = open + 1 /\ asked' = "working" /\ answerLost' = FALSE
  /\ UNCHANGED <<askerPaused, answerQueued>>

AskedBotReplies ==
  /\ open > 0 /\ asked = "working"
  /\ open' = open - 1
  /\ asked' = IF open = 1 THEN "idle" ELSE "working"
  /\ answerQueued' = (answerQueued \/ askerPaused)
  /\ answerLost' = FALSE
  /\ UNCHANGED askerPaused

AskedBotFinishesWithoutReply ==
  /\ asked = "working"
  /\ asked' = "idle" /\ answerLost' = FALSE
  /\ UNCHANGED <<open, askerPaused, answerQueued>>

YouWriteToAskedBot ==
  /\ asked = "idle" /\ open > 0
  /\ asked' = "working" /\ answerLost' = FALSE
  /\ UNCHANGED <<open, askerPaused, answerQueued>>

AskerPauses ==
  /\ ~askerPaused
  /\ askerPaused' = TRUE /\ answerLost' = FALSE
  /\ UNCHANGED <<open, asked, answerQueued>>

AskerResumes ==
  /\ askerPaused
  /\ askerPaused' = FALSE /\ answerQueued' = FALSE /\ answerLost' = FALSE
  /\ UNCHANGED <<open, asked>>

ChittiRestarts ==
  /\ askerPaused' = FALSE /\ answerQueued' = FALSE /\ answerLost' = answerQueued
  /\ UNCHANGED <<open, asked>>

Next ==
  \/ BotAsks \/ AskedBotReplies \/ AskedBotFinishesWithoutReply \/ YouWriteToAskedBot
  \/ AskerPauses \/ AskerResumes \/ ChittiRestarts

\* A question another bot holds is being worked on, so "Talking to school…" is true.
NoStuckQuestion == open > 0 => asked = "working"
\* Stuck questions don't use up the three a bot may have out.
BotCanStillAsk == ~(open = Limit /\ asked = "idle")
\* An answer that was sent reaches the bot that asked.
AnswerReachesAsker == ~answerLost
====

# Handoff

TLC reached 44 states and 252 steps. The chart draws 5 states and 16 arrows.
The chart does not draw 71 steps that stay in one chart state.
The view hides 41 steps, so the chart does not draw them.

## AnswerReachesAsker breaks
The shortest path has 4 steps:
0. No question out
1. errands pauses: No question out
2. errands asks: Talking to school, school working
3. school replies [errands is paused]: Talked to school, news waiting for errands
4. Chitti restarts: Told, but errands never heard it

## Rules that hold
NoStuckQuestion, BotCanStillAsk, NoDeadlock

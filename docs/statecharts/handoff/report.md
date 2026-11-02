# Handoff

TLC reached 28 states and 112 steps. The chart draws 6 states and 12 arrows.
The chart does not draw 30 steps that stay in one chart state.
The view hides 45 steps, so the chart does not draw them.

## NoStuckQuestion breaks
The shortest path has 2 steps:
0. No question out
1. errands asks: Talking to school, school working
2. school's turn ends with no reply: Talking to school, school has stopped

## AnswerReachesAsker breaks
The shortest path has 4 steps:
0. No question out
1. errands pauses: No question out
2. errands asks: Talking to school, school working
3. school replies [errands is paused]: Talked to school, answer waiting for errands
4. Chitti restarts: Answered, but errands never heard it

## BotCanStillAsk breaks
The shortest path has 4 steps:
0. No question out
1. errands asks: Talking to school, school working
2. errands asks: Talking to school, school working
3. errands asks: Talking to school, school working
4. school's turn ends with no reply [three are out]: Three stuck: errands can't ask anyone

## Rules that hold
NoDeadlock

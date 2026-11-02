# CardLife

TLC reached 22 states and 54 steps. The chart draws 9 states and 16 arrows.
The chart does not draw 2 steps that stay in one chart state.
The view hides 11 steps, so the chart does not draw them.

## NoDeadCards breaks
The shortest path has 2 steps:
0. No card
1. bot is blocked, or asks to send: Up, bot waiting on it
2. restart [approval]: Up, nobody waiting

## Rules that hold
SendsOnlyWhatYouSaw, SendsOnlyOnApproval, NoDeadlock

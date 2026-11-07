# BotAtWork

TLC reached 3,456 states, more than the chart budget of 500, so the command wrote no chart.mmd.

## Rules that hold
StaysStillWhileYouDrive, ManagerHearsAboutCutOffWork, StopMeansStop, FinishedWorkReports, MessagesArrive, NoDeadlock

## The chart (BotAtWork-chart.cfg)

TLC reached 216 states and 1195 steps. The chart draws 6 states and 19 arrows.
The chart does not draw 632 steps that stay in one chart state.
The view hides 185 steps, so the chart does not draw them.
With VIEW, TLC keeps one representative for each group of states that it counts as the same. An arrow can lead to the representative rather than to the state that the step reaches.

Rules checked on the chart run (the counting rules need the full run):
StaysStillWhileYouDrive, ManagerHearsAboutCutOffWork, StopMeansStop, NoDeadlock

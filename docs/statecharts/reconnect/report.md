# Reconnect

TLC reached 5,592 states, more than the chart budget of 500, so the command wrote no chart.mmd.

## Rules that hold
ShowsLiveStateOnOpen, NothingLost, NoStaleAlert, FreshCardAlerts, NoDeadlock

## The chart (Reconnect-chart.cfg)

MaxEvents = 2, so the chart stays under the 500-state budget. It checks every rule too.

TLC reached 408 states and 856 steps. The chart draws 5 states and 11 arrows.
The chart does not draw 230 steps that stay in one chart state.

## Rules that hold
ShowsLiveStateOnOpen, NothingLost, NoStaleAlert, FreshCardAlerts, NoDeadlock

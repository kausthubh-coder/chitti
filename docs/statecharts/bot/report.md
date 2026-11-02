# BotAtWork

TLC reached 360 states and 2193 steps. The chart draws 11 states and 30 arrows.
The chart does not draw 912 steps that stay in one chart state.
The view hides 758 steps, so the chart does not draw them.

## StopMeansStop breaks
The shortest path has 3 steps:
0. Idle
1. you write: Manager answering
2. Stop: Stopping
3. restart: Working after Stop

## MessagesArrive breaks
The shortest path has 3 steps:
0. Idle
1. take over: Paused: you have its browser
2. you write: Paused: you have its browser
3. restart [a message waits]: Message gone

## FinishedWorkReports breaks
The shortest path has 4 steps:
0. Idle
1. you write: Manager answering
2. hands off a job: Worker on a job
3. take over: Paused: you have its browser
4. worker finishes anyway: Report dropped

## StaysStillWhileYouDrive breaks
The shortest path has 6 steps:
0. Idle
1. another bot takes the apps: Idle
2. you write: Manager answering
3. needs the apps: Paused: another bot has the apps
4. done: Paused: another bot has the apps
5. take over: Paused: another bot has the apps
6. apps free [you took over]: Working while you drive

## ManagerHearsAboutCutOffWork breaks
The shortest path has 6 steps:
0. Idle
1. you write: Manager answering
2. hands off a job: Worker on a job
3. done: Worker on a job
4. take over: Paused: you have its browser
5. you write: Paused: you have its browser
6. give back [a message waits]: Cut-off job forgotten

## Rules that hold
NoDeadlock

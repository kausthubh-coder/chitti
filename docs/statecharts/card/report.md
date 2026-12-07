# CardLife

## CardLife-stages-1-2.cfg and CardLife.cfg
TLC reached 77,054 states in each run. Every rule holds in both. `CardLife.cfg` also checks NoFalseFailure. Both configs turn off `FailoverChecksHistory`.

## Rules that hold
NoDeadCards, SendsOnlyWhatYouSaw, SendsOnlyOnApproval, OnlyNewestCopyAsks, OneCloseEvent, WaiterIsReal, AnswerReachesWaiter, HandlesAnswerOnce, RetryReleasesTurn, ExhaustedRetriesAreReported, DistinctActionsStayOpen, TypedAnswerCloses, NoFalseFailure, InFlightAnswerIsDurable, TakeOverPausesWaiter, LegacyClientClearsCard, ClosedAlertIsRetried, PermissionRevokedCloses, NoDeadlock

## The chart (CardLife-chart.cfg)

TLC reached 405 states and 1120 steps. The chart draws 10 states and 12 arrows.
The chart does not draw 615 steps that stay in one chart state.
The view hides 376 steps, so the chart does not draw them.

## Rules that hold
NoDeadCards, SendsOnlyWhatYouSaw, SendsOnlyOnApproval, OnlyNewestCopyAsks, OneCloseEvent, WaiterIsReal, AnswerReachesWaiter, HandlesAnswerOnce, RetryReleasesTurn, ExhaustedRetriesAreReported, DistinctActionsStayOpen, TypedAnswerCloses, InFlightAnswerIsDurable, TakeOverPausesWaiter, LegacyClientClearsCard, ClosedAlertIsRetried, PermissionRevokedCloses, NoDeadlock

# CardLife

## CardLife-stages-1-2.cfg and CardLife.cfg
TLC reached 22,264 states in each run. Every rule holds in both. `CardLife.cfg` also checks NoFalseFailure. Both configs turn off `FailoverChecksHistory`.

## Rules that hold
NoDeadCards, SendsOnlyWhatYouSaw, SendsOnlyOnApproval, OnlyNewestCopyAsks, OneCloseEvent, WaiterIsReal, AnswerReachesWaiter, HandlesAnswerOnce, RetryReleasesTurn, ExhaustedRetriesAreReported, DistinctActionsStayOpen, TypedAnswerCloses, NoFalseFailure, InFlightAnswerIsDurable, HeldCardStaysOpen, LegacyClientClearsCard, ClosedAlertIsRetried, PermissionRevokedCloses, NoDeadlock

## The chart (CardLife-chart.cfg)

TLC reached 251 states and 695 steps. The chart draws 11 states and 17 arrows.
The chart does not draw 343 steps that stay in one chart state.
The view hides 243 steps, so the chart does not draw them.

## Rules that hold
NoDeadCards, SendsOnlyWhatYouSaw, SendsOnlyOnApproval, OnlyNewestCopyAsks, OneCloseEvent, WaiterIsReal, AnswerReachesWaiter, HandlesAnswerOnce, RetryReleasesTurn, ExhaustedRetriesAreReported, DistinctActionsStayOpen, TypedAnswerCloses, InFlightAnswerIsDurable, HeldCardStaysOpen, LegacyClientClearsCard, ClosedAlertIsRetried, PermissionRevokedCloses, NoDeadlock

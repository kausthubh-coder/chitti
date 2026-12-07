# CardGroup

TLC reached 95,050 states, more than the chart budget of 500, so the command wrote no chart.mmd.

## Rules that hold
AllowAllOnlyWhatHeSaw, ChangedItemDropsOut, OnlySimilarGrouped, NoGroupAnswerFromNotificationOrVoice, OneCloseEvent, EachWaiterHearsOnce, SendsOnlyOnApproval, NoDeadlock

## TLC runs

| Config | States generated | Distinct states | Depth | Checks |
| --- | ---: | ---: | ---: | --- |
| `CardGroup.cfg` | 259,730 | 95,050 | 10 | Seven invariants and deadlock |
| `CardGroup-chart.cfg` | 72 | 9 | 5 | None |

Both runs ended with `Model checking completed. No error has been found.`

The [chart](group-chart.mmd) groups states by which reviewed cards still qualify and by how the press ended. It combines individual answers, timeouts, withdrawals, replacement and take-over into the same arrows. Posting another similar card leaves the reviewed list unchanged, so it has no arrow. The chart also leaves out what the bot does after it hears an answer.

## Counterexamples

TLC found the following shortest paths after changing one rule's guard at a time in scratch copies. See the [break table](../README.md#prove-a-rule-can-still-fail) for the edits.

| Rule | Shortest path |
| --- | --- |
| `AllowAllOnlyWhatHeSaw`, `ChangedItemDropsOut` | Review the group, replace a reviewed request, and press Allow all. The replacement gets approved. |
| `ChangedItemDropsOut` | Review the group, take over a reviewed item, and press Allow all. The held item gets approved. |
| `OnlySimilarGrouped` | Review the group with the account check disabled, then press Allow all. The other account's card closes. |
| `NoGroupAnswerFromNotificationOrVoice` | Review the group and answer from a notification. |
| `OneCloseEvent` | Review the group and press Allow all. The commit emits two closes for a single card. |
| `EachWaiterHearsOnce` | Review the group and press Allow all. The cards close without routing their answers. |
| `SendsOnlyOnApproval` | Review the group, press Deny all, and let the bot act on a decline. |

The runner reached its follow-up limit of 100,000 distinct states after finding the expected failures in the account and decline mutations. The full, unmodified run completed every check.

## Assumptions to check in the app

- At review and press, the model assumes the client submits the displayed IDs and reports its actual source. The wire command carries caller-supplied IDs and an optional `via` that the grouping helper defaults to web. Those fields alone establish neither what the person saw nor where they pressed.
- At replacement, the model checks a new ID that closes an older request and a separate new post that leaves the older card open. The current ledger only supersedes matching ask keys. Changing approval rows, preview, or subject data can change that key and leave both cards open.
- At group render, the grouping helper has no size cap. The command schema accepts at most 50 IDs, so a larger group needs a client policy before it can be answered in one press.

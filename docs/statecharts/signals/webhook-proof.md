# Webhook intake and run outcomes

TLC checked nine rules over 2,580 states. The model starts with either a manual webhook or an unapproved GitHub setup. It covers a crash after approval, a lost create response, stale hook lists, and a 422 when a hook already exists. It assumes GitHub rejects overlapping events for the same callback configuration. The model allows one repeat create and leaves out repository permissions, one bot requesting setup for another, pagination, deletion and the length of the retry timer.

A signed delivery can enter the shared queue before setup saves the remote hook ID. The model allows one delivery ID twice and one request with a bad signature. A take-over before the model takes the call puts the signal back. The runner can report a failure before the harness accepts the call. A restart skips any open run and keeps the delivery record. `DeliveryRunsOnce` counts runs the model took. HTTP tests drive setup, early delivery, replay and the resulting routine history through the server.

| Broken copy | Rule that fails | Shortest path |
| --- | --- | --- |
| `VerifySignature = FALSE` | `UnsignedNeverQueued` | A request with a bad signature enters the signal queue. |
| `CheckReplay = FALSE` | `DeliveryRunsOnce` | A signed delivery enters the queue. The runner takes it and finishes. An hour passes. The same delivery enters again and the runner starts a second run. |
| `NotifyFailure = FALSE` | `OneFailureNotice` | A signed delivery enters the queue. The runner takes it and fails. The run projects zero failure notices. |
| `YouTakeOver` without `~taken` | `DeliveryRunsOnce` | The model takes the call, he takes over, the signal goes back, and Give back runs the delivery again. |
| `ChittiRestarts` puts the run's signal back | `DeliveryRunsOnce` | The model takes the call, Chitti restarts and queues the delivery again, and the next run acts on it a second time. |
| `YouApproveSetup` closes the approval without recording the job | `ApprovedSetupIsDurable` | You approve setup and there is no job to resume after a restart. |
| `RetryCreate` runs after one empty list | `StaleListDoesNotRepost` | GitHub creates the hook, the response is lost, and the first stale list causes another create request. |
| `RetryCreate` can add a duplicate | `AtMostOneHook` | GitHub creates the hook, both lists miss it, and the repeat POST creates another. |
| `GitHubReturns422` ends setup in failure | `ExistingHookHasRoutine` | GitHub creates a hook, but the 422 leaves it without a local routine. |
| `SignedDelivery` drops the signal during confirmation | `AcceptedDeliveryIsQueuedOrRun` | A signed delivery is marked seen while Chitti awaits the hook ID, with no signal queued. |

Run the model with the statechart skill. For each broken copy, apply the edit in a scratch directory and check its corresponding invariant.

```sh
~/.agents/skills/statechart/scripts/statechart WebhookRuns.tla \
  --config WebhookRuns.cfg --view webhookView.ts --out /tmp/chitti-webhook-model
```

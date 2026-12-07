# Webhook intake and run outcomes

TLC checked all four rules in `WebhookRuns.cfg` over 180 states. This model starts at signature verification and follows one delivery ID through the shared signal queue. It admits a second copy of the same delivery and a request with a bad signature. The run can finish, fail or stop, a take-over before the model takes the call ends it skipped and puts the signal back, and a restart ends it skipped. `DeliveryRunsOnce` counts runs whose call the model took: a skipped run did nothing. The signal model in `Signals.tla` covers batching, access changes, and retries. HTTP tests cover the signature bytes, the durable delivery record, and what Chitti sends through its push path.

| Broken copy | Rule that fails | Shortest path |
| --- | --- | --- |
| `VerifySignature = FALSE` | `UnsignedNeverQueued` | A request with a bad signature enters the signal queue. |
| `CheckReplay = FALSE` | `DeliveryRunsOnce` | A signed delivery enters the queue. The runner takes it and finishes. An hour passes. The same delivery enters again and the runner starts a second run. |
| `NotifyFailure = FALSE` | `FailureBuzzesOnce` | A signed delivery enters the queue. The runner takes it and fails. The phone gets zero notices. |
| `YouTakeOver` without `~taken` | `DeliveryRunsOnce` | The model takes the call, he takes over, the signal goes back, and Give back runs the delivery again. |
| `ChittiRestarts` puts the run's signal back | `DeliveryRunsOnce` | The model takes the call, Chitti restarts and queues the delivery again, and the next run acts on it a second time. |

Run the model with the statechart skill. For each broken copy, set the named constant to `FALSE` in a copy of the config and leave only its corresponding `INVARIANT`.

```sh
~/.agents/skills/statechart/scripts/statechart WebhookRuns.tla \
  --config WebhookRuns.cfg --view webhookView.ts --out /tmp/chitti-webhook-model
```

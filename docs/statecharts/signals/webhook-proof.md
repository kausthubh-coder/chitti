# Webhook intake and run outcomes

TLC checked all four rules in `WebhookRuns.cfg` over 34 states. This model starts at signature verification and follows one delivery ID through the shared signal queue. It admits a second copy of the same delivery and a request with a bad signature. The run can finish, fail or stop. The signal model in `Signals.tla` covers batching, access changes, and retries. HTTP tests cover the signature bytes, the durable delivery record, and what Chitti sends through its push path.

| Broken copy | Rule that fails | Shortest path |
| --- | --- | --- |
| `VerifySignature = FALSE` | `UnsignedNeverQueued` | A request with a bad signature enters the signal queue. |
| `CheckReplay = FALSE` | `DeliveryRunsOnce` | A signed delivery enters the queue. The runner takes it and finishes. An hour passes. The same delivery enters again and the runner starts a second run. |
| `NotifyFailure = FALSE` | `FailureBuzzesOnce` | A signed delivery enters the queue. The runner takes it and fails. The phone gets zero notices. |

Run the model with the statechart skill. For each broken copy, set the named constant to `FALSE` in a copy of the config and leave only its corresponding `INVARIANT`.

```sh
~/.agents/skills/statechart/scripts/statechart WebhookRuns.tla \
  --config WebhookRuns.cfg --view webhookView.ts --out /tmp/chitti-webhook-model
```

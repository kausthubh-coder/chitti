# Hand the screen back to the right task

Chitti can resume the wrong task. A delayed Give back for one browser takeover answered a later card in a local replay. Give each takeover a permanent ID and check it before releasing the screen.

## Chitti reproduction at `4f821d3`

I ran [decide](../../apps/server/src/commands/commands.logic.ts#L418) through [openEventLog](../../apps/server/src/events/eventLog.ts#L339) with in-memory SQLite and schema-validated commands.

1. Create a bot, post blocked tab card A and take its screen. Hold back a Give back command for A.
2. Close A with a separate `screen.give` with `cancel: true`. Post blocked card B and take the same bot's screen again.
3. Replay the close command with its original command ID. The log emits no events and B stays open.
4. In a fresh run, deliver A's delayed Give back with its own command ID instead. Chitti releases B's lease, marks B answered and queues a continuation with `answerId: "card:B"`.

[Give back](../../packages/core/src/protocol.ts#L1576) identifies the resource. The server looks up whoever holds it now. Both takeovers had epoch 1 because [release removes the lease](../../packages/core/src/state.logic.ts#L424) and [nextEpoch](../../apps/server/src/leases/leases.logic.ts#L17) starts over.

Use the `takeover.started` event sequence as the ID. Capture it when control begins on [web](../../apps/web/src/features/screen/screenStore.ts#L58) and [Android](../../apps/android/src/features/screen/screenStore.ts#L40). Include it on give, cancel and disconnect. Reject a mismatch before emitting events. Test that B stays held and open with no queued answer until B's own Give back arrives.

## Grok Bot desktop 1.13.1

I read the [official Linux x64 package](https://api2.cursor.sh/updates/download/stable/linux-x64/grok-bot-fb0a830618be0c54) from [Grok's download page](https://grok.com/product/download#bot) without installing or running it. Locations below are zero-based character offsets in the decoded JavaScript under `opt/Grok Bot/resources/app.asar/dist/renderer/assets/`.

| Step | Shipped client behavior | File and offset |
| --- | --- | --- |
| Add the default bot | The Add now handler guards against a second click. It calls `ensureDefault`, which asks `box:ensureMainAgent` for the main bot, checks the returned ID and refreshes the pinned bot. | `index.eager-app-0-D5ZWaDgZ.js` 1038745, `index.eager-platform-3-DzsgoRZ-.js` 971193 and 974870, `index.eager-platform-0-ClDaoKD7.js` 761003 |
| Start a task | The single-recipient flow selects an existing agent or creates one with a client nonce. For a new agent it sends the first message and attachments when supplied, or calls `kickstartAwaitingFirstMessage` when it has no initial content. The create handler validates the nonce and returned transcript. | `index-CMUPsz4u.js` 33839, `index.eager-platform-0-ClDaoKD7.js` 759109 |
| Control the computer | The modal prefers the selected monitor's handoff over the base handoff. Either a pending handoff or explicit control enables input. The stage passes that flag to the VNC viewer. Hand back targets the monitor's subagent when it has a handoff. | `chunk-box-desktop-modal-CjgVFstI.js` 28968, 32211, 34233. `chunk-computer-stage-screen-tSPvxVXX.js` 4170. `chunk-box-vnc-B5wMJjQm.js` 10582 |
| Continue | The client shares a pending promise for the same request and trigger. The Temporal path stops if the request ID is absent. Other paths can omit it. The client sends `box:handBackForeverBox` and tracks stale replies separately from failures. | `index.eager-platform-0-ClDaoKD7.js` 333870, 348032, 1005580 |

[Chitti's new bot form](../../apps/web/src/features/bots/NewBotSheet.tsx#L32) creates a bot and opens chat. Let the user include the first task there. Preserve the draft through creation and deduplicate the first send if the receipt gets lost.

## Tool choice and recovery

- OpenClaw 2026.12.15 [filters the tool list at each policy step](https://github.com/openclaw/openclaw/blob/f8b01d23ee1bea45eac905001fd11bdafe5aad3d/src/agents/tool-policy-pipeline.ts#L117) and [checks sandbox and node policy before routing](https://github.com/openclaw/openclaw/blob/f8b01d23ee1bea45eac905001fd11bdafe5aad3d/extensions/browser/src/browser-tool.routing.ts#L46). After a Chrome tab disappears, it [refreshes tabs](https://github.com/openclaw/openclaw/blob/f8b01d23ee1bea45eac905001fd11bdafe5aad3d/extensions/browser/src/browser-tool-dispatch.ts#L427). Only a [plain timed wait](https://github.com/openclaw/openclaw/blob/f8b01d23ee1bea45eac905001fd11bdafe5aad3d/extensions/browser/src/browser-tool-dispatch.ts#L133) with an original target and one replacement can retry automatically.
- Hermes Agent 1.0.6 [omits browser_exec when terminal is unavailable](https://github.com/NousResearch/hermes-agent/blob/6030806d3896835294d4af8f54e28b274cc29bf6/tools/schemas.py#L209) because it can run Python. [Dispatch](https://github.com/NousResearch/hermes-agent/blob/6030806d3896835294d4af8f54e28b274cc29bf6/tools/browser_use_cli.py#L1086) distinguishes a busy gate where nothing ran from a timeout where work may continue. On a shared local desktop, [run_fenced](https://github.com/NousResearch/hermes-agent/blob/6030806d3896835294d4af8f54e28b274cc29bf6/browser/session.py#L107) refuses calls during takeover and discards results if ownership changed mid-call.

Chitti already [rechecks browser access after calls](../../apps/server/src/harness/screenMcp.ts#L103) and [blocks unsafe reloads](../../apps/server/src/screen/browserRecovery.ts#L320). Preserve those checks. Return distinct outcomes for a refused call and an interrupted action that may have run. After hand-back, inspect the current page before repeating any action. Keep payment and submission approvals separate.

## Evidence and limits

The ASAR SHA-256 is `8beb5c177756d276b5a0e17867ab663a1244e7ceb58dffbced6ec8777cbdc35d`. REA retained the selected renderer analysis as `ev_b68bb66168de42ea0922212da2c7a68914fbf3eaf93344937166106317eefe4f` and the viewer analysis as `ev_49f16f48692269ca714db4e75030d149376122bd0adaa047367f710028e8818a`. The partial graph missed the hand-back literal in trace `ev_558f2aaedd47909cdbd45ac18051cab389c2cfc3bae48afc3d779b8a022143ae`. I read the branches directly in the packaged files, including the default bot handlers outside the selected REA files. The client cannot establish cloud browser tool choice, same-tab recovery or successful server resumption. The Chitti replay exercised command ordering without a live device.

# Keeping a Codex handoff on the same thread

Chitti can lose Chrome for the rest of a worker's session if the first turn starts without it. I reproduced this through `CodexHarness.run`. Refresh the tool registration on the idle thread before sending the next assignment. Keep its ID and history.

## Evidence ledger, 2026-12-19

The baseline is Chitti `4f821d31b9616c0a5728c8b8a0cd157b65423cc3`. Chitti line references below use that revision. REA IDs identify observations in the analysis session. The replay recipe below works without the session.

| Key | What I inspected | Identity and scope |
| --- | --- | --- |
| C | Installed Homebrew CLI, Darwin arm64, `/opt/homebrew/Caskroom/codex/0.178.0/bin/codex` | SHA-256 `0c74a23811249746933bfb63fa345d14486cd88f199701b600ea503466e27532`. REA 6.5.0 process captures for `--version` and `app-server generate-ts --experimental --out bindings` are `ev_b41f74388fcf4b330f2a9963eb4d8b1dfa252b9d4c031819326c99a2e1a2ff38` and `ev_095a18fd07961e3172e333161564ed784794159adf4827e3b3302bc939bd4641`. |
| H | Unmodified Chitti harness with C, Bun and local fixtures | REA `capture_process_scenario` capture `ev_858dd2efc7843b628cece158b36071d1815dc5ee05a2b3752b85d9846974edd6`, frames 0–5. The driver recorded marker presence in outbound Responses requests and the returned thread IDs. |
| R | Direct stdio RPC to C, using a Python driver and local fixtures | REA `ev_9a24233ba74f8f4a543960ea1f8d22ed1d7752fb17b924515677e28b19a04c69`, frames 0–35. Also repeated with Chrome initially absent outside REA. |
| I | Installed `/Applications/ChatGPT.app`, bundle `com.openai.codex`, 26.1029.61003 build 24614 | `Contents/Resources/app.asar` SHA-256 `0c951258b7ab381ec601045ffb02159e53f424548dda18e6a4dcfd126557383b`. Packaged CLI manifest says 0.166.0-alpha.6. REA selected JavaScript in `cua_node/lib/node_modules/@oai/cua-repl` 0.1.3, `ev_08de6d3f0674d5b35d8a7bb164c6556217de45663bca48efe5ba2863a10e403a`. |
| D | [Official Mac image](https://persistent.oaistatic.com/codex-app-prod/Codex.dmg) linked by [OpenAI](https://developers.openai.com/codex/app/). Read-only mount, same bundle ID, 26.1215.41732 build 45005 | DMG SHA-256 `ca72abd32efe22287bea5af8aa158bbcf00a78e4810527efc2b948f63ffcd7eb`. Packaged CLI manifest says 0.179.0-alpha.5.1. REA selected JavaScript in the same package, version 0.1.9, `ev_33f6565cdfab3c474d49de722f551e8b1b1f6662fdf3a66a460f23f2e5e5fd14`. |
| S | [OpenAI source at rust-v0.178.0](https://github.com/openai/codex/tree/1009efd55b938f3e7c7e04d2ca19e4e54b2d389d/codex-rs) | Tag peeled to `1009efd55b938f3e7c7e04d2ca19e4e54b2d389d`. Source explains the observations. I did not establish build equivalence or run a native child agent. |

I first checked for `Codex.app` and fetched D before identifying I under its ChatGPT name. I inspected both desktop builds statically and did not launch either one. Only C supplied runtime behavior. The CLI exceeded the REA Rust reader's file size limit. The objdump header operation recorded its digest but exited with an unsupported format error. No native decompilation claims follow.

D's `app.asar` SHA-256 is `4bf37fe5e77b7f148b5a85407899218d0243aa1be5eee77275bd40dce2df836f`. Its `webview.asar` is `2fefa0ac4849400844ca40d6101762c67dbaa0363fb48bad106526fbeb663306`. REA flagged a hash mismatch in an unrelated unpacked `permissions.node`. A narrower analysis of extracted bundles timed out. I read the packed JavaScript directly and checked the host and bootstrap members against their ASAR header hashes. The mismatch remains unexplained. Offsets below are decimal byte positions within each uncompressed member. Use `shasum -a 256` on the artifacts and check `Contents/Info.plist` plus `Contents/Resources/codex-cli/codex-package.json` before comparing builds.

## What happened on the wire

H used the real [harness](../../apps/server/src/harness/codex/codexHarness.ts), its RPC client and `screenMcp.ts`. A local MCP fixture named its single tool after the requested surface. All three turns completed on the same ID.

| Turn | Browser requested | Markers in the outbound model request |
| --- | --- | --- |
| ALPHA, new harness | No | ALPHA, cua_repl, js_computer |
| BETA, same harness | Yes | ALPHA, BETA, cua_repl, js_computer |
| GAMMA, new harness resuming the ID | Yes | ALPHA, BETA, GAMMA, cua_repl, js_computer, chitti_chrome, js_browser |

[Runner](../../apps/server/src/bots/runner.ts) lines 1487–1504 can turn browser startup failure into `null`. A subsequent worker turn can obtain a socket. In `openThread` lines 124–175, Chitti builds new MCP settings each time but skips both open calls for a known ID. Lines 199–207 send input and selected turn overrides with no new MCP settings. This explains BETA. The Codex manager normally gets no pinned Chrome by design at runner lines 907–908 and 982–986. Require only the tools for that role and task.

R separated subscription state from the local cache. Both MCP registrations initially offered `js_one`. Each resume requested the same thread ID with `excludeTurns:true`.

| Operation | Observation |
| --- | --- |
| Resume while still subscribed, config offers `js_two` | Both named queries still reported `js_one` (frames 13–18). Removing Chitti's cache alone would leave this problem. |
| Restart app-server in the same disposable home and resume | Both reported `js_two`. The reply had zero turns. The next provider request included ALPHA, the accepted BETA steer and GAMMA (19–26). |
| Unsubscribe when idle, then resume with `js_three` | Both reported `js_three` on the original ID (27–34). In the separate missing-Chrome replay, an immediate resume after unsubscribe added Chrome without a restart. |
| Ask for an absent server and a server with a nonexistent executable | Absent returned an empty result. Broken sent `mcpServer/startupStatus/updated` with `failed`, then returned `runtimeStatus:failed`, empty tools and a populated `toolsError`. The model turn still completed. |
| Resume an unknown ID | RPC error `-32600`, message beginning `no rollout found for thread id` (35). The same code also covered unrelated steer failures. |

[S, thread processor](https://github.com/openai/codex/blob/1009efd55b938f3e7c7e04d2ca19e4e54b2d389d/codex-rs/app-server/src/request_processors/thread_processor.rs#L4941-L5095) explains the difference. `thread_resume_inner` probes `resume_running_thread`. Config and developer overrides count as mismatches. A direct-input thread with no subscribers, idle status and no running agent or active turn can shut down and reload from storage. A still-observed thread can rejoin with overrides ignored. `thread_unsubscribe_response_inner` at 1301 removes a subscription. It does not promise immediate teardown. A separate probe waiting for `thread/closed` after unsubscribe timed out. Do not make that notification a prerequisite.

## How the desktop handles missing tools

D, `webview.asar/webview/assets/async/23495.6136af1dba.js` at 62887 calls `checkMcpToolForHandoff` for `js` during a local document connection. In D, `app.asar/.vite/build/app-server-host.js` at 818644, the method checks host and protocol support, then asks for one server on one thread. It checks tool names, treats startup as unknown and distinguishes an unavailable server from a missing or disabled registration. Eligible local conversations remember `missingMcpServer` and return `retryNextTurn`.

At 819550, `needsMcpRegistrationResume` excludes active threads, in-progress turns and unresolved submissions. At 750054 the flag prevents an early return. Around 763510 the host checks the saved thread, direct input and enabled command, then unsubscribes before resuming. At 763962 it retries closing-thread and selected timeout errors within bounds. At 771039 it clears the matching flag. This is a pattern Chitti can reuse. The observed caller was a document editor. I found no evidence here that all Chrome handoffs use it.

I and D ship `plugins/openai-bundled/plugins/unified-computer-use/.mcp.json` with `cua_repl` disabled by default. I's `.vite/build/early-bootstrap-45-628adb74a9c47df1.js` near 76828 and D's `.vite/build/early-bootstrap-134-ff7c3f7718821ee0.js` near 366228 construct surface-specific settings. D merges the result into the plugin entry. Both packaged launchers call `launch` from `bin/cua-repl.mjs`. Under `dist/lib/js/oai_js_cua_repl/src`, `launch.js` uses `create_launch_environment` from `environment.js` before spawning the Node REPL. The latter validates the surface list, selects browser or Sky services and builds the JS tool description. A supplied `NODE_REPL_TRUSTED_SERVICES` takes precedence over its computed default.

[Chitti's plugin reader](../../apps/server/src/harness/codex/codexHome.ts) reads the cached plugin and hooks. [Its wrappers](../../apps/server/src/harness/browserUse.logic.ts) copy the environment, select `computer` or `browser`, pin Chrome and route calls through the lease guard. Test a precomputed environment as well as a minimal one. A surface label alone cannot establish which services and descriptions survived. I did not inspect the personal cache, connect to a browser or exercise native permissions.

## Steering, worker continuation and context

- **Steering, R frames 5–12.** With ALPHA in progress, a stale `expectedTurnId` failed with `-32600` and the actual ID. The matching steer returned that ID. BETA appeared in a later request within the same turn. After completion the same ID yielded `no active turn to steer`. [S, turn processor](https://github.com/openai/codex/blob/1009efd55b938f3e7c7e04d2ca19e4e54b2d389d/codex-rs/app-server/src/request_processors/turn_processor.rs#L1303-L1418) also distinguishes non-steerable compact and review turns. I's `webview/assets/async/24191.589dcc9878.js` at 781042 and D's host at 787326 retry a recognized ID mismatch once and track uncertain delivery separately. C exposes `clientUserMessageId` on start and steer and `userMessage.clientId` on items. These allow correlation. Deduplication is unproven.
- **Native workers, S only.** [Message dispatch](https://github.com/openai/codex/blob/1009efd55b938f3e7c7e04d2ca19e4e54b2d389d/codex-rs/core/src/tools/handlers/multi_agents_v2/message_tool.rs#L38-L103) resolves a target and passes its ID, resume config and parent/root turn information to agent control. `followup_task.rs` requests `TriggerTurn`. `send_message.rs` uses `QueueOnly` for V2 and `WakeWorker` for V3. [Control](https://github.com/openai/codex/blob/1009efd55b938f3e7c7e04d2ca19e4e54b2d389d/codex-rs/core/src/agent/control/api.rs#L145-L207) rejects follow-ups to root, loads the child when needed and returns a delivery receipt. In `core/src/agent/control.rs` at 189 and 285, triggering work checks capacity. Delivery selects a loaded queue or, for eligible non-triggering mail, a mailbox. `control/completion.rs` at 29–142 reports terminal activity separately. V3 workers report success themselves. The selected native version for a live account remains unknown.
- **Chitti workers.** These are independent harness threads. Runner lines 1259–1350 steer a running name, reject overlapping assignments and reuse the name's session for a later task. Lines 1467–1504 persist primary Sol via `session.started`. Side names use `sideThreads` and Astra managers use `astraSessions`, both process-local. A server restart can leave a named follow-up without its prior thread. A worker update rejected during completion asks the manager to send it again. Manager input already has a queue fallback at 366–386.
- **Context, R frames 21–26.** With `OLDINST` on start and `NEWINST` on cold resume, the next request contained OLDINST and lacked NEWINST. It contained a fresh `additionalContext.job` value of kind `application`. A later replacement in the missing-Chrome replay left both values in history. Treat this as an observed request shape for C. `excludeTurns` reduces the reply. It does not erase model context. Keep stable rules at start and send current assignments and changes explicitly, as Chitti already does with `workContext` and `catchUp`. C supports `untrusted` context for external observations. Replacing that map cannot retract old disclosures.

## Changes to make, in order

1. In `openThread`, track the effective registration per thread, including the bot's socket, enabled surfaces, plugin generation and gateway generation. Keep secrets out of this record. On change or a missing required tool, serialize recovery with turn admission. Check the thread is idle with no uncertain submission. Unsubscribe, resume the same ID with current config, verify the returned ID and recheck required tools. Never restart a shared server to repair one worker. Test the H sequence with Chrome present on BETA, socket replacement, removals and an unaffected concurrent worker.
2. Use `mcpServerStatus/list` with `{threadId, serverName, detail:"toolsAndAuthOnly"}`. [S, named lookup](https://github.com/openai/codex/blob/1009efd55b938f3e7c7e04d2ca19e4e54b2d389d/codex-rs/app-server/src/request_processors/mcp_processor.rs#L440-L478) reads that thread's snapshot. Check the required tool name, runtime status and discovery errors. Bound startup waits. A connected `js` still needs the correct socket and lease. Report a specific failure if recovery fails. Preserve MCP item failure status in [step mapping](../../apps/server/src/harness/steps.logic.ts#L69). Do not expose raw arguments, URLs, server errors or output.
3. Replace the catch-all fresh start at harness lines 147–162. Keep the original ID through transient errors. Pass confirmed missing history to the runner's existing lost-session handling. Retain safe structured error categories in [CodexRpc](../../apps/server/src/harness/codex/codexRpc.ts) and `onNotification`. C exposes `willRetry`, `turnId` and `codexErrorInfo` for context exhaustion, limits, auth and stream failures. Invalidate closed IDs even without an active turn. Match terminal events to the active turn ID so a late completion cannot finish its successor. Test duplicate terminal events and an exit after submission.
4. Give each follow-up a durable ID and store its bot, worker, session, assignment and delivery state. Distinguish an update from a task that should wake an idle worker. On definite completion races, enqueue the latter once for that same worker. On unknown delivery, reconcile the client ID against recent items before retrying. Retry a stale target only after verifying the assignment still owns it. Test a restart, an acknowledged steer with a lost reply and a late report after a name is reused.

## Repeating the probes

Use a fresh temporary working directory and empty HOME and CODEX_HOME. Run only the installed C with an otherwise empty environment and a system PATH. Use a loopback Responses fixture with no account, keys or external model. Pass these process arguments, substituting its port.

```sh
codex app-server -c 'model_provider="fixture"' \
  -c 'model_providers.fixture={name="fixture",base_url="http://127.0.0.1:PORT/v1",wire_api="responses",request_max_retries=0,stream_max_retries=0}' \
  -c 'features.apps=false'
```

Return SSE events `response.created`, `response.output_item.done` with an assistant message containing OK and `response.completed`. Hold the first response until steering. Inspect only synthetic markers in the request bodies. For each stdio MCP fixture echo the negotiated protocol version on initialize, declare tools, return one named tool with an object input schema and empty resource lists. No actions run.

For R, use newline JSON RPC with numeric IDs, `initialize` with `experimentalApi:true`, then `initialized`. Start a persistent read-only thread with model `gpt-5`, developer marker OLDINST and dotted `mcp_servers.chitti_chrome` and `mcp_servers.cua_repl` config entries pointing at the fixtures. Include a broken command as a control. Start ALPHA, steer as above and wait for completion. Follow the R table, changing the fixture tool name via its command arguments. Repeat without the initial Chrome entry. Query each server by name after every transition.

For H, pass the same local provider arguments to the harness constructor with a disposable home and a synthetic `cuaRepl` command. Have that command advertise `js_` plus `CUA_REPL_ENABLED_SURFACES`. Point the Chitti endpoint at an inert loopback route. Run the H rows in order, carrying `result.session` forward, closing the first harness before GAMMA. These probes exercise registration and request construction. They do not establish model choice, successful tool execution or production behavior.

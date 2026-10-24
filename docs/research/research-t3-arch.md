# T3 Code architecture for Chitti

T3 already supplies most of the coding-agent execution and remote-browser layer Chitti needs. Use it as a sidecar first if that boundary fits; for a Chitti-owned server, copy its provider/session/event patterns and reuse the small Codex protocol package. The complete Codex and Claude drivers are still coupled to the T3 server.

This is a static, read-only study of `C:\Users\kaust\OneDrive\Documents\dev\sandbox\t3code-audit\src`, commit `f87dd14dafdeecd962f7da24da79324842983e00`, dated 2026-10-14 22:26:02 UTC. Paths below are relative to that root; `:N` identifies the starting source line. I read the architecture, provider, remote, authentication, outside-agent, orchestration, device, and mobile-notification docs before tracing their implementations. No builds, installs, provider launches, or runtime tests were performed. The pre-existing untracked `audit/` directory was left alone. Vendored `.repos/` implementations were not used as evidence.

## 1. Provider abstraction

### Driver, instance, adapter, runtime

There are four distinct boundaries. Calling all four a "driver" hides useful lifecycle rules.

| Type | Role | Source |
| --- | --- | --- |
| `ProviderDriver<Config, R, UsageR>` | Static integration factory and config decoder. Creates independently scoped account/configuration instances. | `packages/provider-core/src/server/driver.ts:176` |
| `ProviderInstance` | One configured integration, with its own snapshot, execution adapter, text-generation helper, optional authentication and usage-reset controller. | `packages/provider-core/src/server/driver.ts:82` |
| `ProviderAdapterV2` | Execution factory exposing capability discovery, selection-transition planning, and scoped session creation. | `packages/provider-core/src/server/ProviderAdapter.ts:663` |
| `ProviderAdapterV2SessionRuntime` | Live execution handle, normalized event stream, and conversation/turn operations. | `packages/provider-core/src/server/ProviderAdapter.ts:541` |

Short source excerpts, with unrelated members omitted:

```ts
export interface ProviderDriver<Config, R = never, UsageR = never> {
  readonly driverKind: ProviderDriverKind;
  readonly metadata: ProviderDriverMetadata;
  readonly configSchema: Schema.Codec<Config, unknown>;
  readonly defaultConfig: () => Config;
  readonly create: (input: ProviderDriverCreateInput<Config>) =>
    Effect.Effect<ProviderInstance, ProviderDriverError, R | Scope.Scope>;
}
```

```ts
// ProviderAdapterV2 service members
readonly getCapabilities: () => Effect.Effect<
  OrchestrationV2ProviderCapabilities, ProviderAdapterV2Error>;
readonly planSelectionTransition: (input: ProviderSelectionTransitionInput) =>
  Effect.Effect<ProviderSelectionTransitionPlan, ProviderAdapterV2Error>;
readonly openSession: (input: ProviderAdapterV2OpenSessionInput) =>
  Effect.Effect<ProviderAdapterV2SessionRuntime, ProviderAdapterV2Error, Scope.Scope>;
```

The runtime's required operations are `ensureThread`, `resumeThread`, `startTurn`, `steerTurn`, `interruptTurn`, `respondToRuntimeRequest`, `readThreadSnapshot`, `rollbackThread`, and `forkThread`. An unsupported operation can fail with a typed error; clients must check capabilities before offering it. Optional members include `subscribeEvents`, `injectHistory`, `compactThread`, `stopTask`, `stopSubagent`, `unloadThread`, `uploadFeedback`, `mcpApps`, context-capacity probes, and background-work probes. Resource teardown follows the `openSession` scope rather than a required public `closeSession()` method.

`ProviderAdapterV2EventSubscription` pairs an event stream with a `close` effect. A manager-owned runtime can publish independent copies to several attached provider threads. `ProviderSessionManagerV2` owns session scopes, event fan-out, attach/detach, idle release, and instance shutdown. Native background work can defer idle release. See `apps/server/src/orchestration-v2/ProviderSessionManager.ts` and `packages/provider-core/src/server/ProviderAdapter.ts:506`.

`ProviderHost` is the extraction seam for newer provider packages. It supplies paths, settings snapshots/change subscriptions, background-work policy, attachment resolution, and opaque credential storage. It lets a provider depend on provider-core/contracts/shared instead of importing the server. Codex and Claude have not completed this extraction. See `packages/provider-core/src/server/ProviderHost.ts:1`, `apps/server/src/provider/Drivers/CodexDriver.ts`, `apps/server/src/provider/Drivers/ClaudeDriver.ts`, and `docs/internals/adding-a-provider.md`.

`ProviderAdapterDriver<Config, R>` is the parallel adapter factory contract in `packages/provider-core/src/server/adapterDriver.ts:41`. Built-ins register through `apps/server/src/provider/builtInDrivers.ts` and `apps/server/src/orchestration-v2/builtInProviderAdapterDrivers.ts`. In production, `ProviderAdapterRegistryV2` is a facade over `ProviderInstanceRegistry`, so hot reload/removal is visible without a separate mutable instance registry. Source: `apps/server/src/orchestration-v2/ProviderAdapterRegistry.ts:73`.

### Normalized events and timeline items

`ProviderAdapterV2Event` is an Effect Schema union, not a raw provider frame. Its discriminants are:

```ts
// Discriminants of ProviderAdapterV2Event, abridged from its union
"app_thread.created" | "provider_session.updated" | "provider_thread.updated"
| "provider_turn.updated" | "node.updated" | "subagent.updated"
| "message.updated" | "turn_item.updated" | "runtime_request.updated"
| "plan.updated" | "turn.terminal"
```

The terminal event carries provider thread/turn IDs, run ordinal, completion status, and whether the native thread remains reusable. Failed terminals carry `OrchestrationV2ProviderFailure` and optional retry information. Source: `packages/provider-core/src/server/ProviderAdapter.ts:78`.

The payload types are named `OrchestrationV2ProviderSession`, `OrchestrationV2ProviderThread`, `OrchestrationV2ProviderTurn`, `OrchestrationV2ExecutionNode`, `OrchestrationV2Subagent`, `OrchestrationV2ConversationMessage`, `OrchestrationV2TurnItem`, `OrchestrationV2RuntimeRequest`, and `OrchestrationV2PlanArtifact`. Their native references retain provider identities separately from T3 IDs.

`OrchestrationV2TurnItem` is the rendered work log. Its variants include `user_message`, `assistant_message`, `reasoning`, `proposed_plan`, `todo_list`, `user_input_request`, `file_change`, `command_execution`, `file_search`, `web_search`, `approval_request`, `checkpoint`, interrupt request/result, `system_notice`, `error`, `compaction`, `handoff`, `fork`, `thread_created`, `secret_request`, `subagent`, `dynamic_tool`, and `notification`. This is wider than the provider event union because orchestration also creates timeline items. Source: `packages/contracts/src/orchestrationV2.ts:1463`.

### Approvals and questions

The adapter emits a request node, a visible timeline item, and an `OrchestrationV2RuntimeRequest`. The provider's callback waits on an adapter-local `Deferred`. Orchestration persists the request, streams it to clients, and accepts `runtime-request.respond`. It records resolution and queues a response effect. `RuntimeRequestServiceV2` checks the resolved request and live owning session before calling the runtime's `respondToRuntimeRequest`, which completes the deferred native callback.

```ts
// packages/contracts/src/orchestrationV2.ts:1124
responseCapability: Schema.Union([
  Schema.Struct({ type: Schema.Literal("live"), providerSessionId: ProviderSessionId }),
  Schema.Struct({ type: Schema.Literal("message") }),
  Schema.Struct({ type: Schema.Literal("not_resumable"), reason: Schema.String }),
])
```

`ProviderRequestKind` distinguishes command, file read/change, MCP elicitation, and permission requests. `ProviderApprovalDecision` is `accept | acceptForSession | acceptAlways | decline | cancel`; `ProviderUserInputAnswers` is a question-keyed record. Provider-advertised approval choices accompany the visible item. Sources: `packages/contracts/src/providerPolicy.ts:38`, `apps/server/src/orchestration-v2/RuntimeRequestService.ts:59`, and `apps/server/src/orchestration-v2/Orchestrator.ts:7352`.

Durability of the request does not resurrect a dead native callback. Live-only requests require their original session. Codex asynchronous questions are the useful exception: their capability is `message`, so the answer becomes a durable new user message. Resolution and message creation commit together; replaying the same command receipt cannot post the answer twice. These questions can survive the original turn, process, and server. Sources: `apps/server/src/orchestration-v2/Orchestrator.ts:7483`, `apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts:4981`, and `docs/internals/providers.md`.

### Models, options, and instance configuration

```ts
// packages/contracts/src/modelSelection.ts:16
const ModelSelectionWire = Schema.Struct({
  instanceId: ProviderInstanceId,
  model: TrimmedNonEmptyString,
  options: Schema.optionalKey(ProviderOptionSelections),
});
```

The canonical option representation is `Array<{ id: string; value: string | boolean }>`. `ProviderOptionDescriptor` describes available controls; each advertised model can supply `ModelCapabilities.optionDescriptors`. Old option objects remain readable and normalize to arrays. Model selection is stored on the app thread and carried into run/provider operations, so historical work retains its execution selection while the thread changes defaults. Sources: `packages/contracts/src/model.ts:45`, `packages/contracts/src/orchestrationV2.ts:370`, and `packages/provider-core/src/server/ProviderAdapter.ts:391`.

The adapter classifies a complete selection change as `apply_on_next_turn`, `restart_session`, `create_with_handoff`, or `reject`. Orchestration controls the resulting lifecycle. A provider switch can use portable context instead of pretending native conversation state transfers. Source: `packages/provider-core/src/server/selectionTransition.ts:14`.

`ServerSettings.providerInstances` is a map keyed by `ProviderInstanceId`. `ProviderInstanceConfig` contains `driver`, optional display name/color, enabled state, environment assignments with sensitive flags, and an opaque `config`. `ProviderDriverKind` and `ProviderInstanceId` are separate open branded slugs. Unknown drivers remain decodable and become unavailable rather than breaking replay. `ProviderInstanceRegistry` decodes each config, creates scoped instances, and rebuilds them when settings change. Sources: `packages/contracts/src/providerInstance.ts:139` and `apps/server/src/provider/ProviderInstanceRegistry.ts` plus its Hydration/Mutator modules.

For Codex, `CodexSettings` includes binary, launch arguments, shared `CODEX_HOME`, and optional shadow home. Shared sessions/config and account-specific shadow credentials are deliberately separate. Claude's `ClaudeSettings.homePath` sets `CLAUDE_CONFIG_DIR`, preserving `HOME`; separate directories isolate accounts and native histories. `ProviderContinuationIdentity` governs which instances can continue an existing native conversation. Sources: `packages/contracts/src/settings.ts:612`, `apps/server/src/provider/Drivers/CodexHomeLayout.ts`, `apps/server/src/provider/Drivers/ClaudeHome.ts`, and `docs/user/providers-codex.md` / `providers-claude.md`.

## 2. Codex driver

### Protocol package versus full driver

`packages/effect-codex-app-server` is an Effect-typed transport/schema library. Its runtime dependency is `effect`; it does not itself own T3 sessions or spawn a configured Codex installation. Its generated request/response/notification maps live in `src/_generated/meta.gen.ts` and `schema.gen.ts`, re-exported through `rpc.ts` and `schema.ts`. `protocol.ts` handles line-framed stdio JSON RPC messages, pending requests, incoming notifications, and replies. `_internal/stdio.ts` connects child stdout/stdin to that transport.

```ts
// packages/effect-codex-app-server/src/client.ts:43
readonly request: <M extends CodexRpc.ClientRequestMethod>(
  method: M,
  payload: CodexRpc.ClientRequestParamsByMethod[M],
) => Effect.Effect<CodexRpc.ClientRequestResponsesByMethod[M],
  CodexError.CodexAppServerError>;
```

The client also exposes `notify`, `handleServerRequest`, `handleServerNotification`, unknown-message handlers, and a raw protocol escape hatch. The latter matters because some supported Codex fields/methods are ahead of generated schemas.

The configured driver is `apps/server/src/provider/Drivers/CodexDriver.ts`; normalization happens in `apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts`. `layerAppServerClientFactory` resolves the configured executable and launch args, prepares account environment/`CODEX_HOME`, wraps the process with `AgentScope`, spawns it through Effect's `ChildProcessSpawner`, and attaches `CodexClient.layerChildProcess`. The command is `codex app-server` plus configured arguments. The CLI-managed path and T3-managed ChatGPT path have separate setup/authentication support. Sources: `apps/server/src/provider/codexLaunchArgs.ts:12`, `CodexAdapterV2.ts:1380`, `CodexAdapterV2.ts:1525`, and `apps/server/src/provider/Drivers/CodexManagedProvider.ts`.

The handshake serializes `initialize` followed by `initialized`, once per shared app-server process. Concurrent threads cannot send duplicate handshakes. One native process can serve multiple T3 conversations; adapter context maps correlate events to the correct native thread/turn. Source: `CodexAdapterV2.ts:1791`.

### Requests used by the execution path

| Purpose | App-server methods |
| --- | --- |
| Conversation lifecycle | `thread/start`, `thread/resume`, `thread/read`, `thread/fork`, `thread/unarchive`, `thread/unsubscribe` |
| Turns | `turn/start`, `turn/steer`, `turn/interrupt` |
| Context/history | `thread/inject_items`, `thread/compact/start`; paginated history/revert support through `CodexThreadRevert.ts` |
| Goals | `thread/goal/get`, `thread/goal/set`, `thread/goal/clear` |
| MCP Apps | `mcpServerStatus/list`, `mcpServer/tool/call`, `mcpServer/resource/read` |
| Background work/feedback | `thread/backgroundTerminals/terminate`, `feedback/upload` |
| Account/catalog probes | `account/read`, `account/rateLimits/read`, model discovery in `CodexProvider.ts` |

Evidence: `CodexAdapterV2.ts:6231`, `:6383`, `:6488`, `:6516`, `:6687`, `:7162`, `:7246`, `:7291`; `apps/server/src/provider/CodexProvider.ts:495`; `apps/server/src/provider/CodexThreadRevert.ts`. This table describes calls found in the driver, not every method in the generated protocol.

Thread start/resume/fork inject the thread-specific T3 MCP endpoint and authorization header through configuration overrides. Turn parameters compile model/options and native approval/sandbox policy. T3 requests structured reasoning and enables Codex's plan checklist support. Source: `CodexAdapterV2.ts:1312` and its `codexThreadRuntimeParams` / turn-parameter helpers.

### Notification normalization

| Native input | T3 output |
| --- | --- |
| `item/agentMessage/delta` | Accumulated assistant message and timeline updates |
| `item/reasoning/summaryTextDelta`, `item/reasoning/textDelta` | Reasoning items |
| `item/plan/delta`, `turn/plan/updated` | Proposed plan / checklist projections |
| `turn/started` | Provider turn and execution-node lifecycle |
| `item/started`, `item/completed` | Typed tool/file/command/search/dynamic-tool items, child activity, requests |
| `thread/settings/updated`, `model/rerouted` | Actual provider selection metadata |
| `thread/tokenUsage/updated` | Usage on the matching provider turn |
| `error`, `turn/completed` | Classified failure, node cleanup, and `turn.terminal` |

Sources: `CodexAdapterV2.ts:4267`, `:4372`, `:4413`, `:4425`, `:4650`, `:4776`, and `:5994`. Stable IDs derive from native references through the ID allocator. Text deltas are coalesced before event emission. Native subagent work is routed using child identities even when it arrives after the original parent turn.

Approval callbacks include `item/commandExecution/requestApproval`, `item/fileChange/requestApproval`, `item/permissions/requestApproval`, `mcpServer/elicitation/request`, legacy `execCommandApproval` / `applyPatchApproval`, and `item/tool/requestUserInput`. They emit normalized requests and await deferred answers. For command approval, T3 maps `acceptAlways` to the native `acceptForSession`; it does not invent permanent native authority. Asynchronous question items follow the separate durable-message path described above. Sources: `CodexAdapterV2.ts:5070`, `:5193`, `:5255`, `:5458`, and `:7109`.

### Usage, resume, and fork

`account/rateLimits/updated` updates an instance-owned snapshot and fills reset information on an already-limited turn when it arrives late. `thread/tokenUsage/updated` feeds `CodexTurnTokenUsage.ts` and the turn's normalized usage. Error codes such as `usageLimitExceeded` and `rateLimitExceeded` become `usage_limit`, with reset/recovery information where available. Account limit windows and per-turn token/context usage are distinct. Sources: `CodexAdapterV2.ts:4341`, `:4372`, `:4529`, `apps/server/src/provider/CodexTurnTokenUsage.ts`, and `apps/server/src/provider/ProviderUsageLimitsIngestion.ts`.

Resume uses the stored native thread ID with `thread/resume`, reapplies T3 MCP/runtime configuration, and requests `excludeTurns: true` through the raw API. T3 already owns the visible history. An archived-session error triggers `thread/unarchive` and a retry. Source: `CodexAdapterV2.ts:6516`.

Fork prefers native `thread/fork` with the inclusive `lastTurnId` boundary. When the selected T3 source point lacks a native turn reference, it can fork at head and trim via history/revert support. It rejects incompatible legacy history instead of silently forking the wrong point. Filesystem checkpoint/fork preparation belongs to orchestration, not the protocol package. Source: `CodexAdapterV2.ts:1004` and `:7291`.

## 3. Claude driver

Claude uses `@anthropic-ai/claude-agent-sdk`, not ACP, in the built-in `claudeAgent` driver. `apps/server/src/provider/Drivers/ClaudeDriver.ts` constructs the instance; `apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts` contains both the SDK wrapper and normalized adapter. The separate generic ACP package is for ACP-speaking integrations.

```ts
// ClaudeAdapterV2.ts:776
query({
  prompt,
  options: spawnClaudeCodeProcess === undefined
    ? options
    : { ...options, spawnClaudeCodeProcess },
})
```

`ClaudeAgentSdkQueryRunner` wraps SDK creation, session ID allocation, native fork, and lifecycle logging. `ClaudeAgentSdkQuerySession` exposes `messages: Stream<SDKMessage, ...>`, `offer(SDKUserMessage)`, `setModel`, `applyFlagSettings`, `setPermissionMode`, `stopTask`, `interrupt`, and `close`. The prompt is an ongoing input stream, allowing several turns and priority steering through one live SDK query. On supported Unix hosts T3 supplies a process-group spawner for cleanup. Sources: `ClaudeAdapterV2.ts:415`, `:453`, and `:742`.

`makeClaudeQueryOptions` compiles the selected model and effort/settings, sets `includePartialMessages: true`, native `sessionId` or `resume`, cwd/additional attachment directories, executable, per-instance environment, tools, and permission callbacks. It appends T3 runtime/orchestration instructions to the `claude_code` system-prompt preset. The runner registers injected MCP servers with the SDK query. Sources: `ClaudeAdapterV2.ts:1058` and `:789`; model compilation is in `apps/server/src/claudeModelOptions.ts`.

### Permissions and questions

`canUseTool: CanUseTool` delegates to `canUseToolEffect`. That function classifies tools and emits the same node/item/runtime-request types as Codex. `AskUserQuestion` becomes `user_input`; the SDK callback waits for answers and returns an allow result with updated input. Command/file/tool permissions wait for `ProviderApprovalDecision`, then `permissionResultFromDecision` constructs the SDK `PermissionResult`. Abort signals cancel pending callbacks. Sources: `ClaudeAdapterV2.ts:2523`, `:8098`, and `:8327`.

Native runtime modes map to Claude permission modes: supervised to `default`, automatic edits to `acceptEdits`, auto to `auto`, full access to `bypassPermissions`, and plan interaction to `plan`. Explicit sandbox/approval policy further constrains the mapping. T3 supplies `canUseTool` to the query and its policy decides when the callback must ask. Native Claude enforcement remains significant because `acceptEdits` can approve edits before the callback. Sources: `ClaudeAdapterV2.ts:1773`, `:1830`, and `:8565`.

`onUserDialog` handles the SDK's `resume_return` compaction choice through the same question UI; unsupported dialog kinds are cancelled. The runtime's `respondToRuntimeRequest` resolves pending answer/decision deferreds. Those callbacks are live-only. Sources: `ClaudeAdapterV2.ts:8330` and `:9310`.

### Same events, provider-specific semantics

The SDK's assistant content blocks become assistant messages, thinking/reasoning items, and typed tool items. `stream_event` thinking deltas update reasoning; completed assistant block snapshots fill/reconcile content. User `tool_result` messages complete tools. `system` init/compaction/task events update session, compaction, subagent and background-work state. `result` settles the matching turn; notification-origin results are handled separately so a background wake cannot end the wrong prompt. Sources: `ClaudeAdapterV2.ts:6928`, `:7025`, `:7292`, `:7381`, `:7409`, `:7655`, and `:7818`.

Do not assume all streams have Codex's granularity. Claude advertises assistant/reasoning streaming, but `streamsToolOutput: false`; it supplies tool output snapshots. It also advertises no native turn IDs and no native conversation-snapshot read. `readThreadSnapshot` explicitly fails as unsupported. Source: `ClaudeAdapterV2.ts:282` and `:9354`.

`rate_limit_event` updates account limits and records rejected windows/reset times. A rejected window can pause the SDK without ending its turn; warnings or allowed overage do not stop it. Token totals and context measurements are normalized with `ClaudeTurnTokenUsage.ts`. Sources: `ClaudeAdapterV2.ts:6764` and `apps/server/src/provider/ClaudeTurnTokenUsage.ts`.

Resume opens a query with the stored native session ID. Steering offers a user message with `priority: "now"`; the capability explicitly says steering interrupts tools. Fork calls the SDK's `forkSession`, optionally at `upToMessageId`, after closing the relevant live query and rejecting active-turn forks. Sources: `ClaudeAdapterV2.ts:1096`, `:9010`, `:9183`, and `:9437`.

## 4. Orchestration, persistence, replay, and client transport

Yes, orchestration is event sourced. The durable domain log is authoritative; raw provider frames are optional diagnostics. SQL projections are maintained transactionally for reads, rather than replaying the whole log for every client request.

The model separates `AppThread`, `Run`, `RunAttempt`, `ExecutionNode`, `ProviderSession`, `ProviderThread`, `ProviderTurn`, `RuntimeRequest`, `ContextTransfer`, and `ContextHandoff`. A stable app thread can use several provider conversations over its lifetime. One user-visible run can have multiple attempts or several native turns, such as native goal continuation. A subagent's completion cannot complete an unrelated root run. Sources: `docs/orchestration-v2/core-graph-and-data-model.md` and `packages/contracts/src/orchestrationV2.ts`.

The command path is:

```text
client RPC or MCP command
  -> ThreadManagementService / command executor
  -> OrchestratorV2 decision under thread locking
  -> EventSinkV2 transaction
       command receipt + domain events + SQL projections + effect outbox
  -> commit, then publish
  -> EffectWorkerV2 runs provider/filesystem/network work
  -> ProviderEventIngestorV2 normalizes runtime results into durable events
```

`EventSinkV2.commitCommand` reserves a receipt, returns the existing receipt on duplicate command IDs, appends events, applies projections, enqueues effects, and updates the final receipt before publishing. An acknowledgment proves committed intent, not completion of the provider action. See `apps/server/src/orchestration-v2/EventSink.ts:582`, `EffectOutbox.ts`, `EffectWorker.ts`, `ProviderEventIngestor.ts`, and `docs/internals/overview.md`.

```ts
// EventSink.ts:139, abridged signature
readonly commitCommand: (input: {
  readonly commandId: CommandId;
  readonly threadId: ThreadId;
  readonly commandType: string;
  readonly acceptedAt: DateTime.Utc;
  readonly events: ReadonlyArray<OrchestrationV2DomainEvent>;
  readonly effects: ReadonlyArray<PendingOrchestrationEffectV2>;
  // optional effect cancellation omitted
}) => Effect.Effect<{
  readonly receipt: CommandReceiptV2;
  readonly storedEvents: ReadonlyArray<OrchestrationV2StoredEvent>;
  readonly committed: boolean;
  readonly cancelledEffectCount: number;
}, EventSinkV2Error>;
```

`persistence/OrchestrationEventStore.ts` writes `orchestration_events` with one global monotonically increasing sequence across project and agent events. `EventStoreV2` wraps its agent-event operations. `ProjectionStoreV2` maintains current read models; `ProjectionMaintenance` verifies projection metadata and can rebuild projections from stored events. Startup recovery handles lost provider processes and retires effects that cannot safely replay. This does not make external side effects exactly-once; receipt deduplication and durable intent are the guarantees to copy. Sources: `apps/server/src/persistence/OrchestrationEventStore.ts:348`, `apps/server/src/orchestration-v2/EventStore.ts:47`, `ProjectionMaintenance.ts:70`, and `ProviderRuntimeRecoveryService.ts`.

Storage is local SQLite with WAL, via `packages/shared`'s Node SQLite service. Source: `apps/server/src/persistence/Sqlite.ts:15`. A Mac mini host can keep this execution/state layer running without any client attached.

### Subscriptions and multiple clients

The ordinary client protocol is Effect RPC with JSON serialization over authenticated `/ws`. The schema and method group live in `packages/contracts/src/rpc.ts`; it is not an arbitrary REST chat endpoint or a direct provider socket. HTTP handles descriptors, auth exchanges, uploads/assets, bounded snapshots, and media streams. Sources: `apps/server/src/ws.ts:3174`, `:3207`, `:3226`, and `packages/contracts/src/orchestrationV2.ts:3262`.

```ts
// packages/contracts/src/rpc.ts:1725
const WsOrchestrationV2SubscribeThreadRpc = Rpc.make(
  ORCHESTRATION_V2_WS_METHODS.subscribeThread, {
    payload: OrchestrationV2RpcSchemas.subscribeThread.input,
    success: OrchestrationV2RpcSchemas.subscribeThread.output,
    // error and streaming configuration follow
  });
```

Relevant methods include `orchestration.dispatchCommand`, `orchestration.launchThread`, `orchestration.getThreadProjection`, `orchestration.getTurnItem`, `orchestration.subscribeShell`, `orchestration.subscribeArchivedShell`, and `orchestration.subscribeThread`. Shell subscriptions send lightweight navigation state; a detail subscription sends the selected thread's history and updates. Large history is bounded/paginated and large item bodies can be fetched separately.

A snapshot establishes sequence N. A client applies events with sequence greater than N. Reconnection can replay from a retained cursor; excessive or invalid replay gaps fall back to a fresh bounded snapshot. Live buffering closes the gap between reading the snapshot/replay and subscribing. Slow-client queues are bounded. Sources: `apps/server/src/orchestration-v2/ThreadStream.ts:45`, `ShellStream.ts:41`, `LiveStreamBudget.ts`, `WireProjection.ts`, and `EventSink.ts:184`.

`packages/client-runtime` owns one environment connection supervisor/registry, authenticated RPC sessions, projection reducers/caches, and reconnecting subscriptions. Web, Electron's renderer, and React Native share it and supply platform storage/network/lifecycle services. Separate clients receive their own subscriptions to the same server state; no browser tab is the authority. A healthy socket waits for initial server configuration before it is considered ready. Sources: `packages/client-runtime/src/rpc/session.ts:49`, `connection/supervisor.ts`, `state/threads.ts`, `platform/`, and `docs/internals/connection-runtime.md`.

## 5. Browser tabs, streaming, and human take-over

Browser execution belongs to the environment server. `apps/server/src/preview/Manager.ts` manages thread/tab metadata; `ServerBrowser.ts` owns live pages, viewers, and automation; `ServerBrowserPage.ts` implements semantic snapshots/refs, locators, clicks, typing, evaluation, screenshots, and diagnostics. MCP `preview_*` tools reach these through `mcp/PreviewAutomationBroker.ts` and `mcp/toolkits/preview/`.

There are two page hosts:

- A headless server uses pinned Chrome for Testing headless shell, resolved/installed on demand by `PreviewBrowser.ts`, and driven through `playwright-core`/CDP. `ServerBrowserContexts` shares a browser process for isolated contexts; an agent tab without an explicit profile gets throwaway per-tab storage. Named profiles use persistent contexts. Selecting a saved profile is materially different from the default isolated agent tab.
- With Electron attached, a tab can render in the desktop's `<webview>`. The server reaches that page through a per-tab loopback CDP WebSocket bridged over bootstrap file descriptors to `webContents.debugger`. A missing desktop attachment falls back to headless. Desktop is not required for server-hosted remote browser tabs.

Sources: `apps/server/src/preview/ServerBrowserContexts.ts:90`, `:123`, `:166`, `ServerBrowser.ts:716`, `DesktopBrowserChannel.ts:1`, and `apps/desktop/src/preview/DesktopBrowserHost.ts:1`.

### Wire protocol

```ts
// ServerBrowser.ts:2302
session.send("Page.startScreencast", {
  format: "jpeg",
  quality: /* per-viewer setting */,
  maxWidth: /* per-viewer bound */,
  maxHeight: /* per-viewer bound */,
})
```

`Page.screencastFrame` provides base64 JPEG data; T3 converts it to binary frames and sends it through `/api/preview-stream/ws?threadId=...&tabId=...`. JSON text messages carry viewport/control/clipboard/download/file-chooser/popup/pointer/probe state. The viewer sends `ack`; the server then acknowledges the corresponding CDP frame with `Page.screencastFrameAck`. A new viewer gets an initial still if an idle page does not repaint. Slow viewers are dropped under bounded queue/socket/backlog rules. Sources: `apps/server/src/preview/ServerBrowser.ts:2266`, `:2380`, and `ServerBrowserStream.ts:30` / `:135`.

Human input shares that media socket as JSON. `PreviewStreamInput` includes `takeControl`, `releaseControl`, mouse, wheel, key, text, viewport, navigate/history/reload, and dialog responses. The server forwards authorized inputs through CDP `Input.dispatchMouseEvent`, `Input.dispatchKeyEvent`, and `Input.insertText`, plus page operations. Upload/download use authenticated HTTP endpoints alongside the socket. Sources: `packages/client-runtime/src/preview/serverBrowserStream.ts:58`, `apps/server/src/preview/ServerBrowser.ts:2148`, and `ServerBrowserStream.ts:59`.

Web and mobile share `createPreviewStreamClient` / `createPreviewFramePainter` from client-runtime. Mobile embeds the browser viewer document in a WebView and bridges controls to React Native. Sources: `packages/client-runtime/src/preview/serverBrowserStream.ts`, `apps/mobile/src/features/browser/preview-stream.browser.ts:1`, and `BrowserPreviewRouteScreen.tsx` in that directory.

### Who owns control

The server owns the lease in `SessionControl`. It stores the owning agent ID, optional controlling viewer ID, an epoch/generation, and serialized in-flight work. This is not a UI-only "agent paused" flag.

```ts
// apps/server/src/preview/SessionControl.ts:105, abridged body
if (this.owner !== null)
  return Promise.reject(
    new BrowserControlInterrupted("A human controls this tab.", "humanControl"),
  );
```

An agent can mutate its own tab or an unassigned human-created tab, never another agent's tab. During human control it can observe without mutating. `take(viewerId)` reserves ownership immediately, increments the epoch, then drains running work. Queued actions from the old epoch fail before acting. A second viewer cannot steal the lease. Release/disconnect clears ownership and releases stuck input; ownership changes invalidate semantic refs so agents must refresh snapshots. Sources: `SessionControl.ts:71`, `:105`, `:142`, and `ServerBrowser.ts:2438`.

Watching requires orchestration read permission; driving additionally requires preview-operation permission. The stream route authenticates independently. The clients show relative controller states `agent`, `you`, `another-viewer`, or `unclaimed`. Sources: `ServerBrowserStream.ts:76` and `packages/client-runtime/src/preview/serverBrowserStream.ts:17`.

For Chitti, copy this lease/epoch model even if the media codec changes. It applies to browser tabs and could apply to desktop sessions, but this implementation only controls browser pages.

## 6. Remote access, mobile, PWA, pairing, and push

### Routes and authentication

An environment owns execution and durable identity. LAN, Tailscale, SSH, and T3 Connect are routes to that same server. `packages/client-runtime/src/connection/driver.ts` tries saved routes, checks the public environment descriptor before sending credentials, and verifies environment identity. The supervisor can move to a preferred working route without changing the domain model. Sources: `docs/internals/remote.md`, `apps/server/src/environment/ServerEnvironment.ts`, and client-runtime's `connection/` directory.

`packages/tailscale` is an Effect wrapper around the installed Tailscale CLI, not an embedded mesh network or independent agent host. It parses status/MagicDNS addresses, checks SSH preferences, configures HTTPS Serve, and probes reachability.

```ts
// packages/tailscale/src/tailscale.ts:377
const args = ["serve", "--bg", `--https=${servePort}`,
  `http://${localHost}:${input.localPort}`];
```

Environment authentication remains necessary on a tailnet. Pairing delegates scopes and exchanges a one-use/bootstrap credential for a server session. Browser cookies, bearer sessions, and DPoP-bound tokens use the same scoped authorization model. Bearer/DPoP clients obtain short-lived WebSocket tickets so long-lived credentials do not enter socket URLs. Every RPC has its own scope check; socket authentication alone grants no blanket access. Sources: `apps/server/src/auth/http.ts`, `RpcAuthorization.ts`, and `docs/internals/environment-auth.md`.

Hosted web stores its connection catalog locally and connects directly to environments. It is not a server proxy. Hosted pairing URLs keep the secret in the fragment, exchange it with the environment, and strip it from history. Sources: `apps/web/src/hostedPairing.ts`, `apps/mobile/src/features/connection/pairing.ts:34`, and `docs/internals/remote.md`.

T3 Connect adds Clerk identity and a relay broker that authorizes linked environments and provisions managed Cloudflare tunnels. The broker requests an environment-issued bootstrap credential bound to the client's DPoP key; the client exchanges it with the environment. Ordinary app HTTP/WS traffic then goes through the tunnel hostname, not the relay Worker's application proxy. The relay remains a trusted authority for bootstrap mint requests. Sources: `docs/internals/t3-connect.md:1`, `apps/server/src/cloud/CloudLink.ts`, and `infra/relay/src/environments/EnvironmentConnector.ts`.

Direct/Tailscale access can avoid reproducing this hosted infrastructure for a personal Mac mini. T3 Connect-style cloud discovery/push requires separate cloud configuration; the repository's public identifiers do not grant ownership of T3's hosted services.

### Native clients and PWA scope

`apps/mobile` is Expo/React Native for Android and iOS. It imports contracts and client-runtime rather than starting local agents. Its connection, browser, thread, approval, and question screens act on environment state. Relevant paths are `apps/mobile/package.json`, `apps/mobile/src/state/orchestration.ts`, `src/features/connection/`, `src/features/browser/`, and `src/features/threads/`.

Web has installable-app metadata: `apps/web/index.html:12` links `public/manifest.webmanifest`, which specifies `display: "standalone"`, start URL/scope, colors, and icons. I did not find service-worker registration or Web Push subscription code in `apps/web` / `packages/client-runtime`. Treat this as PWA install/display support, not evidence of offline execution or background PWA push. Cached client projections do not run an agent offline.

### Push notifications

Push does not depend on the phone maintaining its environment WebSocket. The host's `apps/server/src/relay/AgentAwarenessRelay.ts` publishes selected agent activity to the relay when enabled. Relay aggregation and delivery live in `infra/relay/src/agentActivity/AgentActivityPublisher.ts`, `FcmClient.ts`, `FcmDeliveryQueueConsumer.ts`, and `ApnsClient.ts` / `ApnsDeliveries.ts`.

Android uses FCM HTTP v1 data messages and the native `apps/mobile/modules/t3-agent-notifications` handler. iOS uses APNs and Live Activity support. Events include completion, failure, approval needed, and input needed; notification taps route to the corresponding environment/thread. Android ongoing cards/Live Updates are separate from ordinary alerts. Sources: `docs/user/mobile-notifications.md`, `docs/operations/android-notifications.md`, and `apps/mobile/src/features/agent-awareness/`.

Direct pairing or Tailscale alone does not enable the hosted push pipeline. A private Android build needs matching Firebase/native configuration and relay credentials; a private hosted system also needs owned authentication/tunnel/database infrastructure. There is a development FCM watcher in `infra/relay/scripts/android-push-watch.ts`, but it is not a durable production replacement for the relay.

## 7. Outside agents, `/mcp`, delegation, and using T3 as Chitti's server

### External client path

`apps/server/src/mcp/McpHttpServer.ts` exposes remote MCP over HTTP at `/mcp`. Outside agents authenticate through the environment's narrow OAuth authorization-code flow in `apps/server/src/auth/McpOAuth.ts`. Public clients use PKCE, approve through pairing/admin authority, and receive either read-only access or a signed runtime-mode ceiling. Their session subject is `mcp-client`, restricted to `/mcp`; it is rejected from ordinary HTTP/WS APIs. A separate normal paired application session is needed for Chitti's rich UI connection. Sources: `docs/user/outside-agents.md`, `docs/internals/environment-auth.md`, and `mcp/McpToolAccess.ts:64`.

Outside clients can inspect projects/providers/models/threads and, within their approved ceiling, launch threads, send messages, interrupt/wait, edit supported metadata and selections, and use scheduled-task tools. They must pass explicit targets where a T3-owned agent could infer its own project/thread. The write checks do not require a nonexistent parent run for an OAuth client. Sources: `apps/server/src/mcp/threadAccess.ts:79`, `:130`, `mcp/toolkits/orchestrator/handlers.ts`, and `mcp/toolkits/thread/handlers.ts`.

MCP tools enter normal orchestration commands rather than calling provider adapters directly. Agent-authored user-role messages retain `createdBy: "agent"` and `creationSource: "mcp"`, preserving provenance.

### `delegate_task` is narrower than "start an agent"

```ts
// packages/contracts/src/orchestratorMcp.ts:109, abridged target shape
OrchestratorMcpTarget = {
  providerInstanceId?: ProviderInstanceId;
  driverKind?: ProviderDriverKind;
  model?: string;
  options?: OrchestratorMcpTargetOptions;
}
```

`orchestrator_capabilities` advertises configured instances, availability, models, option descriptors, and inherited settings. `delegate_task` selects a target, role, async/wait mode, permission modes, retry key, and optional worktree isolation. Model options inherit only for the same instance/model; explicit options are checked against advertised descriptors. Sources: `packages/contracts/src/orchestratorMcp.ts`, `apps/server/src/mcp/OrchestratorMcpService.ts:1899`, and `:1961`.

The call requires a T3 thread credential and an active parent run. `McpToolAccess.actsAsCaller` enforces that before `delegateTask` executes. It records `delegated_task.request`, creates a child thread/run with subagent lineage and app-owned subagent item/node, and records spawn/result context transfers. Completion delivery, `task_status`, and `task_cancel` operate on the durable parent-owned task. `mode: "wait"` timing out leaves the child running. Stable `clientRequestId` supports retry deduplication. Sources: `apps/server/src/mcp/toolkits/orchestrator/handlers.ts:19`, `mcp/McpToolAccess.ts:156`, `mcp/OrchestratorMcpService.ts:1961`, and `docs/orchestration-v2/orchestrator-mcp-server.md`.

An OAuth-only Chitti process cannot call `delegate_task` as if it were a T3 parent agent. It can use `t3_thread_launch` for ordinary work, or launch a T3-owned coordinator that delegates internally. `create_threads` likewise requires a thread caller in this checkout. Some orchestration docs predate the wider outside-client API; the access declarations in code decide what is callable.

`t3_thread_send` supports auto/queue/steer/restart delivery, and ordinary thread launch can select root, existing-worktree, new-worktree, or scratch preparation through its schema. `childThreadId` is backing storage for a task, not a general task-session follow-up API. Sources: `packages/contracts/src/orchestratorMcp.ts`, `apps/server/src/mcp/OrchestratorMcpService.ts`, and the orchestration MCP docs.

Outside MCP can answer pending user-input requests through `t3_pending_request_respond`, but the tool explicitly cannot approve permission requests. Browser/device tools are also thread-scoped rather than a global browser-control API for outside clients. Chitti must use a paired app/RPC connection for human approvals and viewing, or add a controlled facade. Sources: `apps/server/src/mcp/toolkits/thread/tools.ts:169`, `handlers.ts:219`, and `mcp/McpToolAccess.ts:149`.

### Concrete sidecar tradeoffs

| Choice | What Chitti gets | What Chitti must accept/build |
| --- | --- | --- |
| T3 server sidecar, Chitti uses MCP for work | Configured Codex/Claude accounts, start/steer/stop, durable history, provider switches, native resume/fork, schedules, and T3's recovery fixes | Thread/project/workspace-shaped API; outside-client ceiling; no external `delegate_task`; retain T3's server and storage lifecycle |
| Add a normal paired RPC/media client | Live transcript, approval/question panels, shell subscriptions, browser frames and human take-over | Implement Effect RPC schemas or reuse client-runtime; separate app credentials from MCP OAuth; track contract/schema/capability changes |
| Fork T3's server into Chitti | Existing driver, event store, browser, auth, and mobile patterns in one codebase | Carry its Effect runtime, service composition, migrations, large coding-oriented contracts, and upstream integration work |
| Extract just low-level drivers | Chitti owns a smaller execution model and API | Reimplement durable commands, callback routing, recovery, attachment policy, usage mapping, and browser/auth integration |

My recommendation is a sidecar-backed first version behind a Chitti-owned facade. Use explicit ordinary thread launches over MCP; use a separate paired app connection for rich subscriptions/media/approvals. Pin the T3 server and contracts together. Keep Chitti's personal tasks, memory, connector credentials, and purchase authorization in Chitti, so the sidecar can later be replaced. This is an architecture recommendation from static code, not a tested compatibility claim.

## 8. What to copy, reuse, and add

### Patterns to copy into a drivers API

1. Separate driver kind, configured account instance, durable native conversation, live session, and user task/run IDs. Route by instance ID so two accounts never share mutable session state accidentally.
2. Put provider differences behind capabilities and adapters. Preserve native IDs and diagnostic frames, but expose normalized events to clients. Unsupported snapshot/fork/steer behavior must be explicit.
3. Store accepted intent, deduplication receipt, projection changes, and outbox effects atomically. Publish after commit. Recover native processes honestly; do not blindly replay a purchase or a vanished callback.
4. Model human requests as typed durable objects with a response capability. Keep blocking native callbacks and asynchronous message answers distinct.
5. Keep one connection/subscription owner per environment in shared client code. Give each client snapshots/cursors and bounded replay instead of a process-local chat buffer.
6. Keep live browser/media streaming separate from transcript RPC. Enforce control ownership, stale-action epochs, and read-versus-operate permissions at the server.
7. Use provider-session MCP credentials with scoped capabilities and teardown/revocation. Keep outside-client OAuth identity separate from a thread-owned agent identity.

A proposed Chitti boundary, not existing T3 code:

```ts
interface AgentDriver {
  capabilities(instance: InstanceId): Promise<AgentCapabilities>;
  open(input: OpenConversation): Promise<AgentSession>;
}
interface AgentSession {
  start(input: StartRun): Promise<void>;
  steer(input: SteerRun): Promise<void>;
  interrupt(runId: RunId): Promise<void>;
  respond(input: NativeRequestResponse): Promise<void>;
  events: AsyncIterable<AgentEvent>;
  close(): Promise<void>;
  // Advertised optional native resume/fork/compact operations.
}
```

Place `BrowserDriver`, `DesktopDriver`, connector actions, memory, schedules, and purchase authorization alongside this interface under Chitti's server API. A Gmail action is not a new model-provider driver. Chitti can expose one client API while keeping these execution services distinct internally.

### Direct source reuse and licensing

The root `LICENSE` is MIT, copyright 2026 T3 Tools Inc. The T3-authored packages below have no separate package-local license in the tracked source examined. Preserve the root copyright and permission notice in copies/substantial portions. These are private workspace source packages, not evidence of supported public npm libraries.

| Candidate | Reuse assessment | Dependencies/coupling | License checked |
| --- | --- | --- | --- |
| `packages/effect-codex-app-server` | Best direct extraction candidate. Typed stdio transport, generated protocol, client, replay helpers. | Runtime dependency is Effect. Chitti still supplies spawn/env/auth and semantic event mapping. | Root MIT |
| `packages/provider-core` | Good patterns/types/helpers; selectively reuse if Chitti adopts the T3 contract model. | Depends on contracts/shared/Effect; its adapter events embed T3 graph types. It is not a standalone minimal agent SDK. | Root MIT |
| `packages/contracts` | Reuse as the pinned protocol contract when Chitti is a T3 client. | Broad T3 coding/workspace schemas; copying all of it into an independent small server imports substantial domain scope. | Root MIT |
| `packages/tailscale` | Small reusable CLI wrapper. | Installed Tailscale, shared helpers, Effect. The wrapper does not license the external Tailscale service/binary. | Root MIT for wrapper |
| `packages/client-runtime` | Useful for a custom T3 web/Android UI; browser stream helper is especially targeted. | Broad contracts/shared/source-control dependencies, platform services, and UI-support dependencies. Prefer exported modules, not a wholesale dependency for a tiny facade. | Root MIT for T3 code |
| `packages/effect-acp`, `packages/provider-acp` | Optional future ACP support; not needed to drive built-in Claude. | Effect protocol plus shared provider/contract services. | Root MIT |
| Codex/Claude adapter files in `apps/server` | Reusable source, but not separable packages today. | ID allocation, MCP session registry, provider policies, server helpers, usage, home/auth/process handling, checkpoints/context integration. | Root MIT for T3 code |
| `apps/server/src/preview/*` | Reuse as a subsystem during a server fork; copy the lease and protocol patterns into a smaller implementation. | Preview manager, auth/media HTTP, settings, Playwright, Chrome installer, desktop channel, contracts. | Root MIT for T3 code |

Evidence: root `LICENSE`; each listed package's `package.json`; `packages/provider-core/src/server/ProviderHost.ts`; `apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts` / `ClaudeAdapterV2.ts` imports. Third-party SDKs/binaries/assets retain their own terms. Root MIT does not relicense Claude Code, the Anthropic SDK, Chromium, or hosted services. Their full distribution/use terms were not audited here. T3's own attribution process is documented in `docs/internals/open-source-licenses.md` and `third-party-licenses.config.json`.

### Chitti requirements T3 does not fully provide

The absence claims below are limited to the inspected T3-owned source and docs at this commit. Configured provider tools may supply additional integrations outside this checkout.

| Chitti need | What T3 already has | What Chitti still needs |
| --- | --- | --- |
| Always-on tasks/bots | Persistent interval, fixed-time, and webhook tasks; existing-thread or new-thread execution; durable task status; signed webhook verification and delivery deduplication. See `packages/contracts/src/scheduledTask.ts`, `apps/server/src/scheduledTasks/ScheduledTaskService.ts`, `Schedule.ts`, and `webhookRoute.ts`. | Personal bot identity, inbox/channel routing, service-specific subscriptions, task policy/budgets and cross-tool workflows. Do not rebuild the timer engine merely because the UI says coding threads. |
| Personal memory | Durable conversations, history search, native provider histories, portable context transfers/handoffs, and provider-owned local memory can participate. | A Chitti-owned cross-task memory API with retrieval, provenance, updates, user correction/deletion, and controlled sharing among bots. No dedicated general personal-memory service was found. Conversation storage is not that service. |
| Purchase/send approvals | Native command/file/tool approvals, MCP app-access elicitation, live callback resolution, durable question/message path. | A typed proposed transaction with exact recipient/item/amount, expiry, actor identity, one-use approval, commit-time revalidation and action idempotency. A generic full-access shell or broad tool approval does not enforce purchase policy. |
| 1Password/vault fills | Per-instance sensitive environment values, filesystem-permission-protected server secret storage, and one-use `SecretRef` requests consumed server-side. `ServerSecretStore` writes raw bytes with restricted directory/file modes, not application-level encryption. See `apps/server/src/secrets/SecretRequests.ts:1` and `apps/server/src/auth/ServerSecretStore.ts:174`. | 1Password integration/unlock lifecycle, origin-bound fill, secret redaction from frames/logs/model context, and scoped retrieval. A secret request form and imported browser cookies are not vault autofill. No first-party 1Password driver was found. |
| Gmail/plugins | Provider-owned MCP configuration and tools, dynamic-tool presentation, Codex MCP elicitation, and interactive MCP Apps through `ProviderAdapterV2McpApps`. | A provider-independent Gmail connector with OAuth/scopes, account lifecycle, inbox events, send policy, and a common connector registry. No first-party Gmail connector or general Chitti-style plugin manager was found in the server. Existing provider MCP servers can be a bridge. |
| Up to two computer-use desktops | Browser tabs; streamed iOS simulators/Android emulators through `DeviceHost`, device hub proxy and `agent-device`; desktop screen/accessibility capture; presentation of provider computer-use tool output. See `docs/internals/devices.md`, `apps/server/src/device/DeviceHost.ts`, `DeviceHubProxy.ts`, `docs/user/snap-shot.md`, and `apps/server/src/provider/CodexToolPresentation.ts`. | Provision and isolate two desktop OS sessions, allocate capacity, launch apps, stream video/input, manage display/clipboard/files and credentials, enforce take-over leases, and reset/clean sessions. Browser contexts and mobile emulators do not supply two general macOS desktops. No such desktop pool was found. |
| Web/PWA/Android clients | Shared server/RPC state, web UI, standalone manifest, React Native Android client, browser take-over, native hosted push. | Chitti's personal-agent UI and owned notification/auth infrastructure. PWA background push/offline execution are not established by this source. |

`SecretRequests` is a particularly useful pattern to retain: the model gets a reference, the consuming service gets the value, and the value does not enter orchestration history. Extend that pattern with a real vault connector instead of sending vault secrets through the conversation.

The decision is therefore about ownership. T3 can be Chitti's coding execution server and remote-browser server now, using its paired app protocol for the rich client and MCP for external orchestration. It does not by itself become the personal automation platform. Keep Chitti's memory, connector actions, transaction approvals, and desktop pool under Chitti's authority, with T3 behind a replaceable adapter.

## Evidence limits

- Verified the checkout hash, source types/call sites, package dependency declarations, root license, and existing untracked status through read-only commands.
- No runtime feature, authentication flow, native provider, notification delivery, stream performance, build, or test suite was exercised. Descriptions of behavior above are implementation findings.
- Negative integration/PWA/desktop findings are scoped searches, not proof that a user's separately configured provider tools cannot supply those functions.
- Recommendation and the proposed Chitti interface are design judgments; the named T3 types, methods, and paths are source observations.

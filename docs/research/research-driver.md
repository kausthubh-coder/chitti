# Chitti's agent driver layer

Research date: 2026-10-24. Recommendation: put a Codex app-server adapter and a Claude Agent SDK adapter behind one Chitti-owned API. Keep browser viewing, human control, durable application memory, and action authorization as explicit host responsibilities. This is a proposed architecture based on the protocol and SDK contracts below, not a tested Mac implementation. [Codex protocol, snapshot 2026-10-23][common]; [Claude SDK, undated][claude].

The supplied facts about the Mac mini, installed Computer Use plugin, permissions, signed-in plans, and successful Tailscale task are accepted task evidence dated 2026-10-24. They were not independently reproduced here. In particular, this brief does not dispute that the existing Codex CLI can use the installed browser/computer plugin.

## Evidence and version boundaries

Codex source citations pin commit `970111f6cb62cc02fe36a82ea7d71b37a2889c97`, committed 2026-10-23, rather than moving `main`. That is a source snapshot, not proof of the Mac's installed binary version. Documentation pages below are undated unless stated otherwise and were retrieved on 2026-10-24. Exact wire spellings come from source/schema when the prose docs disagree. Example: the pinned `AskForApproval` uses `"untrusted"` and `"on-request"`, while some documentation examples use older spellings. [Protocol definitions, snapshot 2026-10-23][common]; [AskForApproval, snapshot 2026-10-23][policy].

Before implementing against the Mac, record its Codex version and generate its own schemas with `codex app-server generate-ts --out …` and `generate-json-schema --out …`. The generated files match that executable. The checked-in stable TypeScript export omits some experimental request fields; the Rust definitions identify their gates. Do not interpret a missing field in the stable export as proof that the experimental field does not exist. [Schema generation, undated][app]; [ThreadStartParams experimental fields, snapshot 2026-10-23][threadsrc].

Unknowns that materially affect the design are the installed plugin's full app-server event shape, enforceable per-action browser approval, supported live-view attachment, and the precise authorization for using Max in this personal SDK app. None is filled in by inference from a successful CLI task.

## 1. Codex app-server protocol

### Transport and initialization

The wire is bidirectional JSON-RPC 2.0 with the `jsonrpc` member omitted. Default `stdio://` is newline-delimited JSON; `ws://IP:PORT` sends one JSON-RPC message per text frame. The docs also describe WebSocket-over-Unix-socket listeners using `unix://` or `unix://PATH`, and `--listen off`. WebSocket transport is explicitly experimental/unsupported; the developer command reference labels app-server itself experimental and subject to change. Prefer a private stdio child on the Mac and expose Chitti's own authenticated API to its UI. [Transport, undated][app]; [Command maturity, undated][cli].

Send `initialize` with `InitializeParams.clientInfo = {name,title,version}`, wait for its response, then send the `initialized` notification. Set `capabilities.experimentalApi: true` only if Chitti uses gated methods/fields. Requests have `{id,method,params}`; responses echo the ID in `{id,result}` or `{id,error}`; notifications omit ID. Server requests also have IDs and must be answered by the client. [Initialization and experimental opt-in, undated][app]; [ServerRequest, snapshot 2026-10-23][requests].

### Threads and turns

- `thread/start`: `ThreadStartParams` to `ThreadStartResponse`. Set `model: "gpt-6.1-sol"`, `cwd`, `sandbox`, `approvalPolicy`, `approvalsReviewer`, and optional `config`/`developerInstructions`. Persist `result.thread.id`. `thread/started` carries `ThreadStartedNotification = {thread}`. The response also reports the resolved model, sandbox, approval policy, and `reasoningEffort`. [Method registry, snapshot 2026-10-23][common]; [Start fields][start]; [Resolved settings][startresult].
- `thread/resume`: `ThreadResumeParams = {threadId,…overrides}` to `ThreadResumeResponse`. A running thread is rejoined; an unloaded thread is loaded from history. Prefer its ID. Raw `history` and rollout `path` alternatives are explicitly unstable; raw history is marked for Codex Cloud. `excludeTurns` allows later history pagination. There is no separate `thread/resumed` notification in `ServerNotification`; consume the response and subscribed lifecycle/item events. [Resume schema, snapshot 2026-10-23][resume]; [Unstable alternatives][threadsrc]; [Notifications][notifications].
- `thread/fork`: `ThreadForkParams = {threadId,lastTurnId?,…overrides}` to `ThreadForkResponse`, with a new thread ID. `lastTurnId`, if supplied, is inclusive and cannot refer to an in-progress turn. Forking conversation history does not create a Git worktree. Chitti must allocate its filesystem workspace separately. The latter is a design implication of the request fields, which select `cwd` but contain no Git-worktree creation operation. [Fork schema, snapshot 2026-10-23][fork].
- `turn/start`: `TurnStartParams = {threadId,input:[{type:"text",text,…}],…}` to `TurnStartResponse`. `turn/started` and `turn/completed` carry `{threadId,turn}` as `TurnStartedNotification`/`TurnCompletedNotification`. Terminal `Turn.status` values are `completed`, `interrupted`, or `failed`; only the first is successful completion. [Turn schema, snapshot 2026-10-23][turn]; [Turn notifications][turnsrc]; [Completion handling, undated][siwc].
- `turn/steer`: `TurnSteerParams = {threadId,input,expectedTurnId,clientUserMessageId?}` to `TurnSteerResponse = {turnId}`. This adds input to the active turn; `expectedTurnId` guards against steering the wrong one. It has no model, sandbox, or working-directory overrides. [Steering schema, snapshot 2026-10-23][steer].
- `turn/interrupt`: `TurnInterruptParams = {threadId,turnId}` to empty `TurnInterruptResponse`. Treat its acknowledgement as a cancellation request, then wait for terminal turn state. It is not a suspended continuation. [Interrupt schema, snapshot 2026-10-23][interrupt]; [Turn lifecycle][turnsrc].
- History and attachment support include `thread/list`, `thread/read`, `thread/loaded/list`, `thread/turns/list`, `thread/items/list`, and `thread/unsubscribe`. Unsubscribe releases a subscription; it is not pause. Preserve thread identity independently from a transport connection. [ClientRequest method registry, snapshot 2026-10-23][common].

### Item stream and exact notification names

`item/started` and `item/completed` carry `{threadId,turnId,item}`, where `item` is the tagged union `ThreadItem`. The start also has `startedAtMs`; completion has `completedAtMs`, both Unix milliseconds. Retain IDs and the complete final item instead of treating deltas as a complete transcript. [ItemStartedNotification, snapshot 2026-10-23][itemstart]; [ItemCompletedNotification][itemcomplete]; [Item union][item].

- Agent text: `ThreadItem.type = "agentMessage"`, with `id,text,phase` and optional/version-dependent metadata. `item/agentMessage/delta` uses `AgentMessageDeltaNotification = {threadId,turnId,itemId,delta}`. Keep commentary and final answer phases separate. [Item schema and phase type, snapshot 2026-10-23][item]; [Notification mapping][notifications].
- Reasoning: `"reasoning"` contains `summary: string[]` and `content: string[]`. Events are `item/reasoning/summaryTextDelta` using `ReasoningSummaryTextDeltaNotification`, `item/reasoning/summaryPartAdded` using `ReasoningSummaryPartAddedNotification`, and `item/reasoning/textDelta` using `ReasoningTextDeltaNotification`. All identify thread/turn/item; the first two use `summaryIndex`, and the last uses `contentIndex`; text events include `delta`. These fields do not guarantee that any model/account emits raw reasoning. [Item union, snapshot 2026-10-23][item]; [Reasoning summary schema][reasoning]; [Notification mappings][notifications].
- Commands: `"commandExecution"` contains `command,cwd,status,processId,commandActions,aggregatedOutput,exitCode,durationMs`, plus source/plugin metadata. `item/commandExecution/outputDelta` uses `CommandExecutionOutputDeltaNotification`; `item/commandExecution/terminalInteraction` uses `TerminalInteractionNotification`. The distinct `command/exec/outputDelta` belongs to the direct command RPC, not necessarily an agent turn. [Item schema, snapshot 2026-10-23][item]; [Event mappings][notifications].
- File edits: `"fileChange"` contains `changes:[{path,kind,diff}],status`. Use item lifecycle and `item/fileChange/patchUpdated` with `FileChangePatchUpdatedNotification`; `turn/diff/updated` is the aggregate turn diff. The union retains `item/fileChange/outputDelta`, but `FileChangeOutputDeltaNotification` explicitly says it is deprecated and the server no longer emits it. Do not wait for it. [Item schema, snapshot 2026-10-23][item]; [Notification mappings][notifications]; [Deprecated delta][patchdelta].
- MCP: `"mcpToolCall"` contains `server,tool,status,arguments,result,error` and plugin/app metadata. `item/mcpToolCall/progress` uses `McpToolCallProgressNotification = {threadId,turnId,itemId,message}`. `result` can carry MCP content, including images or structured content; do not reduce it to text before storing it. [Item schema, snapshot 2026-10-23][item]; [McpToolCallResult and progress schema][elicitation].
- Web search: `"webSearch"` intersects `WebSearchItem`. Observe its ordinary item lifecycle. The pinned notification union has no dedicated `item/webSearch/delta`. Browser and desktop control have no dedicated `"browserUse"` or `"computerUse"` member in this `ThreadItem` union. This absence does not mean the installed plugin cannot operate them. [Item and notification unions, snapshot 2026-10-23][item]; [Notifications][notifications].
- Client tools: `"dynamicToolCall"` contains `namespace,tool,arguments,status,contentItems,success` and is accompanied by the server request `item/tool/call`. This is an experimental client-tool flow, covered below. [Item schema, snapshot 2026-10-23][item]; [Dynamic tool call request][dynamicparams]; [Experimental field][threadsrc].

Also retain `error`/`ErrorNotification = {error:TurnError,willRetry,threadId,turnId}`, `warning`, `configWarning`, `thread/status/changed`, `turn/plan/updated`, and `serverRequest/resolved`. A transient error notification need not itself be terminal; inspect `willRetry` and the turn's final state. [Error schema, snapshot 2026-10-23][error]; [ServerNotification][notifications]; [Turn lifecycle][turnsrc].

### Approvals and answering the server

An approval is an incoming JSON-RPC request, not a notification and not a new `turn/start`. Answer its original request ID. Example command response:

```json
{"id":73,"result":{"decision":"accept"}}
```

[ServerRequest union and request IDs, snapshot 2026-10-23][requests]; [Command decision schema][cmddecision].

- Command: `item/commandExecution/requestApproval` uses `CommandExecutionRequestApprovalParams` and `CommandExecutionRequestApprovalResponse`. Parameters include `kind,threadId,turnId,itemId,startedAtMs,environmentId` and optional `approvalId,reason,command,cwd,commandActions,networkApprovalContext,proposedExecpolicyAmendment,proposedNetworkPolicyAmendments`. `approvalId` distinguishes callbacks that share an item ID. `CommandExecutionApprovalDecision` is `"accept" | "acceptForSession" | "decline" | "cancel"`, or `{acceptWithExecpolicyAmendment:{execpolicy_amendment:…}}`, or `{applyNetworkPolicyAmendment:{network_policy_amendment:…}}`. Render managed-network prompts using their network context. [Params, snapshot 2026-10-23][cmdapproval]; [Decisions][cmddecision].
- Patch: `item/fileChange/requestApproval` uses `FileChangeRequestApprovalParams = {threadId,turnId,itemId,startedAtMs,reason?,grantRoot?}`; respond with `FileChangeRequestApprovalResponse = {decision}`, using `accept,acceptForSession,decline,cancel`. `grantRoot` is explicitly unstable, and its source comment questions whether it is honored. Do not build a durable grant guarantee on it. [Patch params, snapshot 2026-10-23][patchapproval]; [Request/response registry][common].
- Additional filesystem/network access: `item/permissions/requestApproval` uses `PermissionsRequestApprovalParams = {threadId,turnId,itemId,environmentId,startedAtMs,cwd,reason,permissions}`. Reply with `PermissionsRequestApprovalResponse = {permissions:GrantedPermissionProfile,scope:"turn"|"session",strictAutoReview?}`. The grant contains optional `network`/`fileSystem`. Grant a subset or return `{permissions:{},scope:"turn"}` to grant nothing. This is not a browser-purchase approval schema. [Request, snapshot 2026-10-23][permission]; [Response][grant]; [Permission implementation][permissionsrc].
- MCP interaction: `mcpServer/elicitation/request` uses `McpServerElicitationRequestParams` with `threadId,turnId:null|string,serverName` and a form or URL payload. Reply with `McpServerElicitationRequestResponse = {action:"accept"|"decline"|"cancel",content:null|JSON,_meta:null|JSON}`. Extended OpenAI form support is separately negotiated with `mcpServerOpenaiFormElicitation`; experimental user-verification elicitation has its own gate. [Elicitation definitions, snapshot 2026-10-23][elicitation].
- Questions: `item/tool/requestUserInput` uses the experimentally labeled `ToolRequestUserInputParams`, including `questions,isBlocking` and deprecated `autoResolutionMs`; its response is `ToolRequestUserInputResponse = {answers:{[questionId]:{answers:string[]}}}`. Keep this separate from permission grants. `serverRequest/resolved` carries `{threadId,requestId}` when a pending request is answered or cleared. The registry also retains legacy `execCommandApproval`/`applyPatchApproval`; implement v2 deliberately rather than mixing their response enums. [Question fields, snapshot 2026-10-23][questions]; [Server requests][requests]; [Resolved notification][notifications].

Use `approvalsReviewer:"user"` when Chitti needs the user's decision. Other values include `auto_review` and `guardian_subagent`. `approvalPolicy` is a separate control; `"never"` does not mean "send every approval to Chitti." The granular policy object is experimental in the containing protocol definitions. [Reviewer schema, snapshot 2026-10-23][reviewer]; [Approval policy][policy]; [Experimental nesting][threadsrc].

### Model and effort selection

For creation/resume/fork, use top-level `model` and the config override `{"model_reasoning_effort":"high"}` for the initial effort. These thread parameter types have no top-level `effort`. The start response reports resolved `reasoningEffort`. `turn/start` does have `model,effort,summary`; those values become defaults for subsequent turns, so restore the previous value if Chitti intends a one-turn override. Experimental `thread/settings/update` also accepts `model,effort,summary` without starting work. [Thread fields and settings, snapshot 2026-10-23][threadsrc]; [Turn fields][turn]; [Resolved start response][startresult]; [Configuration key, undated][configref].

Discover available choices with `model/list` and `Model.supportedReasoningEfforts/defaultReasoningEffort`. Preserve the requested `gpt-6.1-sol`; do not silently substitute another model or effort. The generated `ReasoningEffort` is an open string type, so don't assume a permanently closed enum. Catalog inclusion is not an entitlement test, particularly under a statically configured Responses provider; successful inference verifies access for that request. [Model schema, snapshot 2026-10-23][model]; [Catalog/access distinction, undated][siwc].

### Exact usage and rate-limit events

`account/rateLimits/updated` uses `AccountRateLimitsUpdatedNotification = {rateLimits:RateLimitSnapshot}`. It is an account event, with no thread/turn ID. The pinned snapshot has:

```text
RateLimitSnapshot {
  limitId: string|null, limitName: string|null, normalModelSlug: string|null,
  primary: RateLimitWindow|null, secondary: RateLimitWindow|null,
  credits: CreditsSnapshot|null, individualLimit: SpendControlLimitSnapshot|null,
  spendControlReached: boolean|null, planType: PlanType|null,
  rateLimitReachedType: RateLimitReachedType|null
}
RateLimitWindow { usedPercent: number, windowDurationMins: number|null,
                  resetsAt: number|null }
CreditsSnapshot { hasCredits: boolean, unlimited: boolean, balance: string|null }
SpendControlLimitSnapshot { limit: string, used: string,
                           remainingPercent: number, resetsAt: number }
```

`resetsAt` is Unix seconds. Sparse rolling events should merge available values into the last full read or trigger a refetch; unavailable nullable account metadata does not erase known metadata. `spendControlReached:null` specifically means unavailable and must not be read as recovery. [Event, snapshot 2026-10-23][rateevent]; [Snapshot][rate]; [Window][ratewindow]; [Credits][credits]; [Spend control][spend]; [Timestamp units, undated][app].

`account/rateLimits/read` returns `GetAccountRateLimitsResponse` with `ordinaryUsageAllowed,rateLimits,rateLimitsByLimitId,rateLimitResetCredits,accountId,rateLimitUpsell`. The multi-bucket view is keyed by limit ID. `ordinaryUsageAllowed:null` is unavailable; source explicitly prohibits inferring recovery from percentages/reset times. Keep quota state distinct from token accounting. [Full read schema, snapshot 2026-10-23][rateget].

`RateLimitReachedType` values are `rate_limit_reached,workspace_owner_credits_depleted,workspace_member_credits_depleted,workspace_owner_usage_limit_reached,workspace_member_usage_limit_reached`. Preserve the reason instead of reducing every quota block to a retry timer. [Limit-reason schema, snapshot 2026-10-23][ratereached].

`thread/tokenUsage/updated` uses `ThreadTokenUsageUpdatedNotification = {threadId,turnId,tokenUsage}`. `ThreadTokenUsage = {total,last,modelContextWindow:number|null}`; `total` and `last` are `TokenUsageBreakdown = {totalTokens,inputTokens,cachedInputTokens,cacheWriteInputTokens,outputTokens,reasoningOutputTokens}`. These are provider-reported token counters, not a cash bill for a subscription. [Event, snapshot 2026-10-23][token]; [Container][tokenvalue]; [Counters][tokenbreakdown].

There is also `account/usage/read` for account token-activity summaries/daily buckets. It is a read RPC, not the name of the streamed quota event. [Method registry, snapshot 2026-10-23][common].

### Account and login status

- `account/read` uses `GetAccountParams` with optional `refreshToken`; `GetAccountResponse = {account:Account|null,requiresOpenaiAuth:boolean}`. ChatGPT accounts have `{type:"chatgpt",email:string|null,planType}`; other account variants exist. `refreshToken:true` requests proactive refresh in managed auth; external auth ignores that flag and requires the client to refresh and supply tokens again. [Read schema, snapshot 2026-10-23][account]; [Account union][accountvalue]; [Refresh semantics][getaccount].
- `account/login/start` uses `LoginAccountParams`. Supported variants include `{type:"chatgpt",…}`, `{type:"chatgptDeviceCode"}`, `{type:"apiKey",apiKey}`, and `{type:"chatgptAuthTokens",accessToken,chatgptAccountId,chatgptPlanType?}`, plus cloud-provider variants. Managed ChatGPT login returns the browser login information; device-code login returns verification information. `account/login/cancel` and `account/logout` are separate methods. [Login inputs, snapshot 2026-10-23][login]; [Method registry][common].
- `account/login/completed` uses `AccountLoginCompletedNotification = {loginId:string|null,success:boolean,error:string|null,onboardingEntrypoint:…|null}`. `account/updated` uses `AccountUpdatedNotification = {authMode:AuthMode|null,planType:PlanType|null}`. These identify state changes, not a guarantee that the selected model can run. [Login completion, snapshot 2026-10-23][logincompleted]; [Account change][accountchanged].
- Client-managed ChatGPT tokens can trigger the server request `account/chatgptAuthTokens/refresh`, with `ChatgptAuthTokensRefreshParams = {reason,previousAccountId?}`; answer `ChatgptAuthTokensRefreshResponse = {accessToken,chatgptAccountId,chatgptPlanType:string|null}`. Do not confuse this with the separate `env_key` SIWC configuration, whose documented renewal requires restarting the child and resuming its thread. [Refresh params, snapshot 2026-10-23][refreshparams]; [Refresh result][refreshresult]; [SIWC renewal, undated][siwc].

## 2. Built-in browser/computer use and custom tools

The installed `cua_repl` plugin is part of the supplied working environment. Public desktop docs describe Computer Use as a plugin with MCP server and skill toggles. The public app-server item schema can represent its MCP tool invocations as `mcpToolCall`, with arguments, results, and image content. Therefore an invocation delivered through that MCP path is observable through ordinary item events. The public schema does not establish that every nested `cua_repl` operation becomes its own item, nor that every screenshot becomes a continuous live feed. The exact event trace from this Mac's plugin through Chitti's own app-server remains unverified. [Computer Use plugin, undated][computer]; [MCP item, snapshot 2026-10-23][item]; [MCP content][elicitation].

Browser and computer settings are represented in `BrowserUseConfig` and `ComputerUseConfig`. Browser policy includes history access and per-origin/default `access,downloads,uploads,full_cdp_access`. Computer policy includes default app access and macOS bundle-ID mappings. These are access-policy fields, not per-thread Chrome profile/CDP target selectors. [Browser policy schema, snapshot 2026-10-23][browserconfig]; [Computer policy schema][computerconfig].

Can Chitti require approval before a submit or purchase? It can enforce approval in a tool it owns, before that tool performs the side effect. Desktop browser documentation also says ChatGPT requests confirmation for sensitive actions. However, no examined app-server method provides a universal semantic callback named "before purchase/submit" for arbitrary built-in browser code. Receiving `item/started` is observation, not a blocking authorization point. A prompt instructing the model to call `request_approval` is guidance, not proof that every action must pass it. [Browser confirmations, undated][browser]; [ServerRequest inventory, snapshot 2026-10-23][requests].

MCP policy supports `default_tools_approval_mode` values `auto,prompt,writes,approve` and per-tool overrides. `writes` prompts for tools not declared read-only. This can gate an entire tool invocation; it does not inherently classify every click inside one REPL program. Whether the installed first-party plugin honors a chosen host-side policy exactly as needed must be verified on that plugin. [MCP approval settings, undated][mcp]. Proposal: for a hard guarantee, own the execution boundary for sensitive operations and deny alternate routes around it. Retain built-in CUA for ordinary work; don't claim it has Chitti-enforced transaction authorization until demonstrated.

Two custom-tool paths are available:

1. Experimental dynamic tools. Supply `thread/start.dynamicTools` after opting into `experimentalApi`. `DynamicToolSpec` is a tagged `function` or `namespace`; a function includes `name,description,inputSchema,deferLoading?`. For example, describe `fill_login(site)` and `request_approval(action)`. When invoked, `item/tool/call` sends `DynamicToolCallParams = {threadId,turnId,callId,namespace,tool,arguments}`. Answer the JSON-RPC request ID with `DynamicToolCallResponse = {contentItems,success}`. Keep the RPC ID distinct from `callId`. Hold the response until Chitti has the decision, then return the tool result. [Experimental registration, snapshot 2026-10-23][threadsrc]; [Spec][dynamic]; [Call params][dynamicparams]; [Call response][dynamicresponse].
2. MCP. Run Chitti's tool server over stdio or Streamable HTTP and configure `mcp_servers`, including tool allow/deny lists and approval policy. Use `mcpServerStatus/list` to inspect server tools/auth, and `config/mcpServer/reload` to reload disk configuration. A server can request user interaction through `mcpServer/elicitation/request`; Chitti answers the original server-request ID. [MCP configuration, undated][mcp]; [RPC names, snapshot 2026-10-23][common]; [Elicitation schema][elicitation].

Proposal: keep credentials inside Chitti's credential/tool implementation. `fill_login` should return success/failure and a target description, not the password. A separate approval tool should produce a scoped, expiring action grant checked by the executing tool. This design is application policy, not a built-in Codex guarantee.

Experimental distinctions matter. Dynamic-tool registration/flow, raw Response item emission, thread settings/memory APIs, and some permission/profile fields are gated. `experimentalRawEvents` is explicitly marked for internal use; don't make it the stable basis of browser observability. Normal command/patch approvals, MCP items, account notifications, and the additional-permissions server request exist in the pinned public registry without a method-wide experimental gate. [Thread gates, snapshot 2026-10-23][threadsrc]; [Method gates][common].

There are two authentication routes to keep separate. The already-working signed-in Codex/plugin environment is given evidence. The newer Sign in with ChatGPT Responses-provider route has its own documented limitations: native hosted computer use, hosted MCP/connectors, and Responses `tool_search` are unsupported there, while locally executed shell/MCP tools remain possible. This does not establish that the local `cua_repl` plugin is unavailable; it does mean that changing inference/auth routes requires a compatibility check. [SIWC limitations, undated][siwclimits].

## 3. Concurrency and isolation

Yes, the source supports multiple loaded threads in one app-server process. `ThreadManagerState` holds a map of thread IDs to `CodexThread` objects; app-server tracks connections and per-thread listeners. Thread-scoped RPC serialization keys differ by thread, and `thread/start` has no thread serialization key. This supports multiplexing separate active conversations through one connection/process. It does not imply simultaneous independent turns in the same thread. [Thread manager, snapshot 2026-10-23][manager]; [Per-thread state][state]; [RPC serialization][common].

No numerical, supported maximum for independent external client threads was found in the examined public contract. "Unlimited" would be unsupported. Account quota, request admission/backpressure, resources, and tool contention still apply. The docs specify WebSocket overload code `-32001` and `"Server overloaded; retry later."`. The all-threads Code Mode host selection is process-wide. Do not mistake an agent-spawn limit or an internal channel capacity for the external thread limit. [Transport backpressure, undated][app]; [Shared host, snapshot 2026-10-23][host]; [Thread manager][manager].

Give each thread an absolute `cwd` and its own directory or Git worktree. Set `sandbox` at start/resume/fork; `turn/start.sandboxPolicy` supports explicit policies and writable roots. `cwd` alone is not filesystem isolation. Experimental runtime workspace roots and named permission profiles add controls but must match the installed version. GUI actions are outside the ordinary project-directory boundary. [Thread configuration, snapshot 2026-10-23][threadsrc]; [Turn policy][turn]; [GUI scope, undated][computer].

There is no documented browser-target parameter in these thread/turn request types. In the supplied CUA runtime the model can select a browser/tab, but that is a tool-level selection, not a demonstrated Chitti-enforced per-thread browser sandbox. The built-in browser uses its own profile; external Chrome uses the extension-enabled regular profile. Independent CUA sessions must not be assumed to imply isolated browser profiles. [Request fields, snapshot 2026-10-23][start]; [Turn fields][turn]; [Profile distinction, undated][browser]; [Extension profile][chrome].

Proposal: let ordinary coding threads run concurrently, assign non-overlapping workspaces, and grant one Chitti-owned lease per shared GUI target. Serialize use of the desktop and any shared signed-in browser target until isolation is proven. On this 16 GB Mac, choose concurrency after observing the actual workload; no capacity benchmark was performed for this brief.

## 4. Live view and human takeover

The documented Chrome integration is a browser extension communicating with the desktop app, using the profile where the extension is installed. Its browser permission list includes page debugger access and native-application communication. Full CDP access is a separate Developer mode permission. Thus "Chrome uses an extension" and "the integration can use CDP" can both be true. Public docs do not establish an ordinary remote-debugging TCP endpoint for Chitti to attach to. [Extension setup/permissions, undated][chrome]; [Developer mode, undated][browser].

Which profile/window? The documented profile is the one with the extension installed/enabled. A mentioned existing tab selects that tab; tasks can also open tabs. No examined source guarantees the default Chrome profile, active window, a dedicated window per thread, or a stable public mapping from Codex tool tab identity to a CDP target ID. Those specifics are unknown for this Mac's runtime. [Browser selection and tab mentions, undated][chrome]; [Thread request fields, snapshot 2026-10-23][start].

Can Chitti attach its own `Page.startScreencast`/CDP session to the same window? Unknown. App-server does not expose a documented browser CDP endpoint, screencast subscription, or live-view URL in the examined method/item contracts. Enabling full CDP access for the agent is not a promise of a second host attachment. Do not base the first driver on concurrent debugger attachment or undocumented extension transport. [Public method inventory, snapshot 2026-10-23][common]; [Public items][item]; [Developer mode, undated][browser].

Proposal: treat live view as a separate optional host capability. First prove a supported capture route for the existing target, then expose its view through Chitti. If Chitti instead creates a separately managed browser with its own CDP endpoint, label that as a changed browser architecture and separately verify the signed-in workflow. Neither route was implemented or tested here.

The examined app-server request registry has no general `pause`/`resumeTurn` API. `thread/resume` reloads/rejoins a conversation; it does not unfreeze an interrupted turn. `turn/steer` adds instructions; it is not a stop barrier. Pending command/patch/permission/dynamic-tool/elicitation requests can block their corresponding work until answered, but this is not a guarantee that every other parallel operation has stopped. Experimental elicitation counters pause timeout accounting, not the agent itself. [Methods and elicitation-counter comments, snapshot 2026-10-23][common]; [Steering][steer]; [Interrupt][interrupt].

Proposal for takeover: mark the target human-owned and prevent new dispatch, interrupt the active turn, observe terminal state, and verify the target has stopped changing before handing over. Previously dispatched external actions are not undone by that protocol operation; the schema supplies cancellation, not transactional rollback. When the person finishes, recapture current state and start a new turn in the same thread. If a Chitti-owned tool is already waiting at an approval barrier, it may remain waiting instead. Call this "take over / continue" in the UI, but report that continuation starts a new turn. [Interrupt and lifecycle, snapshot 2026-10-23][interrupt]; [Turn definitions][turnsrc]. This is a host workflow, not a claimed native pause API.

## 5. Claude Agent SDK adapter

Use TypeScript `query({prompt,options})` from `@anthropic-ai/claude-agent-sdk`. It returns `Query`, an async generator of `SDKMessage`, and runs the Claude Code agent binary under the SDK. For interactive control, use streaming input via `AsyncIterable<SDKUserMessage>`; the documented `interrupt()`, `setModel()`, and `setPermissionMode()` controls require that mode. A Chitti adapter can keep one streaming query/input queue per active Claude session. [Query/Options reference, undated][ctypes]; [Input modes][cinput]; [SDK process model][claude].

Session equivalents are `SDKSystemMessage` with `type:"system",subtype:"init",session_id`, `options.resume:sessionId`, and `options.resume + forkSession:true`. Default persistence allows later resume; `persistSession:false` disables disk persistence. Use explicit IDs when managing concurrent sessions, not `continue:true`, which selects the most recent conversation. The SDK also documents a standalone `forkSession(sessionId,…)` helper. [Session management, undated][csessions]; [TypeScript API][ctypes].

For output, enable `includePartialMessages:true`. `SDKPartialAssistantMessage` has `type:"stream_event"`, `event:BetaRawMessageStreamEvent`, `session_id`, and `parent_tool_use_id`. Normalize text/thinking/tool-input content deltas while retaining original SDK messages. `SDKAssistantMessage.message.content` carries completed text/thinking/tool-use blocks; tool results arrive in user messages. `SDKResultMessage` marks completion/error and includes `usage,modelUsage,total_cost_usd,permission_denials`. Don't count the final blocks twice after displaying deltas. [Streaming, undated][cstream]; [SDK message types][ctypes]; [Usage accounting][ccost].

For permissions, `canUseTool(toolName,input,{signal,toolUseID,requestId,…})` returns a promise of `PermissionResult`. Resolve `{behavior:"allow",updatedInput?}` or `{behavior:"deny",message,interrupt?}`. The callback can remain pending while the UI waits. It is called when permission evaluation reaches a prompt, not for every tool that was auto-approved. Scoped deny and ask rules, modes, and hooks affect that flow. Use the supplied abort signal to retire stale approval UI. [Approval interaction, undated][capproval]; [Permission evaluation][cpermissions]; [Callback types][ctypes].

Hooks offer a stronger interception point for host policy. `PreToolUse` can return `hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"deny"|"ask"|"allow"|"defer",…}` or update tool input. `PostToolUse,PostToolUseFailure,SessionStart,SessionEnd,Stop,SubagentStart,SubagentStop` provide audit/lifecycle points. Current docs describe `defer` for durable later continuation instead of holding an approval callback/process open. Pin SDK/CLI versions before using that newer behavior. Do not assume an allow hook bypasses deny/ask rules. [Hooks, undated][chooks]; [Deferred input][capproval]; [Evaluation order][cpermissions].

Custom tools work through `mcpServers` with stdio/HTTP/SSE or in-process SDK servers made with `tool()` and `createSdkMcpServer()`. The same Chitti MCP server can expose login/approval tools to either provider. Programmatic subagents use `options.agents:Record<string,AgentDefinition>`, with `description,prompt,tools,model` and further controls; enable the `Agent` tool as needed. Track nested work by `parent_tool_use_id` and agent/task events. Keep Codex and Claude cross-provider orchestration in Chitti rather than assuming either provider's native subagent tool can select the other. [MCP, undated][cmcp]; [Subagents][csub]; [TypeScript definitions][ctypes]. The final sentence is a proposed host responsibility.

Model selection uses `Options.model` and streaming `Query.setModel(model)`; discover choices with `supportedModels()`. The documented effort values are `low,medium,high,xhigh,max`, subject to `ModelInfo.supportedEffortLevels`. Current `applyFlagSettings({effortLevel:…})` can change flag settings at runtime. Chitti must validate each provider's choices rather than equating effort labels across providers. [Model/effort controls, undated][ctypes].

Account information comes from `Query.accountInfo()` and `AccountInfo` fields `email?,organization?,subscriptionType?,tokenSource?,apiKeySource?`. `SDKAuthStatusMessage` uses `type:"auth_status",isAuthenticating,output,error?`. Rate updates use `SDKRateLimitEvent = {type:"rate_limit_event",rate_limit_info:{status:"allowed"|"allowed_warning"|"rejected",resetsAt?,utilization?,errorCode?:"credits_required",canUserPurchaseCredits?,hasChargeableSavedPaymentMethod?},uuid,session_id}`. Preserve these native values; do not manufacture Codex-style quota windows. [TypeScript account/auth/rate types, undated][ctypes].

### Max authentication is not a settled assumption

Claude Code itself documents Pro/Max subscription sign-in and a `claude setup-token` OAuth token for scripts/CI. That establishes technical credential mechanisms. The Agent SDK quickstart separately directs developers to API keys or supported cloud providers and says third-party products cannot offer claude.ai login or rate limits without prior approval. Legal/compliance documentation restricts subscription OAuth to ordinary Claude Code/native application use and directs products/services, including SDK integrations, to API authentication. [Authentication, undated][cauth]; [SDK quickstart][cquick]; [Legal/compliance][clegal].

For this personal-only app, the examined docs do not explicitly settle whether the intended SDK embedding qualifies as permitted ordinary personal use. Do not claim that Max definitely funds Chitti's SDK driver, and do not claim that an OAuth token's technical acceptance proves permission. The documented SDK route to design for is Console API credentials/credits or a supported cloud provider; leave a Max-backed personal adapter contingent on clear authorization. This is a documentation boundary, not a claim about what the currently installed CLI can technically execute. [SDK authentication, undated][cquick]; [OAuth scope and integration rules][clegal].

## 6. Provider memory versus Chitti memory

Codex reads global and project `AGENTS.md`/`AGENTS.override.md`, with more local instructions taking precedence. These are instruction files, not a task database. Local Codex clients also have a real local memories feature, distinct from ChatGPT web memory, stored under `~/.codex/memories`. It is off by default in the documented setup, enabled with `[features] memories=true`, and has separate generation/use controls. Generation happens in background from eligible prior chats and can lag or skip work. [Instruction discovery, undated][agents]; [Local memories][memories].

Experimental `thread/memory/read` uses `ThreadMemoryReadParams = {threadId}` for an already loaded thread and returns `ThreadMemoryReadResponse = {summary:string|null}`. `thread/memoryMode/set` and `memory/status` also exist in the gated registry. Resume restores session history; it is a separate mechanism from consolidated memory. [Memory schema, snapshot 2026-10-23][memoryrpc]; [Method gates][common]; [Resume schema][resume].

Claude provides `CLAUDE.md` and auto memory. SDK `settingSources` controls loading user/project/local instruction and configuration sources; enable the intended sources explicitly. Current SDK docs say auto memory at `~/.claude/projects/<project>/memory/` loads independently of that settings-source selection; disabling all settings sources alone does not disable it. Use `autoMemoryEnabled:false` or `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` when necessary. Persisted session resume remains separate. [SDK feature loading, undated][cfeatures]; [Claude memory][cmemory]; [Sessions][csessions].

Proposal: Chitti owns the durable cross-provider record: user preferences/facts with evidence and deletion, task state, schedules, provider session IDs, workspace/GUI ownership, approval receipts, action outcomes, and a replayable event journal. Inject selected context through instruction files/prompts or Chitti memory tools. Provider-generated memory can assist recall, but it should not be the sole source for authorization, schedules, credentials, or authoritative application state. This separation follows from the provider-specific stores, delayed Codex generation, and session/config distinctions above; it is a design recommendation, not an additional provider feature. [Codex memory behavior, undated][memories]; [Claude feature loading][cfeatures].

## 7. Minimal common contract and mappings

Proposal: implement one server API with provider adapters, native payload retention, and capability flags. Initially support Codex through a version-pinned local stdio app-server and Claude through a pinned SDK with documented API authentication. Retain the existing installed CUA path; require a real app-server trace before advertising its finer approval/live-view capabilities. [Codex protocol, snapshot 2026-10-23][common]; [Claude SDK, undated][ctypes].

Map the contract below as follows:

- Thread methods map to Codex `thread/start,resume,fork`; Claude uses a stored Chitti thread record plus `query()`, explicit `resume`, and `forkSession`. Claude's native session may only be known once initialization occurs; Chitti's logical thread ID can exist first. [Codex methods, snapshot 2026-10-23][common]; [Claude sessions, undated][csessions].
- `sendTurn` maps to Codex `turn/start` or a queued Claude `SDKUserMessage`. Chitti assigns a logical turn ID and correlates Claude user-message UUID/result receipts. `steer` is capability-gated: Codex has `turn/steer(expectedTurnId)`; Claude input priorities/streaming have different semantics and must not be advertised as identical. [Codex steering, snapshot 2026-10-23][steer]; [Claude input/control types, undated][ctypes].
- `interrupt` maps to Codex `turn/interrupt` or streaming Claude `Query.interrupt()`. `respondApproval` resolves the stored Codex RPC or Claude callback promise; `respondTool` answers a dynamic-tool RPC or a Chitti-managed tool handler. Logical approval IDs must retain provider/native request identity. [Codex server requests, snapshot 2026-10-23][requests]; [Claude permissions/controls, undated][ctypes].
- `onEvent` normalizes lifecycle, item, delta, approval, tool, usage, account, and error events. Store the original payload in `native` to preserve provider fields and future variants. Account-wide events need not have a thread ID. `getAccount` combines provider account and quota reads. `close` releases the adapter; it must not delete conversation history. These are proposed semantics over the documented events, not identically named provider APIs. [Codex notifications, snapshot 2026-10-23][notifications]; [Claude message/control union, undated][ctypes].

Unverified before implementation: exact installed-version parity, CUA item granularity and approval routing, independent browser target isolation, same-window live capture, and Max eligibility. No Mac runtime test, concurrency benchmark, or second-CDP attachment was performed. Do not expose a native pause capability; Chitti's takeover flow is interrupt plus a later new turn.

<!-- Sources use reference links so every citation retains its exact official URL. -->

[configref]: https://learn.chatgpt.com/docs/config-file/config-reference
[permissionsrc]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/src/protocol/v2/permissions.rs
[itemstart]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/ItemStartedNotification.ts
[itemcomplete]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/ItemCompletedNotification.ts
[patchdelta]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/FileChangeOutputDeltaNotification.ts
[error]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/ErrorNotification.ts
[getaccount]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/GetAccountParams.ts
[refreshparams]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/ChatgptAuthTokensRefreshParams.ts
[refreshresult]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/ChatgptAuthTokensRefreshResponse.ts
[ratereached]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/RateLimitReachedType.ts
[questions]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/ToolRequestUserInputParams.ts
[app]: https://learn.chatgpt.com/docs/app-server
[cli]: https://learn.chatgpt.com/docs/developer-commands
[common]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/src/protocol/common.rs
[threadsrc]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/src/protocol/v2/thread.rs
[turnsrc]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/src/protocol/v2/turn.rs
[item]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/ThreadItem.ts
[notifications]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/ServerNotification.ts
[requests]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/ServerRequest.ts
[start]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/ThreadStartParams.ts
[resume]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/ThreadResumeParams.ts
[fork]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/ThreadForkParams.ts
[turn]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/TurnStartParams.ts
[steer]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/TurnSteerParams.ts
[interrupt]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/TurnInterruptParams.ts
[model]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/Model.ts
[startresult]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/ThreadStartResponse.ts
[reasoning]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/ReasoningSummaryTextDeltaNotification.ts
[cmdapproval]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/CommandExecutionRequestApprovalParams.ts
[cmddecision]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/CommandExecutionApprovalDecision.ts
[patchapproval]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/FileChangeRequestApprovalParams.ts
[permission]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/PermissionsRequestApprovalParams.ts
[grant]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/PermissionsRequestApprovalResponse.ts
[policy]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/AskForApproval.ts
[reviewer]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/ApprovalsReviewer.ts
[elicitation]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/src/protocol/v2/mcp.rs
[dynamic]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/DynamicToolSpec.ts
[dynamicparams]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/DynamicToolCallParams.ts
[dynamicresponse]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/DynamicToolCallResponse.ts
[rateevent]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/AccountRateLimitsUpdatedNotification.ts
[rate]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/RateLimitSnapshot.ts
[ratewindow]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/RateLimitWindow.ts
[rateget]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/GetAccountRateLimitsResponse.ts
[credits]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/CreditsSnapshot.ts
[spend]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/SpendControlLimitSnapshot.ts
[token]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/ThreadTokenUsageUpdatedNotification.ts
[tokenvalue]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/ThreadTokenUsage.ts
[tokenbreakdown]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/TokenUsageBreakdown.ts
[account]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/GetAccountResponse.ts
[accountvalue]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/Account.ts
[login]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/LoginAccountParams.ts
[accountchanged]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/AccountUpdatedNotification.ts
[logincompleted]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/AccountLoginCompletedNotification.ts
[manager]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/core/src/thread_manager.rs
[state]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server/src/thread_state.rs
[host]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server/src/code_mode_host.rs
[browserconfig]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/src/protocol/v2/browser_use_config.rs
[computerconfig]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/src/protocol/v2/computer_use_config.rs
[memoryrpc]: https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/src/protocol/v2/memory.rs
[browser]: https://learn.chatgpt.com/docs/browser
[computer]: https://learn.chatgpt.com/docs/computer-use
[chrome]: https://learn.chatgpt.com/docs/chrome-extension
[mcp]: https://learn.chatgpt.com/docs/extend/mcp
[agents]: https://learn.chatgpt.com/docs/agent-configuration/agents-md
[memories]: https://learn.chatgpt.com/docs/customization/memories
[siwc]: https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server
[siwclimits]: https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations
[claude]: https://code.claude.com/docs/en/agent-sdk/overview
[ctypes]: https://code.claude.com/docs/en/agent-sdk/typescript
[csessions]: https://code.claude.com/docs/en/agent-sdk/sessions
[cstream]: https://code.claude.com/docs/en/agent-sdk/streaming-output
[cinput]: https://code.claude.com/docs/en/agent-sdk/streaming-input
[cpermissions]: https://code.claude.com/docs/en/agent-sdk/permissions
[capproval]: https://code.claude.com/docs/en/agent-sdk/user-input
[chooks]: https://code.claude.com/docs/en/agent-sdk/hooks
[cmcp]: https://code.claude.com/docs/en/agent-sdk/mcp
[csub]: https://code.claude.com/docs/en/agent-sdk/subagents
[cquick]: https://code.claude.com/docs/en/agent-sdk/quickstart
[cauth]: https://code.claude.com/docs/en/authentication
[clegal]: https://code.claude.com/docs/en/legal-and-compliance
[cmemory]: https://code.claude.com/docs/en/memory
[cfeatures]: https://code.claude.com/docs/en/agent-sdk/claude-code-features
[ccost]: https://code.claude.com/docs/en/agent-sdk/cost-tracking

The types below are Chitti's proposed contract, not quoted provider types. `policy` and `browserTarget` are host-owned selections; unsupported target enforcement must be reported as a capability failure. Capability flags describe verified adapter behavior. Provider effort strings remain provider-specific. Mappings and evidence are above.

```ts
type Provider = "codex" | "claude";
type ThreadId = string; type TurnId = string;
type ToolSpec = { name: string; description: string; inputSchema: unknown };
type Caps = { steer: boolean; dynamicTools: boolean; browserTarget: boolean;
              liveView: boolean; nativePause: false };
type ThreadOptions = {
  cwd: string; model: string; effort?: string; instructions?: string;
  policy: string; browserTarget?: string; tools?: readonly ToolSpec[];
};
type TurnInput = { text: string; model?: string; effort?: string; clientMessageId: string };
type ApprovalReply =
  | { kind: "codex"; result: unknown }
  | { kind: "claude"; behavior: "allow" | "deny";
      updatedInput?: Record<string, unknown>; message?: string };
type EventBody =
  | { type: "thread"; state: "ready" | "closed"; nativeId?: string }
  | { type: "turn"; state: "started" | "completed" | "interrupted" | "failed" }
  | { type: "item"; stage: "started" | "completed"; itemId: string; kind: string }
  | { type: "delta"; itemId: string; channel: string; text: string }
  | { type: "approval"; requestId: string; kind: string; payload: unknown }
  | { type: "approvalResolved"; requestId: string }
  | { type: "tool"; requestId: string; name: string; input: unknown }
  | { type: "usage" | "rateLimit" | "account"; value: unknown }
  | { type: "error"; message: string; retryable?: boolean };
type DriverEvent = EventBody & {
  provider: Provider; threadId?: ThreadId; turnId?: TurnId;
  seq: number; at: string; native: unknown;
};
interface Driver {
  readonly provider: Provider;
  readonly capabilities: Caps;
  startThread(options: ThreadOptions): Promise<ThreadId>;
  resumeThread(id: ThreadId): Promise<void>;
  forkThread(id: ThreadId, overrides?: Partial<ThreadOptions>): Promise<ThreadId>;
  sendTurn(id: ThreadId, input: TurnInput): Promise<TurnId>;
  steer(id: ThreadId, turn: TurnId, text: string): Promise<void>;
  interrupt(id: ThreadId, turn: TurnId): Promise<void>;
  respondApproval(requestId: string, reply: ApprovalReply): Promise<void>;
  respondTool(requestId: string, result: unknown): Promise<void>;
  getAccount(): Promise<unknown>;
  onEvent(listener: (event: DriverEvent) => void): () => void;
  close(): Promise<void>;
}
```


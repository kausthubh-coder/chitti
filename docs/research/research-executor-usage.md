# Chitti design facts: Executor, usage, webhooks and parallel computer use

Research date: **2026-10-24**. Chitti can build its own Executor UI and record its own Codex token usage. Exact personal attribution of a shared account's quota consumption and unrestricted parallel GUI control are not established.

## Evidence and scope

All linked documents were accessed on 2026-10-24. Where a publication date is unavailable, that access date is the date of verification, not a claimed publication date.

- Executor source is pinned to [7957647, committed 2026-10-23](https://github.com/UsefulSoftwareCo/executor/commit/7957647c53d0f0fb24572d6467859b45c182f3a7). Its [MIT license](https://github.com/UsefulSoftwareCo/executor/blob/7957647c53d0f0fb24572d6467859b45c182f3a7/LICENSE) permits a custom host/UI, subject to the license notice requirements.
- T3 was inspected read-only with `git grep` and `git show` in `C:\Users\kaust\OneDrive\Documents\dev\sandbox\t3code-audit\src`. HEAD is [f87dd14, committed 2026-10-14](https://github.com/pingdotgg/t3code/blob/f87dd14dafdeecd962f7da24da79324842983e00/apps/server/src/provider/CodexProvider.ts). These are facts about that checkout, not proof that the Mac's installed T3 has the same revision.
- Codex source is pinned to [970111f, committed 2026-10-23](https://github.com/openai/codex/commit/970111f6cb62cc02fe36a82ea7d71b37a2889c97).
- No Mac login, live Executor request, live T3 database query, webhook delivery or concurrent GUI test was performed. The tailnet identifier `taile36082` and existing `cloudflared` are user-supplied context. The Mac's exact hostname, tunnel routes, domain ownership, installed plugin versions and account identity remain unverified.

## A. Executor underneath Chitti's own UI

### HTTP API, SDK and CLI

**Yes. Executor exposes a typed HTTP API independently of MCP.** The self-host server mounts it at `/api`, mounts Better Auth at `/api/auth/*`, MCP at `/mcp`, and Swagger at `/docs`. Definitions use Effect HttpApi, with plugin API groups added by the host. This is an HTTP management/execution API, not an inferred collection of MCP tool names. See the [self-host server](https://github.com/UsefulSoftwareCo/executor/blob/7957647c53d0f0fb24572d6467859b45c182f3a7/apps/host-selfhost/src/serve.ts), [app composition](https://github.com/UsefulSoftwareCo/executor/blob/7957647c53d0f0fb24572d6467859b45c182f3a7/apps/host-selfhost/src/app.ts), and [core API definition](https://github.com/UsefulSoftwareCo/executor/blob/7957647c53d0f0fb24572d6467859b45c182f3a7/packages/core/api/src/api.ts).

Paths below include the self-host `/api` prefix.

| Chitti need | Verified interface | Qualification |
| --- | --- | --- |
| List configured apps/integrations | `GET /api/integrations`; `GET /api/integrations/:slug`; `POST /api/integrations/detect` | "Integration" is the catalog identity. Do not assume an independent universal `/apps` endpoint. |
| Add/configure integrations | Plugin routes, including `POST /api/openapi/specs`, `POST /api/mcp/servers`, `POST /api/graphql/integrations` | Payloads and configuration routes differ by plugin. |
| List credential providers | `GET /api/providers`; `GET /api/providers/:key/items` | Providers here mean credential backends, such as the writable store or 1Password, not AI model providers. |
| List connected accounts | `GET /api/connections?integration=...&owner=...` | A connection is an owner-scoped credential for an integration. Responses include identity labels, OAuth app/scope and health metadata. |
| Create/edit/delete a connection | `POST /api/connections`; `GET/PATCH/DELETE /api/connections/:owner/:integration/:name` | Credential origins can be inline values or a provider-item reference. Delete means disconnecting Executor's stored connection; provider-side OAuth grant revocation is not established by this route. |
| List tools and schemas | `GET /api/tools`; `GET /api/tools/schema?address=...` | List filters include integration, owner, connection and query. Addresses identify the integration/owner/connection/tool. |
| Start OAuth connect | `POST /api/oauth/start` | Returns either `connected` or `redirect` with `authorizationUrl` and `state`. Inputs identify client, clientOwner, connection owner/name, integration and auth template. |
| Finish/cancel OAuth | `POST /api/oauth/complete`, `POST /api/oauth/cancel`; `GET /api/oauth/callback` | Complete exchanges state/code. Callback is the server's popup handler. A custom UI can start the flow and display its result. |
| Manage upstream OAuth apps | `GET/POST /api/oauth/clients`; `POST /api/oauth/clients/register-dynamic`; `DELETE /api/oauth/clients/:slug` with owner payload | Removing the OAuth app does not cascade existing connections; the source says they fail at a later refresh. This is not a general revoke-grant API. |
| Execute code and answer a pause | `POST /api/executions`; `GET /api/executions/:executionId`; `POST /api/executions/:executionId/resume` | Resume accepts `accept`, `decline`, `cancel`, optional content and persistence selection. The GET reads a known paused execution, not historical run details. |
| Manage tool policies | `GET/POST /api/policies`; `PATCH/DELETE /api/policies/:policyId` | Owner-scoped patterns and actions. Organization rules form an outer guardrail. |
| Toolkits | `GET/POST /api/toolkits`, toolkit update/delete, policy and connection-pattern subroutes | Named MCP resources at `/mcp/toolkits/<slug>` restrict the tools/connections presented and executed in that session. |

Route evidence: [integrations](https://github.com/UsefulSoftwareCo/executor/blob/7957647c53d0f0fb24572d6467859b45c182f3a7/packages/core/api/src/integrations/api.ts), [OpenAPI plugin](https://github.com/UsefulSoftwareCo/executor/blob/7957647c53d0f0fb24572d6467859b45c182f3a7/packages/plugins/openapi/src/api/group.ts), [MCP plugin](https://github.com/UsefulSoftwareCo/executor/blob/7957647c53d0f0fb24572d6467859b45c182f3a7/packages/plugins/mcp/src/api/group.ts), [GraphQL plugin](https://github.com/UsefulSoftwareCo/executor/blob/7957647c53d0f0fb24572d6467859b45c182f3a7/packages/plugins/graphql/src/api/group.ts), [providers](https://github.com/UsefulSoftwareCo/executor/blob/7957647c53d0f0fb24572d6467859b45c182f3a7/packages/core/api/src/providers/api.ts), [connections](https://github.com/UsefulSoftwareCo/executor/blob/7957647c53d0f0fb24572d6467859b45c182f3a7/packages/core/api/src/connections/api.ts), [tools](https://github.com/UsefulSoftwareCo/executor/blob/7957647c53d0f0fb24572d6467859b45c182f3a7/packages/core/api/src/tools/api.ts), [OAuth](https://github.com/UsefulSoftwareCo/executor/blob/7957647c53d0f0fb24572d6467859b45c182f3a7/packages/core/api/src/oauth/api.ts), [executions](https://github.com/UsefulSoftwareCo/executor/blob/7957647c53d0f0fb24572d6467859b45c182f3a7/packages/core/api/src/executions/api.ts), [policies](https://github.com/UsefulSoftwareCo/executor/blob/7957647c53d0f0fb24572d6467859b45c182f3a7/packages/core/api/src/policies/api.ts), [toolkits](https://github.com/UsefulSoftwareCo/executor/blob/7957647c53d0f0fb24572d6467859b45c182f3a7/packages/plugins/toolkits/src/shared.ts).

There is also a TypeScript SDK, `@executor-js/sdk`, with Promise APIs and an Effect entry point for plugin authors. Its current configuration binds an executor to tenant and subject. This SDK constructs an executor; it should not be described as a ready-made remote REST client. The README contains older scope terminology, so use the [current Promise types](https://github.com/UsefulSoftwareCo/executor/blob/7957647c53d0f0fb24572d6467859b45c182f3a7/packages/core/sdk/src/promise-executor.ts) and [HTTP API schemas](https://github.com/UsefulSoftwareCo/executor/blob/7957647c53d0f0fb24572d6467859b45c182f3a7/packages/core/api/src/client.ts) as the contract. The [CLI](https://github.com/UsefulSoftwareCo/executor/blob/7957647c53d0f0fb24572d6467859b45c182f3a7/README.md) supports tool discovery, calling, execute/resume and integration management. Its [server connection code](https://github.com/UsefulSoftwareCo/executor/blob/7957647c53d0f0fb24572d6467859b45c182f3a7/apps/cli/src/server-connection.ts) reads `EXECUTOR_API_KEY` or `EXECUTOR_AUTH_TOKEN` for bearer authentication.

### Pending approvals, audit history and events

**A custom approval UI is possible, but a global approval inbox is not a verified built-in API.**

The route inventory has no general `GET /executions` list or `GET /approvals` list. Chitti should retain execution/session IDs when a call pauses. For MCP browser mode, the host additionally serves:

- `GET /api/mcp-sessions/:sessionId/executions/:executionId`
- `POST /api/mcp-sessions/:sessionId/executions/:executionId/resume`

These belong to the MCP session store. They check the authenticated principal against session ownership. A human signed in as a different bot user cannot be assumed to approve that bot's session through this browser handler. See [session-store routes and ownership](https://github.com/UsefulSoftwareCo/executor/blob/7957647c53d0f0fb24572d6467859b45c182f3a7/packages/hosts/mcp/src/in-memory-session-store.ts) and the [self-host approval adapter](https://github.com/UsefulSoftwareCo/executor/blob/7957647c53d0f0fb24572d6467859b45c182f3a7/apps/host-selfhost/src/mcp/index.ts).

No general audit/run-history retrieval API, outbound event subscription/SSE API, trigger registration API or signed webhook callback setting was found in the examined core/plugin route groups and self-host docs. MCP transport streaming is not an audit-event subscription. This is a bounded source finding, not proof that every future plugin lacks such features. Executor documents [OTLP tracing](https://github.com/UsefulSoftwareCo/executor/blob/7957647c53d0f0fb24572d6467859b45c182f3a7/apps/docs/hosted/tracing.mdx), which is off until configured. Chitti should own its durable job, tool-call, approval and delivery journal, or consume an explicitly configured trace backend.

Do not assume an arbitrary paused HTTP execution survives a restart or moves to another engine. The [execution handler](https://github.com/UsefulSoftwareCo/executor/blob/7957647c53d0f0fb24572d6467859b45c182f3a7/packages/core/api/src/handlers/executions.ts) explicitly distinguishes live engine pauses from durable, single-call artifact approval records. MCP sessions in this self-host path are in process. Design expiry and retry states into Chitti.

### Sending approvals to Chitti

Executor has three MCP elicitation modes, selected using `?elicitation_mode=`:

| Mode | Behavior | Chitti implication |
| --- | --- | --- |
| `native` | Calls MCP `elicitation/create` through the connected client's elicitation handler. | Chitti's MCP client/bridge can show the request in Chitti's UI and return the human's answer. Advertise and implement the required form/URL capabilities. |
| `model` | Returns a paused interaction and allows an MCP `resume` response. This is the default in the inspected code. | Chitti can bridge the pause/resume flow, but this does not enforce independent human approval against a bot that can answer its own resume. |
| `browser` | Returns an Executor approval URL; the human decision is stored through the session-specific browser endpoints. | Built-in URLs point to Executor's console, not a configurable external callback. Replacing the page requires an authenticated adapter and ownership handling. |

Sources: [mode parsing and approval URLs](https://github.com/UsefulSoftwareCo/executor/blob/7957647c53d0f0fb24572d6467859b45c182f3a7/packages/hosts/mcp/src/browser-approval.ts), [native elicitation and resume implementation](https://github.com/UsefulSoftwareCo/executor/blob/7957647c53d0f0fb24572d6467859b45c182f3a7/packages/hosts/mcp/src/tool-server.ts).

For an embedded host, the SDK also accepts `onElicitation(ctx) => Promise<ElicitationResponse>`, globally and per invocation. Chitti can make that callback wait on its own approval queue. **This is an application callback, not a documented remote webhook callback registration.** See [SDK callback types](https://github.com/UsefulSoftwareCo/executor/blob/7957647c53d0f0fb24572d6467859b45c182f3a7/packages/core/sdk/src/promise-executor.ts) and [elicitation requests/responses](https://github.com/UsefulSoftwareCo/executor/blob/7957647c53d0f0fb24572d6467859b45c182f3a7/packages/core/sdk/src/elicitation.ts).

Preserve the complete request, schema, origin and persistence terms. An approval can authorize ongoing access, not merely one call. Do not translate every accept into a permanent grant.

Recommendation: place the native MCP client/approval bridge in Chitti's trusted backend. Codex app-server and Claude SDK support must be checked for the exact versions/configuration used; Executor's support alone does not prove either client automatically presents the interaction in Chitti. An HTTP execution payload also exposes `autoApprove`, intended for the human operator. Do not hand bots unrestricted access to that operator API and then rely on the UI as an approval boundary.

### Authentication and per-bot scope

The **local CLI/desktop daemon** has one bearer token stored under its data directory, normally `~/.executor/server-control/auth.json`. It gates API and MCP together. It does not provide a separate scoped identity per bot. Source: [local auth](https://github.com/UsefulSoftwareCo/executor/blob/7957647c53d0f0fb24572d6467859b45c182f3a7/apps/local/src/auth.ts).

The **self-host server** uses Better Auth:

- Cookie/session authentication for humans, personal API keys for API/MCP, and MCP OAuth discovery/registration/authorization/token flows.
- API key routes are `GET/POST /api/account/api-keys` and `DELETE /api/account/api-keys/:apiKeyId`. The create body contains a name, not a tool-scope declaration.
- Keys act as the user who minted them. Separate key names permit separate revocation, but do not establish different permissions for two keys belonging to the same user.
- The executor binds to the authenticated organization as tenant and authenticated user as subject. Shared organization connections and that user's personal connections are different ownership classes.

Sources: [Better Auth plugins](https://github.com/UsefulSoftwareCo/executor/blob/7957647c53d0f0fb24572d6467859b45c182f3a7/apps/host-selfhost/src/auth/better-auth.ts), [identity resolution](https://github.com/UsefulSoftwareCo/executor/blob/7957647c53d0f0fb24572d6467859b45c182f3a7/apps/host-selfhost/src/auth/identity.ts), [account API](https://github.com/UsefulSoftwareCo/executor/blob/7957647c53d0f0fb24572d6467859b45c182f3a7/packages/core/api/src/account/api.ts), [self-host key provider](https://github.com/UsefulSoftwareCo/executor/blob/7957647c53d0f0fb24572d6467859b45c182f3a7/apps/host-selfhost/src/account/better-auth-account-provider.ts), [scoped executor](https://github.com/UsefulSoftwareCo/executor/blob/7957647c53d0f0fb24572d6467859b45c182f3a7/packages/core/api/src/server/scoped-executor.ts).

**Toolkits are useful restrictions, but a toolkit URL is not proven to be a scope bound to an API key.** Sessions are bound to their exact MCP resource, preventing reuse of a session ID against another resource. However, the self-host authentication code resolves the bearer to a user and does not establish an immutable key-to-toolkit permission. A bot holding that user's raw key may initiate another session against `/mcp` or reach the HTTP API. Sources: [MCP resources](https://github.com/UsefulSoftwareCo/executor/blob/7957647c53d0f0fb24572d6467859b45c182f3a7/packages/hosts/mcp/src/seams.ts), [self-host MCP authentication](https://github.com/UsefulSoftwareCo/executor/blob/7957647c53d0f0fb24572d6467859b45c182f3a7/apps/host-selfhost/src/mcp/auth.ts), [toolkit enforcement](https://github.com/UsefulSoftwareCo/executor/blob/7957647c53d0f0fb24572d6467859b45c182f3a7/packages/plugins/toolkits/src/server.ts).

Design recommendation: give each bot a Chitti identity and narrow Chitti-issued credential. Chitti selects an allowlisted toolkit, enforces tool/account access and owns approval replies. Keep Executor operator credentials server-side. Separate Executor member identities and restrictive organization policy can add isolation, but a per-user policy or suggested endpoint alone is insufficient proof of an unchangeable per-bot boundary. Organization-owned read-only admin keys are described in shared code; the self-host implementation returns no such keys and rejects their creation, so do not plan around that cloud capability.

## B. Codex usage on the friend's shared account

### Live app-server protocol

`account/rateLimits/read` returns an account quota snapshot; `account/rateLimits/updated` sends changes. Each window includes `usedPercent`, nullable `windowDurationMins` and nullable `resetsAt`, the latter in Unix seconds. Primary and secondary are positions, not guaranteed five-hour/weekly meanings. Use returned durations; absence means unknown. The response can contain multiple buckets in `rateLimitsByLimitId`. Merge sparse notifications or refetch instead of erasing fields omitted from an update. See [official app-server documentation, accessed 2026-10-24](https://learn.chatgpt.com/docs/app-server) and the [pinned window type](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/RateLimitWindow.ts).

`thread/tokenUsage/updated` identifies thread and turn, and includes `tokenUsage.total`, `last` and `modelContextWindow`. These carry input, cached input, output, reasoning output and total-token fields. `total` is cumulative; do not sum every cumulative snapshot. Deduplicate notifications and calculate deltas. Cached input is included in input, and reasoning output is included in output, so neither should be added twice. Sources: [notification](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/ThreadTokenUsageUpdatedNotification.ts), [usage structure](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/ThreadTokenUsage.ts), [T3 accounting implementation](https://github.com/pingdotgg/t3code/blob/f87dd14dafdeecd962f7da24da79324842983e00/apps/server/src/provider/CodexTurnTokenUsage.ts).

The current docs additionally expose `account/usage/read` for account token-activity summaries and optional daily buckets. This still does not identify the two humans sharing one login. Availability on the installed app-server must be checked. The pinned source separately confirms the [multi-bucket response](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/GetAccountRateLimitsResponse.ts) and [sparse update contract](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/AccountRateLimitsUpdatedNotification.ts). A guarantee that remote activity immediately pushes a notification into every idle local client was not established; refresh the account snapshot periodically and display its observation time.

### Local rollout logs

The fallback is real: Codex persists `event_msg` records whose payload type is `token_count`. The payload can contain nullable `info` and `rate_limits`. Within info are `total_token_usage`, `last_token_usage` and `model_context_window`. Rollout rate-limit fields use snake case, including `used_percent`, `window_minutes` and `resets_at`, unlike the app-server camel-case fields. See [protocol definitions](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/protocol/src/protocol.rs#L2428) and [persistence policy](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/rollout/src/policy.rs#L127).

Default active history lives under `~/.codex/sessions/**/rollout-*.jsonl`; honor each process's actual `CODEX_HOME`. Archived history is a separate directory, and current source includes compressed rollout support. A simple active JSONL glob should be labeled partial coverage rather than "all historical usage." Sources: [session directories](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/rollout/src/lib.rs), [rollout filenames](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/rollout/src/rollout_file_name.rs), [compression support](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/rollout/src/compression.rs).

Use session metadata and turn context to map native thread IDs, parent/child relationships, model and service tier to Kausthubh/T3/Chitti. Some token-count records only update limits. Repeated records and copied fork history can double-count tokens. T3 already handles these cases in its [rollout reducer](https://github.com/pingdotgg/t3code/blob/f87dd14dafdeecd962f7da24da79324842983e00/apps/server/src/provider/Drivers/codexUsage.ts), though its fork-copy suppression is a heuristic. Prefer live events plus a durable reconciliation ledger; do not treat log parsing as a server billing API.

### What T3 already records and exposes

| Location | Verified behavior in the 2026-10-14 checkout | Can Chitti consume it? |
| --- | --- | --- |
| Codex adapter | Receives both notification types. Live `tokenUsage` is the most recent model response/context meter; completed `turnTokenUsage` is a separately accumulated turn breakdown with availability/scope metadata. | Yes, through stored projections or a deliberate integration. Do not sum context-meter values as the lifetime token total. |
| SQLite | `orchestration_v2_projection_provider_turns` has `thread_id`, `provider_thread_id` and `payload_json`. Serialized provider turns preserve the usage fields. Database is `statev2.sqlite` under the configured state directory. | A read-only reader can parse `payload_json.turnTokenUsage` and join thread/provider identity. These are internal schemas, not a stable public export contract. |
| UI | Chat context meter reads provider-turn `tokenUsage`. Usage page has token/cost views and a Limits view. | Useful human inspection; no UI scraping is needed for an integration. |
| History service | Scans native provider histories, including work outside T3. Codex reader scans the configured shared home's `sessions` directory. | An aggregate may include Chitti/CLI work too. It is not inherently restricted to T3 thread IDs. |
| WebSocket RPC | `server.getUsageSummary` returns date/time-zone buckets, sources and pricing. `server.getConfig` and config subscriptions expose provider status/limits. Thread projection RPC exposes provider records. | Possible using authenticated T3 protocol contracts, but this is an internal integration Chitti must implement/version-pin. |
| Files | `usage-scan-cache-v5.json` preserves parsed usage; `usage-model-rates.json` caches rates. | Possible read-only fallback, with schema/retention constraints. Neither is an account quota time-series export. |
| MCP | Examined orchestrator capabilities and thread-read responses do not expose a dedicated usage-summary or rate-limits tool. Thread-read maps a timeline and run summaries rather than returning raw provider turns. | Do not assume `t3_thread_read` supplies token totals or that model capabilities include quota. |
| Quota persistence | Provider snapshots use in-memory state and publish updates. The examined path does not establish a durable account rate-limit history table. | Collect timestamped snapshots in Chitti if history is needed. |

Evidence: [adapter notifications](https://github.com/pingdotgg/t3code/blob/f87dd14dafdeecd962f7da24da79324842983e00/apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts#L4341), [completed-turn accumulator](https://github.com/pingdotgg/t3code/blob/f87dd14dafdeecd962f7da24da79324842983e00/apps/server/src/provider/CodexTurnTokenUsage.ts), [projection persistence](https://github.com/pingdotgg/t3code/blob/f87dd14dafdeecd962f7da24da79324842983e00/apps/server/src/orchestration-v2/ProjectionStore.ts#L2294), [SQLite schema](https://github.com/pingdotgg/t3code/blob/f87dd14dafdeecd962f7da24da79324842983e00/apps/server/src/persistence/Migrations/055_OrchestrationV2.ts#L164), [state paths](https://github.com/pingdotgg/t3code/blob/f87dd14dafdeecd962f7da24da79324842983e00/apps/server/src/config.ts#L134), [context meter selection](https://github.com/pingdotgg/t3code/blob/f87dd14dafdeecd962f7da24da79324842983e00/apps/web/src/lib/contextWindow.ts), [Usage page](https://github.com/pingdotgg/t3code/blob/f87dd14dafdeecd962f7da24da79324842983e00/apps/web/src/components/usage/UsagePage.tsx), [history service](https://github.com/pingdotgg/t3code/blob/f87dd14dafdeecd962f7da24da79324842983e00/apps/server/src/usage/UsageService.ts), [cache format](https://github.com/pingdotgg/t3code/blob/f87dd14dafdeecd962f7da24da79324842983e00/apps/server/src/usage/usageScanCache.ts), [WebSocket handlers](https://github.com/pingdotgg/t3code/blob/f87dd14dafdeecd962f7da24da79324842983e00/apps/server/src/ws.ts#L2444), [RPC contract](https://github.com/pingdotgg/t3code/blob/f87dd14dafdeecd962f7da24da79324842983e00/packages/contracts/src/rpc.ts), [usage contract](https://github.com/pingdotgg/t3code/blob/f87dd14dafdeecd962f7da24da79324842983e00/packages/contracts/src/usage.ts), [MCP service](https://github.com/pingdotgg/t3code/blob/f87dd14dafdeecd962f7da24da79324842983e00/apps/server/src/mcp/OrchestratorMcpService.ts#L2482), [provider snapshot state](https://github.com/pingdotgg/t3code/blob/f87dd14dafdeecd962f7da24da79324842983e00/packages/provider-core/src/server/managedProvider.ts).

T3's Codex provider explicitly calls `account/rateLimits/read` during its usage probe. Its mapper handles primary/secondary windows and avoids replacing the main Codex allowance with model-specific buckets. It contains fallback duration assumptions; Chitti should retain the raw source and mark inferred durations. Sources: [provider probe](https://github.com/pingdotgg/t3code/blob/f87dd14dafdeecd962f7da24da79324842983e00/apps/server/src/provider/CodexProvider.ts#L505), [quota mapper](https://github.com/pingdotgg/t3code/blob/f87dd14dafdeecd962f7da24da79324842983e00/apps/server/src/provider/codexUsageLimits.ts).

No installed-Mac database path was verified. Derive it from the actual configured T3 base/state directory; do not assume it is `~/.t3/state.sqlite`. Read SQLite through a read-only connection or consistent backup that accounts for WAL, and never write T3's internal tables.

### The friend's consumption and "Kausthubh's share"

**Yes, if both people authenticate as the same ChatGPT account and allowance bucket, the friend's Codex usage elsewhere affects the same reported windows.** The meter belongs to the signed-in account, not the Mac or thread. This is not a statement that every member of a multi-seat plan shares one personal quota. Official [pricing, accessed 2026-10-24](https://learn.chatgpt.com/docs/pricing) says local messages and cloud chats share the allowance and that model/task/speed can affect consumption. It does not publish a universal tokens-to-quota conversion.

Keep three distinct measures:

1. **Observed Kausthubh tokens:** sum deduplicated usage for his registered T3 and Chitti native thread IDs, including child sessions once. Break down by model, service tier, input/cache/output and time. Label partial/unavailable turns. A copied/resumed history is not new consumption.
2. **Shared account quota:** timestamp the bucket's actual primary/secondary percentages, durations and reset times. Several local clients observing the same account do not create several independent quota meters.
3. **Estimated attributable quota:** percentage-point changes during intervals known to contain only his activity can be attributed approximately to him, subject to reporting delay and resets. During overlap with the friend, mark attribution unknown unless additional usage evidence or a calibrated model exists.

Do not divide his token count by a guessed fixed plan token capacity. If both people's relevant token records are available, `his_tokens / all_observed_tokens` is a token share, not an exact quota share. A model/speed-weighted token ratio multiplied by a within-window quota increase can be presented as an estimate, with the weighting and missing coverage disclosed. If the friend's records are absent, account percentage changes alone cannot identify his share.

Reset boundaries, sparse updates, rounding and different quota buckets invalidate a naive `endPercent - startPercent` calculation. Store each reset epoch separately and preserve decreases rather than converting every decrease into usage. T3's API-equivalent dollar estimates are also not the amount paid for the shared subscription.

Recommended Chitti ledger key: account identity + bucket + native thread + native turn/event identity, with owner, client, model, speed, timestamps and provenance. Use T3 projections or rollout logs as reconciliation sources, not extra additive sources for the same calls.

## C. Public webhooks into the Mac's tailnet-only app

### Options and limits

| Option | Facts and constraints | Fit for Chitti |
| --- | --- | --- |
| Tailscale Funnel | Public TLS endpoint on the node's `*.ts.net` name. Public ports are 443, 8443 or 10000. Non-configurable bandwidth limits; no numeric bandwidth guarantee found. Requires supported Tailscale version, MagicDNS, HTTPS and Funnel policy permission. | Convenient for a small webhook-only listener. Does not require a custom domain. Exact Mac client compatibility must be checked. |
| Funnel path routing | `--set-path` creates path mounts. Serve/Funnel exposure is configured for the listener port: switching that port to Funnel makes it public. | A path mount is not proof that other mounts on that same port remain private. Put the webhook receiver on a separate listener or enforce an explicit route allowlist. |
| Existing Cloudflare Tunnel | Maps a public hostname to a local service using outbound `cloudflared` connections. Ingress can match hostname/path; final catch-all should reject unmatched requests. | Best direct starting point because the connector already runs. Domain/hostname control and tunnel configuration remain to be checked. |
| Worker, optionally Queue, then tunnel | Worker authenticates each provider, rejects invalid requests, durably enqueues accepted events and forwards through a protected tunnel hostname. Queues has at-least-once delivery. | Best when early verification and delivery through Mac outages matter. Requires extra code/configuration and configured retries, retention and dead-letter handling. |

Sources and dates: [Funnel requirements, validated 2026-01-20](https://tailscale.com/docs/features/tailscale-funnel), [Funnel CLI and path flag, accessed 2026-10-24](https://tailscale.com/docs/reference/tailscale-cli/funnel), [Tunnel overview, updated 2026-09-11](https://developers.cloudflare.com/tunnel/), [ingress configuration, updated 2026-10-22](https://developers.cloudflare.com/tunnel/features/locally-managed-tunnels/configuration-file/), [Queues API, updated 2026-07-06](https://developers.cloudflare.com/queues/configuration/javascript-apis/), [Queue delivery guarantees, updated 2026-04-21](https://developers.cloudflare.com/queues/reference/delivery-guarantees/).

The Funnel documentation has inconsistent macOS wording: one requirement says open-source variants, while a later paragraph says App Store/Standalone variants can share ports and limits file sharing separately. Do not resolve this by guessing. Verify the installed Mac variant and a port-only Funnel test before selecting it.

### Recommendation

**Use the existing Cloudflare Tunnel for a dedicated webhook receiver, with a verifying Worker and durable Queue for reliable intake.** Keep Chitti's UI, Executor management and bot-control APIs accessible through the tailnet. Only the webhook ingress should be public.

Proposed flow:

`provider -> public Worker -> validated durable Queue -> consumer -> Access-protected tunnel hostname -> loopback webhook receiver -> Chitti job queue`

This is an architecture recommendation, not a deployed configuration. The consumer acknowledges its Queue message only after Chitti durably accepts it. Retry failures and send exhausted messages to a dead-letter queue. If outage requirements exceed configured retention/retry limits, choose longer-lived storage or a Mac pull consumer instead.

Protect the origin hostname with a Service Auth policy and service token held only by the Worker. Cloudflare documents the `CF-Access-Client-Id` and `CF-Access-Client-Secret` headers. This prevents an attacker bypassing the Worker by calling the tunnel hostname directly. Chitti should also authenticate the internal handoff. See [Access service tokens, accessed 2026-10-24](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/).

Provider-specific verification:

- **GitHub:** verify HMAC-SHA256 over the original body bytes using `X-Hub-Signature-256`, with constant-time comparison. Deduplicate delivery IDs, restrict event/repository types and enqueue before replying. [Official signature guide, accessed 2026-10-24](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries).
- **Gmail:** Gmail publishes to a Google Cloud Pub/Sub topic; authenticated Pub/Sub push sends a Google-signed JWT. Verify signature, expiry, audience, expected service-account email and `email_verified`. It is not GitHub-style body HMAC. [Pub/Sub authentication, accessed 2026-10-24](https://docs.cloud.google.com/pubsub/docs/authenticate-push-subscriptions).
- **Gmail watch lifecycle:** grant the documented Gmail publisher access to the topic, renew `users.watch` at least every seven days, preferably daily, and process mailbox changes using the supplied history ID. Push notifications are change notices, not complete email contents. [Gmail push guide, updated 2026-09-15](https://developers.google.com/workspace/gmail/api/guides/push).
- **Executor triggers:** a built-in trigger/callback API or signing scheme was not established in section A. If Chitti adds an Executor adapter, define its own authenticated event envelope and replay protection. An adapter on the same Mac can deliver locally without any public webhook endpoint.

Use separate provider paths and secrets, payload size/rate limits, an event allowlist, delivery deduplication and sanitized logs. Treat webhook text as untrusted task input, not authorization to execute commands. Signature verification proves sender/integrity, not permission for every requested action. Pub/Sub can also use a pull subscription from the Mac, which avoids public Gmail ingress entirely.

## D. Parallel computer use on one Mac

**Multiple Codex agents can work in parallel on macOS, but simultaneous control of the same native app is explicitly discouraged.** OpenAI's [2026-04-16 announcement](https://openai.com/index/codex-for-almost-everything/) describes background computer use with its own cursor and parallel agents while the person works in other apps. This supports a separate agent cursor/background interaction model; it is not a guarantee that every system dialog, application or fallback action never affects foreground state.

The current [computer-use guide, accessed 2026-10-24](https://learn.chatgpt.com/docs/computer-use) asks for the exact app/window/flow and requires macOS Screen Recording and Accessibility permissions. Its [practical guide, accessed 2026-10-24](https://learn.chatgpt.com/use-cases/use-your-computer-with-codex) states: "Do not run two Computer Use tasks against the same app at the same time." It explains that competing tasks can change the current window or state.

App/window targeting is an interaction target, not documented process, account or filesystem isolation. Different windows of one native app are not established safe parallel lanes.

The [browser extension documentation, accessed 2026-10-24](https://learn.chatgpt.com/docs/chrome-extension) supports signed-in browser profiles, existing tabs and browser control. It does not publish a maximum parallel-session count or promise arbitrary multi-client account isolation.

The official installed Chrome bundle also documents tab claiming: a session claims the exact currently observed tab, and reused numeric IDs must be checked against title/URL. This is evidence of tab-level session ownership, not evidence of separate cookies/accounts. Source inspected 2026-10-24: [bundled tab-claiming instructions](C:/Users/kaust/.codex/plugins/cache/openai-bundled/chrome/26.1016.61520/docs/tab-claiming-chrome.md). A public URL for that exact bundled document was not found. The local computer-use skill is Windows-specific, so it was not used as evidence of macOS internals.

### Recommended host locking

These locks are Chitti design recommendations, not a claimed OpenAI host API contract.

| Resource | Lock Chitti should hold | Why |
| --- | --- | --- |
| Native background computer use | Exclusive lease keyed by Mac host + native app/bundle identity | Matches the documented same-app restriction, even when tasks target different windows. |
| Native window | Track target/window identity inside the app lease | Helps detect focus/navigation changes; do not replace the app lock with only a window lock. |
| Chrome through extension/structured tab control | Exclusive lease per browser/extension instance + profile + tab, with tab claiming where supported | Prevents two bots steering the same tab. Parallel separate tabs are conditional on the host's real ownership behavior. |
| Shared website/account workflow | Additional exclusive lease per browser profile + origin + account for mutations or stateful flows | Tabs share cookies/session state; login/logout, workspace selection, drafts and the same remote object can conflict. Separate windows do not isolate them. |
| Chrome via native computer-use fallback | Exclusive Chrome app lease covering all participating jobs | Native UI actions can affect menus, active window and tabs. Coordinate this with extension jobs too. |
| Global/system dialogs, authentication prompts, human takeover | Escalate to a host-level exclusive lease or pause competing jobs | These actions can escape a tab/window's state. |

Hold leases across the workflow segment that depends on state, not just one click. Include owner/job IDs, heartbeat/expiry, cancellation and a clear human-takeover path. Acquire multiple resource locks in a stable order. Distinct browser profiles can separate browser sessions, but two profiles signed into the same remote account can still race on remote state.

Unverified: the exact number of simultaneous Mac background sessions, the Mac's installed plugin lock implementation, cross-process behavior between T3 and Chitti, and whether a bare Codex app-server or Claude SDK process can use this desktop plugin without an app-owned session/bridge. Desktop product availability does not establish support for arbitrary external harnesses. Test those paths before promising them; until then, serialize each app and enable tab-level concurrency only after validation.

## Research disposition

**ISSUES**

1. Chitti can use Executor's HTTP API and SDK for its own UI.
2. Native elicitation can feed Chitti approvals; a global approval list/callback service was not found.
3. Personal Executor keys identify users, with no verified immutable per-key bot scope.
4. Codex exposes account quota windows and per-thread usage; rollout logs provide reconciliation.
5. T3 stores turn usage and shows limits, but its aggregate includes non-T3 local sessions.
6. Kausthubh's observed tokens are countable; his share of shared quota remains estimated or unknown.
7. Prefer verified Worker intake plus Queue and the existing tunnel, with the UI kept on the tailnet.
8. Lock native apps exclusively; validate Chrome tab concurrency and lock shared account workflows.


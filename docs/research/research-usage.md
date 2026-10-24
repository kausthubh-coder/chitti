# Usage-page research

Research date: 2026-10-24. Local inspection: Windows laptop `kaust-pc` only. No credentials were opened, no authenticated usage requests were sent, no agents were launched, and no settings were changed. This report is the only file written.

## Findings that affect the design

Vendor-reported percentages and reset times are available for both products. Codex has an explicit app-server read method and notifications. Claude has documented status-line fields and official SDK limit events; its direct subscription-usage HTTP endpoint is an internal implementation detail, not a documented third-party API contract.

Quota belongs to the signed-in account, not the computer or thread. Show each machine's account connection beside its locally observed threads. If both machines use Kausthubh's Claude Max account, they share its allowance. The friend's Codex account on the Mac and Kausthubh's account on Windows must remain separate. These account assignments come from the task, not verified logins. A historical session's plan label does not establish the currently signed-in identity.

Thread token usage can be attributed locally. Exact thread or machine shares of a subscription quota cannot be derived from tokens without a vendor conversion rule. Do not label a local token total as “20% of your Max plan” or subtract observed thread tokens from an invented allowance.

## Source dates and evidence quality

All documentation below was accessed on 2026-10-24. Undated live pages have an access date, not an invented publication date. Source revisions were resolved through GitHub's commit API:

- OpenAI Codex: [`970111f6cb62cc02fe36a82ea7d71b37a2889c97`](https://github.com/openai/codex/commit/970111f6cb62cc02fe36a82ea7d71b37a2889c97), committed 2026-10-23 18:50:54 UTC. Source links below pin this revision. This is upstream source, not proof that the installed executable has every current field.
- Anthropic Python Agent SDK: [`0e89b298e771259378a6cd3734e00d323dff5703`](https://github.com/anthropics/claude-agent-sdk-python/commit/0e89b298e771259378a6cd3734e00d323dff5703), committed 2026-10-24 00:24:09 UTC.
- Anthropic Claude Code repository: [`318b7e6ac4e726e88a4ad326214866a93c373b1b`](https://github.com/anthropics/claude-code/commit/318b7e6ac4e726e88a4ad326214866a93c373b1b), committed 2026-10-24 02:18:57 UTC.
- Historical official Claude Code npm package `2.0.76`: published 2025-12-22 23:56:39 UTC, from the npm registry's version timestamp. Its distributed `package/cli.js` was read in memory from the [official package tarball](https://registry.npmjs.org/@anthropic-ai/claude-code/-/claude-code-2.0.76.tgz). Historical implementation evidence is explicitly identified below.
- Installed package manifests on this laptop report Claude Code `2.1.288` and Codex `0.163.0`. No inference that these equal upstream `main`.

## A1. Claude Code

### What `/usage` shows

For subscribers, the current documentation describes plan-usage bars, activity statistics, a session block, and a usage breakdown. The session block includes token categories by model, estimated cost, API/wall duration, and code-change counts. Cost is computed locally and is not the Max subscription bill. Attribution to skills, subagents, plugins and MCP servers is approximate, calculated from this machine's history. [Official costs documentation, accessed 2026-10-24](https://code.claude.com/docs/en/costs#using-the-usage-command).

The plan bars show session/weekly utilization and their reset times. An Anthropic collaborator explicitly confirmed on **2026-08-17** that `/usage` displays a reset time under each session and weekly bar. [Maintainer response in the official repository](https://github.com/anthropics/claude-code/issues/78385). Exact display formatting depends on version and locale.

Max has a five-hour session limit and weekly limits shared across Claude apps and Claude Code. The current help page additionally names a separate weekly Fable limit. Preserve model-scoped limits returned for the account instead of hard-coding an older Sonnet/Opus-only set. It also documents warnings and possible continued use through usage credits. [Official Pro/Max help, displayed “Updated today” on 2026-10-24](https://support.claude.com/en/articles/11145838-use-claude-code-with-your-pro-or-max-plan).

### Where the plan bars come from

Historical first-party implementation evidence establishes:

```text
GET https://api.anthropic.com/api/oauth/usage
Authorization: Bearer <Claude Code subscription OAuth access token>
anthropic-beta: oauth-2025-04-20
```

In official npm package `2.0.76`, function `IN0()` makes a GET to the configured API base plus `/api/oauth/usage`; `aY()` builds the OAuth bearer and beta headers. The request also supplies JSON content type and the CLI user agent. The rendering function consumes `utilization` and `resets_at`. The base URL and beta constant were checked in that same [official distributed package, published 2025-12-22](https://registry.npmjs.org/@anthropic-ai/claude-code/-/claude-code-2.0.76.tgz).

The installed `2.1.288` native executable still contains the literal `/api/oauth/usage` path and beta-header marker. This confirms their presence in the shipped artifact, **not** that a live request currently succeeds, what scopes it requires, or the complete current HTTP response schema. No credential was read or request attempted. In particular, do not assume historical HTTP response timestamp encoding is the same as status-line Unix seconds.

No public, documented personal Max REST endpoint or third-party authorization contract was established by this research. Therefore distinguish “first-party internal endpoint” from “official integration API.” The supported data outputs below avoid borrowing credentials. Complete current model-specific quota retrieval remains an integration gap unless exposed by the installed CLI/SDK or confirmed through a supported vendor mechanism.

The official costs page says `/usage` can fall back to a recently fetched snapshot and label it last-known when its request fails. Therefore even the native bars may be cached. Usage-endpoint throttling is distinct from exhausting the work allowance. [Official costs documentation](https://code.claude.com/docs/en/costs#when-the-usage-request-fails).

### Status-line JSON: yes, quota fields exist

The documented command receives session JSON on stdin. Exact paths are:

```text
rate_limits.five_hour.used_percentage
rate_limits.five_hour.resets_at
rate_limits.seven_day.used_percentage
rate_limits.seven_day.resets_at
```

These are vendor-reported percentages and Unix epoch reset seconds. They appear after the first API response for eligible subscription sessions. Windows may be independently absent and expired windows are dropped. An absent field means unavailable, not zero. The documented subscription fields cover five-hour and general weekly windows; they do not establish a complete model-specific weekly inventory. [Official status-line reference, accessed 2026-10-24](https://code.claude.com/docs/en/statusline#available-data).

A future local collector could forward only this quota object plus observation time, machine ID and session ID to the app. That would require configuring the status-line command; this research did not do so. Interactive status-line support does not prove the same command runs for headless SDK threads.

### CLI output, SDK events and hooks

The CLI documents print mode with JSON/stream-JSON output. There is no documented standalone `claude usage --json` quota-read command in the inspected reference. `claude auth status` reports authentication, not quota. [Official CLI reference, accessed 2026-10-24](https://code.claude.com/docs/en/cli-reference).

The official SDK does expose a machine-readable limit event. The wire event is `rate_limit_event`, with `rate_limit_info` containing `status` and optional `resetsAt`, `rateLimitType`, `utilization`, `overageStatus`, `overageResetsAt`, and `overageDisabledReason`. The Python parser maps these to snake_case attributes. [Official SDK parser, pinned 2026-10-24 source](https://github.com/anthropics/claude-agent-sdk-python/blob/0e89b298e771259378a6cd3734e00d323dff5703/src/claude_agent_sdk/_internal/message_parser.py#L356).

The SDK types distinguish `allowed`, `allowed_warning`, and `rejected`; utilization is an optional fraction in the range 0 to 1. They explicitly describe using these events to warn before a hard limit. This is a limit-state event, not a guaranteed simultaneous read of every quota window. The SDK also returns result usage and cost. [Official SDK types, pinned 2026-10-24 source](https://github.com/anthropics/claude-agent-sdk-python/blob/0e89b298e771259378a6cd3734e00d323dff5703/src/claude_agent_sdk/types.py#L1752).

Do not require utilization to be populated on every allowed event, or treat lack of an event as zero usage. Confirm actual stream behavior with the deployed CLI version before choosing it as the only dashboard collector. No headless query was run here.

The documented `StopFailure` hook can match `rate_limit` and report error details and a transcript path. It fires after the turn fails, so it is useful for failure state, not advance percentage warnings. No dedicated pre-limit quota hook was found in the inspected hook reference. [Official hooks reference, accessed 2026-10-24](https://code.claude.com/docs/en/hooks#stopfailure).

### Local records, statistics and community tools

Claude transcripts are nested under `~/.claude/projects/<encoded-project>/<session>.jsonl`, including subagent records where present. Response usage fields can provide observed input/output/cache tokens. They do not provide the account's full plan allowance or usage from other devices and Claude web.

Historical official package `2.0.76` implements `stats-cache.json` with fields including `version`, `lastComputedDate`, `dailyActivity`, `dailyModelTokens`, `modelUsage`, `totalSessions`, `totalMessages`, `longestSession`, `firstSessionDate`, and `hourCounts`. These are locally computed activity aggregates, not a subscription quota ledger. This historical cache was **absent on this laptop** at inspection. [Official package source](https://registry.npmjs.org/@anthropic-ai/claude-code/-/claude-code-2.0.76.tgz).

The documented `~/.claude/usage-data/report.html` is an `/insights` analysis artifact, not a quota source. OpenTelemetry can export token/cost/session metrics for future per-machine attribution, but those counters are distinct from subscription percent remaining. [Official monitoring documentation](https://code.claude.com/docs/en/monitoring-usage).

Community tool **ccusage** reads local agent records and aggregates token usage and calculated cost. Its local token counters can originate in vendor responses; its cost, burn-rate and limit projections are computed. A JSONL-based five-hour block estimate is not the server's actual quota window or weekly remaining allowance. [Tool author's documentation, accessed 2026-10-24](https://ccusage.com/guide/). No community package was installed or run.

## A2. Codex

### App-server: preferred live quota integration

Read with `account/rateLimits/read`; subscribe to `account/rateLimits/updated`. The public wire format uses **camelCase**. A snapshot has primary/secondary windows, each with `usedPercent`, `windowDurationMins`, and `resetsAt`. Reset timestamps use Unix seconds. [Official app-server documentation, accessed 2026-10-24](https://learn.chatgpt.com/docs/app-server#6-rate-limits-chatgpt).

Exact generated source declaration:

```typescript
export type RateLimitWindow = { usedPercent: number, windowDurationMins: number | null, resetsAt: number | null, };
```

[OpenAI source, pinned 2026-10-23 revision](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/RateLimitWindow.ts).

The snapshot also carries `limitId`, `limitName`, `primary`, `secondary`, `credits`, `planType`, and additional optional metadata. [Snapshot schema](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/RateLimitSnapshot.ts). The full read supports `rateLimitsByLimitId` and account-bound metadata; use the bucket map where available rather than losing extra buckets. `ordinaryUsageAllowed` is nullable and should not be inferred from reset timestamps. [Read-response schema](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/GetAccountRateLimitsResponse.ts).

Notifications are sparse updates. Merge available values into the latest read or refetch; missing nullable account metadata does not clear a known value. Scope caches to account identity and invalidate them on account changes. [Notification schema](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/AccountRateLimitsUpdatedNotification.ts).

The read requires Codex account authentication; the implementation rejects auth that does not use the Codex backend. Let the machine's app-server own sign-in and credentials. An API key's API billing/limits are a separate case. [Account processor implementation](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server/src/request_processors/account_processor.rs#L1150).

Data originates in service responses, not a local token-to-quota formula. Codex also parses response headers and service `codex.rate_limits` events into snapshots. [OpenAI rate-limit parser](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/codex-api/src/rate_limits.rs).

### Per-thread usage and `codex exec --json`

Use `thread/tokenUsage/updated` for live thread attribution. Its payload has `threadId`, `turnId`, and `tokenUsage`; thread usage has cumulative `total`, `last`, and `modelContextWindow`. [Notification type](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/ThreadTokenUsageUpdatedNotification.ts), [thread usage type](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/ThreadTokenUsage.ts). Token breakdowns distinguish input, cached input, cache write, output, reasoning output and total. [Breakdown type](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/TokenUsageBreakdown.ts).

The inspected `exec --json` event schema emits `turn.completed` with `usage`, including `input_tokens`, `cached_input_tokens`, `cache_write_input_tokens`, `output_tokens`, and `reasoning_output_tokens`. It also defines thread/turn/item lifecycle and error events, **not a structured quota-snapshot event**. [Exec event source](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/exec/src/exec_events.rs#L49). Its JSONL processor consumes thread token-usage notifications and emits completion usage; it does not pass through account quota notifications as their own event. [Processor source](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/exec/src/event_processor_with_jsonl_output.rs#L509).

Therefore `exec --json` is useful for token attribution and failures, but do not promise primary/secondary quota percentages from that stdout stream. Validate cumulative versus turn semantics on the deployed version before summing resumed-session completion records.

### Local session JSONL

`~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` can contain `event_msg` records whose payload type is `token_count`. `TokenCountEvent` defines optional `info` and `rate_limits`. Internal/raw fields use **snake_case**, unlike app-server v2. In particular the quota windows contain `used_percent`, `window_minutes`, and `resets_at`. `info` includes `total_token_usage`, `last_token_usage`, and `model_context_window`. [OpenAI protocol source](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/protocol/src/protocol.rs#L2494).

These are historical vendor snapshots when present. A log tail is not a live account read and cannot see later work on another machine. Retain source observation time. Do not sum cumulative totals at every token-count event, duplicated records, reasoning tokens already included in output, or a parent and its duplicated child accounting.

## A3. Advance warnings

Yes, the personal app's server can issue advance warnings from observed vendor quota data. Proposed app policy, **not vendor-specified thresholds**: warn when any applicable window crosses 80%, escalate at 90% and 95%, and show its reset time. For Claude SDK events also relay `allowed_warning` immediately, even when no percentage is supplied. A fraction from Claude SDK utilization must be multiplied by 100 before comparison with percentage thresholds.

Evaluate Claude five-hour, general weekly and any reported model-specific limits independently. For Codex evaluate each returned bucket/window using its reported duration. Do not hard-code primary as five-hour or secondary as weekly. The local Codex example below has a **weekly primary and no secondary**.

Store vendor, account connection, machine, bucket/window, observed-at time, percentage, reset time and provenance. Deduplicate warnings per account/window/reset/threshold while identifying the threads affected. A shared Claude account needs one shared quota state even if displayed under both machine cards. Separate Codex accounts need independent states. A last-seen plan label is informational and does not prove the account holder.

Show snapshot age and unknown fields. After a reported reset passes, request fresh state rather than asserting 0% or that work is allowed. A warning is best-effort: simultaneous threads, other clients, stale observations or a single large request can exhaust the allowance before the next update. Usage credits may allow work to continue after included limits, so distinguish “included allowance exhausted” from “threads blocked.”

`100 - usedPercent` is a computed remaining percentage derived from vendor data. A reset countdown is computed from vendor reset time and the local clock. “Minutes until exhausted” is a forecast from recent consumption and must say **estimated**. Neither vendor percentage supports an exact count of remaining messages, tokens or runnable turns without additional vendor data.

## B. Read-only laptop evidence

### Codex: newest five rollouts at inspection

Selected by filesystem modification time under `C:\Users\kaust\.codex\sessions`. Files can grow after inspection. Counts below describe this single read, not a benchmark or exhaustive history audit.

| Relative path under `.codex\sessions` | `token_count` records | Non-null rate-limit snapshot found |
| --- | ---: | --- |
| `2026\10\24\rollout-2026-10-24T03-17-13-01a16cc5-50ed-72e0-9278-cd642cbc7a9d.jsonl` | 0 | No |
| `2026\10\24\rollout-2026-10-24T03-17-00-01a16cc5-20df-7752-8836-d77374ccc094.jsonl` | 2 | Yes |
| `2026\10\24\rollout-2026-10-24T03-16-47-01a16cc4-edf8-7472-9a30-6cbba8ad720d.jsonl` | 3 | Yes |
| `2026\10\24\rollout-2026-10-24T03-16-36-01a16cc4-c2c2-7892-aa7f-eab0f896f5b7.jsonl` | 5 | Yes |
| `2026\10\24\rollout-2026-10-24T02-57-13-01a16cb3-019c-7401-93ea-13965ce9733d.jsonl` | 31 | Yes |

One redacted example line from the second file, preserving only the `rate_limits` object and excluding all transcript, identity and request content:

```json
{"rate_limits":{"limit_id":"codex","limit_name":null,"primary":{"used_percent":20.0,"window_minutes":10080,"resets_at":1793395795},"secondary":null,"credits":{"has_credits":false,"unlimited":false,"balance":"0"},"individual_limit":null,"spend_control_reached":null,"plan_type":"prolite","rate_limit_reached_type":null}}
```

This records 20% used in a 10,080-minute window, with reset at **2026-10-30 21:29:55 UTC**, or **2026-10-30 17:29:55 America/New_York**. Duration/timezone formatting is computed; the raw percentage and timestamp are vendor-reported snapshots. `prolite` is the recorded label, not a verified current marketed plan or account owner. No ChatGPT login file was inspected.

### Claude: file names and field names only

Inspection excluded names containing `credential` or `token` and files ending `.key`. It inspected eligible JSON/JSONL in the non-project locations considered, plus the newest 12 project JSONL files. Plugin/skill trees, backups, file-history, paste-cache, shell snapshots and dev-mods were excluded. Results are bounded to that scope, not proof of absence everywhere. No Claude field values or transcript text are reproduced here.

| File under `C:\Users\kaust\.claude` | Observed field names |
| --- | --- |
| `projects\C--Users-kaust--t3-scratch-2026-10-24-i-m-building-my-own-b21722c8\5982429e-3e11-4c8c-8541-4c8d00f450bd.jsonl` | `message.usage.input_tokens`, `output_tokens`, `cache_creation_input_tokens`, `cache_read_input_tokens`, `cache_creation.ephemeral_1h_input_tokens`, `cache_creation.ephemeral_5m_input_tokens`, `iterations`, `output_tokens_details`; `modelUsage` |
| `projects\C--Users-kaust--t3-worktrees-loka-t3-49dcdcca\0bf37b43-e385-4238-bf74-11f0e0ba0fb5.jsonl` | Above usage fields; `modelUsage.<model>.inputTokens`, `outputTokens`, `cacheReadInputTokens`, `cacheCreationInputTokens`, `thinkingTokens`, `webSearchRequests`, `costUSD`; `quotaLimits.status`, `rateLimitType`, `resetsAt`, `isUsingOverage`, `overageStatus`, `overageDisabledReason`, `unifiedRateLimitFallbackAvailable`, `upgradePaths`; `error.rateLimits`; `attachment.usage.totalTokens`; `toolUseResult.usage`, `toolUseResult.totalTokens` |
| `projects\C--Users-kaust--t3-worktrees-kriyan-t3-d018ce85\f6ab73c5-0ce4-47d8-92d9-b69508541580.jsonl` | `message.usage` token/cache fields; `error.rateLimits` |
| `cache\model-catalog\9df219a5-a48e-4ac5-a812-d7db812fa538-bc7fe2c0287a-cc.json` | `catalog.config.models[].runtime.max_input_tokens`, `max_output_tokens`; these describe model capacity, not consumed quota |

Other sampled transcripts repeated the token/cache schema. The inspected `quotaLimits` field inventory did not include a utilization percentage. No standalone plan-usage snapshot was identified in the inspected root/cache/session locations. Expected historical paths `stats-cache.json`, `stats`, `usage-data`, and `cache\usage.json` did not exist. Treat transcript error/quota records as historical state, not a fresh read.

## Remaining unknowns and implementation checks

- The Mac was not inspected. Its CLI versions, active account identity, available quota buckets, session paths and log coverage remain unverified.
- Live Claude status-line and headless event output were not captured from this laptop. Documentation and SDK source establish the interfaces; they do not prove the current app wiring consumes them.
- Current direct Claude HTTP authorization requirements and full model-scoped response schema remain unverified. Historical first-party endpoint evidence does not establish permission or support for third-party credential reuse.
- Codex app-server was not started or queried. The local rollout evidence proves saved snapshots, not freshness or a tested live subscription to notifications.
- Ordinary ChatGPT chat/model caps are not established by Codex quota data. Label this integration **Codex usage for the signed-in ChatGPT account**; do not claim that it measures every ChatGPT limit.
- Neither account's exact remaining messages/tokens nor per-thread percentage of subscription quota is established. Keep forecasts and attribution separate from vendor quota meters.

## Final number-to-source table

“Mac” below means the documented/source-backed method is portable, **not locally verified**. Windows evidence is specified per row.

| Number | Source | Measured or estimated | Works on Mac / laptop |
| --- | --- | --- | --- |
| Claude five-hour % used | Documented `rate_limits.five_hour.used_percentage` in status-line stdin | Measured, vendor-reported | Both with eligible CLI session; live capture untested here |
| Claude general weekly % used | Documented `rate_limits.seven_day.used_percentage` | Measured, vendor-reported | Both; live capture untested here |
| Claude reset times | Corresponding status-line `resets_at`; `/usage` bars | Measured, vendor-reported timestamp | Both; current account timestamps not collected |
| Claude model-scoped weekly % and reset | Native `/usage` / account Usage page; full programmatic contract not established | Vendor-reported where displayed; otherwise unknown | Both native interfaces; app collector unresolved |
| Claude limit warning/utilization | SDK `rate_limit_event` / `rate_limit_info`; optional fields | Measured, vendor-reported status/fraction | Both in supported SDK/CLI versions; stream untested |
| Claude thread token categories | Transcript `message.usage`; SDK result usage; OTel | Vendor token counters, locally aggregated; incomplete machine/account coverage possible | Mac needs inspection; laptop schema observed |
| Claude thread/machine dollar cost | Token counts × model price, or CLI calculated cost | Estimated; not a Max subscription charge | Both with local records |
| Claude activity totals | Local history / historical `stats-cache.json` | Computed local counts, not plan quota | Both in applicable versions; cache absent here |
| Codex primary/secondary % used and duration | App-server read/update; raw rollout `rate_limits` | Measured, vendor-reported | Mac needs inspection; laptop saved snapshots observed |
| Codex reset times | `resetsAt` in app-server; `resets_at` in raw logs | Measured, vendor-reported timestamp | Mac needs inspection; laptop timestamp observed |
| Codex credits/balance | App-server snapshot `credits`; raw saved snapshot | Measured when supplied; null means unknown | Mac needs inspection; laptop fields observed |
| Codex thread input/cache/output/reasoning tokens | `thread/tokenUsage/updated`, exec completion usage, rollout `token_count.info` | Vendor counters, locally accumulated; not quota percentage | Mac needs inspection; laptop info fields observed |
| Remaining quota percentage | 100 minus vendor used percentage | Computed from measured input | Both if a fresh percentage exists |
| Reset countdown | Vendor reset timestamp minus current clock | Computed from measured input | Both; clock and stale-state handling required |
| Time until quota exhaustion | Recent change in percentage over elapsed time | Estimated forecast | Both with adequate recent samples; never guaranteed |
| Per-machine/thread share of subscription quota | No verified vendor mapping from tokens | Unknown; any inferred share is estimated | Neither exactly established |
| Remaining messages/tokens and all ordinary ChatGPT caps | No verified source in this research | Unknown | Neither established |

# Chitti: persistent bots, compaction, and durable memory

Research cutoff and retrieval date: **2026-10-24**. Official documentation and source review, with one clearly identified user discussion. Unless a publication date is stated, a linked documentation page is **undated, retrieved 2026-10-24**. Search crawl dates are not publication dates. No live harness integration or weeks-long recall test was run.

**Recommendation: keep each Bot's identity and visible conversation persistent, let its harness compact working context, and make Chitti own durable memory and searchable receipts.** Grok documents that product model, but does not disclose enough implementation detail to copy its compaction machinery.

Prior work: read `research-ux.md`, including its Grok, OpenClaw, and Hermes findings. `research.md` was absent from the supplied directory on repeated checks, so its contents could not be reused. This report extends the memory research rather than repeating the UX comparison. Only this output file was written.

## 1. What Grok Bot actually documents

### Persistent responsibility and retained context

The official FAQ says a Bot can retain:

> "stable preferences, role context, and summaries of prior work."

Its conversation and learned role are separate from other Bots. Files, browser sessions, group messages, and direct handoffs can transfer context. The FAQ explicitly recommends checking current sources for important decisions. This establishes retained information categories. It does **not** specify an exact transcript retention period, a summarizer, embedding storage, retrieval policy, or a guarantee of verbatim recall after weeks. [Grok Bot FAQ](https://docs.x.ai/grok-bot/faq), undated.

The overview describes named Bots retaining context across sessions, with a persistent cloud filesystem and browser. All of an account's Bots share the computer, files, browser sessions, and logins. A Bot's learned memory and its access to shared files are therefore different boundaries. A persistent Bot is not evidence that every past token remains in its next model request. [Overview](https://docs.x.ai/grok-bot/overview), undated.

The design essay is unusually clear about ownership:

> "Memory and Routines belong to the Bot because they reflect what that particular role knows and does over time."

Tools and skills are account-level capabilities. The essay argues against combining unrelated specialists' histories into one memory. Group conversations supply project context while specialists retain their own knowledge. This is a role-scoped memory design, with collaboration across roles. [Designing Grok Bot for a world of persistent agents](https://x.ai/news/designing-grok-bot), **2026-09-03**.

### Memory belongs to a Bot, across its chats

The **2026-10-22, v0.75.2** changelog states:

> "What a personal Bot saves to memory in one chat is remembered in all your chats with it, and only you can change it."

This is more precise than saying memory is confined to one chat. The same changelog page reports a **2026-09-25, v0.59.0** fix for reliable memory saving/forgetting when Bots have many memories or skills. Those are product changes, not a published memory architecture. The latest reviewed entry was **2026-10-23, v0.75.5**. [Official Bot changelog](https://x.ai/changelog/bot).

Durable changes are conversational: tell the Bot the preference, responsibility, or boundary and ask it to remember. Ordinary task instructions are distinguished from lasting rules. Duplicating a Bot copies its configuration, enabled skills, routines, and avatar, but excludes conversation history, learned memory, and attachments. Thus duplicating is not a documented memory-preserving context reset. [Create and manage Bots](https://docs.x.ai/grok-bot/bots), updated **2026-10-22**.

### How Bots share knowledge

Bots can send asynchronous messages that wake another Bot, receive a later reply, and show the handoff in the conversation. Group chats provide a common discussion with visible ownership. Current Bot-to-group handoffs are text-only; the docs tell Bots to send an image directly to another Bot when inspection is needed. These are explicit transfer mechanisms. The sources do not establish a hidden, automatically synchronized, account-wide fact database. [Message and collaborate](https://docs.x.ai/grok-bot/chat-and-collaboration), undated.

### Compaction and the October 17 complaint

**Unknown:** the reviewed official Bot overview, FAQ, Bot management, collaboration, routines, design essay, and changelog do not document a numeric context window, an auto-compaction threshold, summary cadence, compression prompt, retrieval algorithm, or a user-facing `/compact` equivalent. They also do not prove that hitting a context limit permanently degrades a Bot. Claims that Grok does or does not compact internally would go beyond this evidence.

On **2026-10-17**, Reddit user `No_Double7836` reported three weeks of use and deterioration after two weeks of heavy activity:

> "my bots have gotten extremely stupid and forgetful and I can't trust them anymore."

The author attributed this to remaining in one chat without an apparent compress/new-chat option, and said a new account performed better. A commenter suggested a project file plus a bookkeeping routine; the author replied:

> "It just forgets the routines, rules and bookkeeping."

Other comments discuss rebuilding Bots from saved files. These are anecdotal experiences and proposed workarounds, not verified internals or proof of causation. The October 22 changes also postdate the complaint. The post's date was checked in its public JSON: `created_utc=1792227828`, **2026-10-17 09:03:48 UTC**. [User discussion](https://www.reddit.com/r/GrokBot/comments/1x85kat/the_biggest_issue_making_me_cancel_my_200/), [timestamp/source JSON](https://www.reddit.com/r/GrokBot/comments/1x85kat.json).

### Routines and their context

The routines documentation says:

> "A routine tells one Bot when to run a workflow"

It stores an instruction and schedule/event trigger under an owning Bot, with results and run history accessible from that Bot. Skills are shared instructions; routines belong to an owner. The docs instruct users to specify input sources, output, and stale/missing-source behavior. [Skills and routines](https://docs.x.ai/grok-bot/skills-routines-and-automations), updated **2026-10-22**.

The linked Cursor help adds that a webhook's JSON body is delivered with the routine instruction, and a test result appears in the Bot's chat. **Unknown:** exactly how much of the owning Bot's transcript is included on each scheduled run, whether a fresh underlying model session is used, and how memory is selected for that run. Bot ownership alone does not answer these questions. [Routines](https://cursor.com/help/grok-bot/routines), undated.

## 2. Codex through `codex app-server`

### Evidence version

The implementation findings below are pinned to OpenAI's public repository commit **`970111f6cb62cc02fe36a82ea7d71b37a2889c97`**, committed **2026-10-23 18:50:54 UTC**. They describe that source snapshot, not a guarantee that Kausthubh's installed binary exposes every method. Generate protocol types/schema from the actual installed version before implementing the adapter. [Pinned commit](https://github.com/openai/codex/commit/970111f6cb62cc02fe36a82ea7d71b37a2889c97).

### Automatic compaction and exact configuration keys

The documented keys are:

| Key | Meaning |
| --- | --- |
| `model_auto_compact_token_limit` | Token threshold; unset uses model defaults. |
| `model_auto_compact_token_limit_scope` | `total`, the default, or `body_after_prefix`, which counts growth after the carried window prefix. |
| `model_context_window` | Context-window override, subject to model limits. |
| `compact_prompt` | Inline history-compaction prompt override. |

[Configuration reference](https://learn.chatgpt.com/docs/config-file/config-reference), undated.

The pinned `ModelInfo::auto_compact_token_limit()` computes **90% of `resolved_context_window()`**, capped by a lower configured/model `auto_compact_token_limit`. Without a known context window it uses the supplied limit, if any. Separately, `usable_context_window()` reserves headroom using `effective_context_window_percent`, whose default is **95**. These are different limits; "Codex always compacts at 95%" is inaccurate for this snapshot. [Model limit implementation](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/protocol/src/openai_models.rs#L528), **2026-10-23 snapshot**.

The runtime counts active-context tokens against the selected scope. `body_after_prefix` can use the explicit growth threshold directly, while the full usable-window cap remains independent. Token-budget fallback buffers and post-turn compaction can also affect timing. Consequently, the formula is not a universal promise about the exact point an app observes a compaction event. [Runtime token status](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/core/src/session/context_window.rs#L53), **2026-10-23 snapshot**.

### Manual compaction, completion, resume, and fork

The current method is **`thread/compact/start`**, not `thread/compact`:

```json
{"id":25,"method":"thread/compact/start","params":{"threadId":"thr_bot"}}
```

It returns `{}` immediately. Observe the `contextCompaction` item's `item/started` and `item/completed` lifecycle plus normal `turn/*` notifications. Acceptance is not completion. The legacy `thread/compacted` notification is deprecated. Resume with `thread/resume`; branch copied stored history with `thread/fork`. A fork can use `lastTurnId` and gets a new thread ID. It is not an empty-context reset. `thread/read`, `thread/turns/list`, and `thread/items/list` allow stored-history inspection. [App-server documentation](https://learn.chatgpt.com/docs/app-server), undated.

### What survives compaction

The local summarization prompt asks for progress, decisions, constraints/preferences, remaining steps, and critical references. This is an instruction to produce a useful handoff, not a guarantee that every fact survives. [Compaction prompt](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/prompts/templates/compact/prompt.md), **2026-10-23 snapshot**.

The local implementation builds replacement history from a summary and a bounded selection of recent user text, with `COMPACT_USER_MESSAGE_MAX_TOKENS = 20_000`. It rebuilds ordinary initial context and world-state context around the replacement and persists a compaction checkpoint. This is lossy working-history replacement. It does not delete the workspace's files, and a stored transcript is not equivalent to all those messages being in the next request. [Local compaction implementation](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/core/src/compact.rs#L63), **2026-10-23 snapshot**.

There is also a remote V2 path, including prepared prefix replacement and live-suffix handling. Do not apply the local 20,000-token selection rule to every provider/model path. The server's internal summary fidelity cannot be inferred from this client code. [Remote V2 installation](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/core/src/compact_remote_v2_installation.rs), **2026-10-23 snapshot**.

### Local memories are a separate mechanism

Official docs describe local memories as **off by default**, enabled with `[features] memories = true`. They use the connected host's Codex home, normally `~/.codex`, and update in the background from eligible prior chats. Active/fresh chats can be skipped, and generation can wait for idle time or available quota. `/memories` controls use/contribution in supported clients. The docs call files generated state and recommend `AGENTS.md` for required guidance. This is separate from ChatGPT web memory and from active-thread compaction. [Memories](https://learn.chatgpt.com/docs/customization/memories), undated.

Relevant controls include `memories.generate_memories`, `memories.use_memories`, `memories.disable_on_external_context`, `memories.extract_model`, and `memories.consolidation_model`. The external-context switch can exclude MCP/web/tool-search chats. Its older alias is `memories.no_memories_if_mcp_or_web_search`. The documented idle-time default is six hours through `memories.min_rollout_idle_hours`; `memories.min_rate_limit_remaining_percent` defaults to 25. These are configurable eligibility settings, not a reliable after-every-turn save. [Memories controls](https://learn.chatgpt.com/docs/customization/memories), [configuration reference](https://learn.chatgpt.com/docs/config-file/config-reference), undated.

The source pipeline has two phases. At an eligible root-session startup it asynchronously extracts per-rollout `raw_memory`, `rollout_summary`, and optional `rollout_slug`, with secret redaction and DB leases. Global consolidation then serializes workspace updates and invokes a restricted consolidation agent. The V1 layout includes `raw_memories.md`, `rollout_summaries/`, `MEMORY.md`, `memory_summary.md`, and possible `skills/`. **It is not a nightly scheduler and not a per-Bot store by default.** [Memory pipeline README](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/memories/README.md), [startup gate](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/memories/write/src/start.rs), **2026-10-23 snapshot**.

**Version caveat:** `memories.version` selects `v1` or `v2`. Their roots are respectively `$CODEX_HOME/memories` and `$CODEX_HOME/memories_v2`. The config comments say fresh enabled profiles default to V2 unless dual-write is explicitly disabled, while existing V1 profiles retain V1. V2's consolidation template centers `memory_summary.md` and exact rollout-summary pointers; do not assume it creates the entire V1 hierarchy. [Config types](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/config/src/types.rs#L319), [root names](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/protocol/src/memory_version.rs), [V2 consolidation](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/memories/write/templates/memories/consolidation_v2.md), **2026-10-23 snapshot**.

Existing memory is injected through developer instructions using the selected root's `memory_summary.md`, truncated to a **2,500-token** summary budget, with pointers for further retrieval. A shared `CODEX_HOME` therefore does not automatically provide separate specialist memories. [Read-path construction](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/ext/memories/src/prompts.rs#L31), [budget constant](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/ext/memories/src/lib.rs#L16), **2026-10-23 snapshot**.

**Important for Chitti:** extraction filters through `INTERACTIVE_SESSION_SOURCES`, which at this commit contains `Cli`, `VSCode`, and custom `atlas`/`chatgpt` sources. An arbitrary custom source is not on that list. Whether Chitti's installed app-server maps its threads to an eligible source must be verified; merely enabling memories is insufficient evidence. [Allowed sources](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/rollout/src/lib.rs#L88), [candidate filtering](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/memories/write/src/phase1.rs#L129), **2026-10-23 snapshot**.

### `thread/memory/read` means the selected memory summary

This method is explicitly **experimental**. Enable `capabilities.experimentalApi: true` in `initialize`, then start or resume the thread before reading:

```json
{"id":26,"method":"thread/memory/read","params":{"threadId":"thr_bot"}}
```

The response is `{"summary":"..."}` or `{"summary":null}`. It reads the summary for that loaded thread's resolved memory version, including overrides. Null means disabled, missing, unreadable, or blank; there is no fallback to the other version. It is **not** a readout of everything that Bot remembers, a thread-specific fact database, or a request to generate memory. [App-server memory README](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server/README.md#L1), [wire types](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/src/protocol/v2/memory.rs), [experimental registration](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/src/protocol/common.rs#L723), **2026-10-23 snapshot**.

## 3. Claude Agent SDK

### Automatic and manual compaction

The SDK automatically summarizes older history as context approaches its limit, retaining recent exchanges and key decisions. It emits `type: "system", subtype: "compact_boundary"`; TypeScript names this `SDKCompactBoundaryMessage`, Python uses `SystemMessage`. Earlier instructions may be lost. Send **`/compact` as the SDK prompt string** for manual compaction. Summary-preservation guidance can live in `CLAUDE.md`. The SDK docs say persistent `CLAUDE.md` content is included on every request rather than depending on an early chat message. [SDK agent loop](https://code.claude.com/docs/en/agent-sdk/agent-loop), undated.

Current Claude Code docs describe model-specific defaults rather than one universal percentage. Native 1M models compact at about **967K tokens** by default; other exceptions include 200K boundaries. Configuration names include **`autoCompactWindow`**, per-model **`modelSettings`**, **`CLAUDE_CODE_AUTO_COMPACT_WINDOW`**, the CLI **`--autocompact`** flag, and **`/autocompact`**. The environment variable accepts a token count and overrides saved settings. Check the embedded Claude Code version and chosen model before depending on these newer controls in an SDK deployment. [Model configuration, auto-compaction](https://code.claude.com/docs/en/model-config#context-window-and-auto-compaction), undated.

Claude Code documents re-injection after compaction for root `CLAUDE.md`, unscoped rules, auto memory, and system instructions. Earlier hook-added context is summarized; nested/path-scoped files reload on demand. A `SessionStart` hook matching `compact` can add fresh context. This explains why ordinary early messages or a one-time hook payload should not be the sole durable record. Exact file-reload details are version-sensitive. [What survives compaction](https://code.claude.com/docs/en/context-window#what-survives-compaction), undated.

### Hooks

**`PreCompact`** is supported by both Python and TypeScript SDKs through the **`hooks`** option. It can archive/checkpoint state before summarization. The SDK hook matrix currently lists **`PostCompact`** and **`SessionStart`** for TypeScript, with no Python callback support in that matrix. Do not assume callback parity across languages. [SDK hooks](https://code.claude.com/docs/en/agent-sdk/hooks), undated.

The hook reference names `session_id`, `transcript_path`, `cwd`, `hook_event_name`, **`trigger`** with `manual`/`auto`, and **`custom_instructions`**. Manual compaction supplies any `/compact` instructions; automatic compaction supplies null. The current command-hook reference allows blocking compaction, but that should not replace incremental durable writes. `PostCompact` includes `compact_summary`. These are Claude Code hook contracts; use the installed SDK's supported callback types. [Hooks reference, PreCompact/PostCompact](https://code.claude.com/docs/en/hooks#precompact), undated.

### Resume and fork

Persist the returned **`session_id`** per Bot. TypeScript uses `query({prompt, options: {resume: sessionId}})`; Python uses `ClaudeAgentOptions(resume=session_id)`. Fork with **`forkSession: true`** or **`fork_session=True`** alongside resume, yielding a new session ID and separate history. Python **`ClaudeSDKClient`** maintains a session across successive `client.query()` calls while connected. TypeScript **`continue: true`** selects the most recent session in the current directory. For Chitti's team, use explicit IDs: directory-global "most recent" is an avoidable routing ambiguity. Forking preserves prior conversation rather than clearing it. [SDK sessions](https://code.claude.com/docs/en/agent-sdk/sessions), undated.

### Three different memory concepts

**Auto memory.** Files live at **`~/.claude/projects/<project>/memory/`**. The index is **`MEMORY.md`**; topic files load on demand. The project is repository-derived, shared across worktrees, so it is not inherently per Bot. The startup index limit is **200 lines or 25KB, whichever comes first**. Controls include **`autoMemoryEnabled`**, **`autoMemoryDirectory`**, **`CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`**, and CLI **`/memory`**. Auto memory is machine-local and survives transcript-retention cleanup. The docs qualify defaults for local versus self-hosted/background sessions, so explicitly configure Chitti's behavior. [Memory documentation](https://code.claude.com/docs/en/memory#auto-memory), undated.

**SDK loading and `CLAUDE.md`.** Use **`settingSources`** in TypeScript, **`setting_sources`** in Python. `"project"` loads root/ancestor `CLAUDE.md`, `.claude/CLAUDE.md`, and project rules; child instructions load on demand. `"user"` loads `~/.claude/CLAUDE.md` and user rules; `"local"` loads `CLAUDE.local.md` and local settings. Layers are additive, not a strict configuration-override hierarchy. Auto memory can load independently of `settingSources` and saves using ordinary **`Write`/`Edit`** tools. Therefore `settingSources: []` alone does not isolate a Bot's memory. [Code features in the SDK](https://code.claude.com/docs/en/agent-sdk/claude-code-features), undated.

On the Mac mini, managed instructions may also be supplied through **`/Library/Application Support/ClaudeCode/CLAUDE.md`**. The documented order is managed, user, project, local. These files are model context, not enforcement. Keep global guidance, per-Bot role instructions, and Chitti-owned fact records separate. [CLAUDE.md locations](https://code.claude.com/docs/en/memory#choose-where-to-put-claudemd-files), undated.

**Messages API memory tool.** The exact tool declaration is **`{"type":"memory_20250818","name":"memory"}`**. It requests client-side file operations under `/memories`: **`view`**, **`create`**, **`str_replace`**, **`insert`**, **`delete`**, and **`rename`**. Your application implements storage and returns `tool_result`. The current API helpers include `BetaAbstractMemoryTool`, `betaMemoryTool`, and `BetaLocalFilesystemMemoryTool`. This is the Anthropic Messages API tool, **not an automatic Agent SDK durable store** and not the same thing as Claude Code auto memory. The SDK uses its standard file tools for auto memory. Chitti can instead expose its own memory service through an SDK custom tool or MCP. [Memory tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/memory-tool), [SDK auto-memory behavior](https://code.claude.com/docs/en/agent-sdk/claude-code-features), undated.

## 4. Patterns to copy from other systems

**OpenClaw.** Memory is explicit workspace state: `MEMORY.md` for durable non-profile facts, optional `USER.md` for preferences, and `memory/YYYY-MM-DD.md` for daily observations. Today's/yesterday's notes load on a bare `/new` or `/reset`. A pre-compaction memory flush gives the agent a chance to save facts. [Memory overview](https://docs.openclaw.ai/concepts/memory), undated. Dreams is background consolidation: recall evidence is scored, promotion is gated, merges/supersessions are selected, and validated source evidence drives durable writes. Untrusted/system-derived candidates are excluded from promotion; `DREAMS.md` makes the process reviewable. The plugin manages a recurring sweep, not a documented universal midnight job. **Copy:** separate daily observations from durable facts, checkpoint before compaction, and publish a source-linked consolidation diary with explicit eligibility rules. [Dreaming](https://docs.openclaw.ai/concepts/dreaming), undated.

**Hermes.** `~/.hermes/memories/MEMORY.md` and `USER.md` hold bounded notes and a user profile, injected as a frozen snapshot at session start. The `memory` tool adds, patches, or removes entries; overflow errors require deliberate consolidation rather than silent deletion. Memory is per profile, and the docs warn against two agents writing to one Hermes home. `session_search` retrieves past messages from SQLite/FTS5 separately from the small always-loaded memory. [Persistent memory](https://hermes-agent.nousresearch.com/docs/user-guide/features/memory), undated. The sessions guide explicitly says conversations can run for weeks but recommends `/new` at completed task/topic boundaries, with a durable-memory save first. Automatic compression keeps a session functional; it does not make a never-ending prefix desirable. **Copy:** bounded injected memory plus exact transcript search, independent Bot profiles, and fresh underlying sessions at natural boundaries while preserving the Bot's user-facing identity. [Sessions and hygiene](https://hermes-agent.nousresearch.com/docs/user-guide/sessions#session-hygiene-why-you-should-still-run-new), undated.

**Letta/MemGPT.** The documented V1 model separates always-visible **core memory blocks** from searchable, out-of-context **archival memory**, with `archival_memory_insert` and `archival_memory_search`. Blocks can be shared deliberately between agents. [Core memory blocks](https://docs.letta.com/v1-sdk/memory/memory-blocks), [archival memory](https://docs.letta.com/v1-sdk/memory/archival-memory), undated. **Version distinction:** the old sleep-time-agent URL now redirects to current **Memory & dreaming** documentation, which describes a git-backed **MemFS** and background subagents consolidating conversations. `/sleeptime` configures runs after completed steps or compaction, and an optional agent review revises proposed memory changes. Do not present the old core/archival APIs as the only current Letta architecture. **Copy:** a small always-present memory plus retrieved evidence, deliberate shared blocks, and a background writer that versions consolidation changes. Chitti does not need to adopt Letta's runtime to use that design. [Current memory and dreaming](https://docs.letta.com/configuration/memory), undated; [old sleep-time URL, redirects](https://docs.letta.com/guides/agents/sleep-time-agents/).

## 5. Recommended Chitti design, in ten lines

The following is a design recommendation inferred from the evidence, not a claim about any product's undocumented implementation.

1. Give each Bot a stable identity and one visible rolling conversation, mapped to versioned Codex thread IDs or Claude session IDs beneath it.
2. Let the harness compact working context; record starts, completions, failures, and session lineage, and serialize each Bot's turns so routines cannot race its live conversation.
3. Keep a Chitti-owned durable store with scoped facts, source/message IDs, observed and verified dates, author, confidence, and superseded/deleted state.
4. Store raw messages, tool outcomes, artifact links, and action receipts separately; a summary or a claimed success is never the sole evidence of an external action.
5. Default facts to per-Bot scope; publish explicit team facts and handoff records through a controlled shared store, and retrieve current sources for stale or consequential facts.
6. Inject a bounded role/preferences/current-work snapshot and retrieve additional facts or exact receipts on demand through common `memory_search`, `memory_read`, and proposed-write tools.
7. For Codex, supply role/memory guidance through `developerInstructions` on start/resume and fresh retrieved content through tools; keep Chitti memory authoritative and verify native-memory source eligibility before enabling it.
8. For Claude, supply `systemPrompt` and explicitly selected `settingSources`, with durable guidance in root `CLAUDE.md`; use the same memory tools and explicitly isolate or disable native auto memory.
9. Save checkpoints incrementally and before compaction/reset; nightly consolidate source-backed candidates with one writer, versioned merges, conflict checks, and a review diary, without resetting active work.
10. Start a fresh underlying session after a completed task/topic, failed or unhelpful compaction, or a role/harness change; keep the visible Bot chat and expose editable Bot/team memories, sources, history, forget controls, and the current injected snapshot.

## Evidence limits and handoff

- Grok's compaction algorithm, context threshold, retrieval policy, and routine transcript construction remain undocumented in the reviewed official sources.
- Codex findings distinguish current official docs from a pinned source snapshot. Installed Mac mini behavior and Chitti's session-source eligibility remain untested.
- Claude Code, Agent SDK, and Messages API memory are distinct systems. Version and language support must be checked when implementing hooks or newer compaction controls.
- `research.md` was missing. No product was implemented, no persistent Bot was run, and no live memory-isolation/forgetting behavior was verified.

ISSUES

1. Grok documents Bot-scoped retained context and cross-chat memory; its internal compaction remains unknown.
2. Codex uses `thread/compact/start`; native memory has versioned roots and source-eligibility limits.
3. Claude supports `/compact`, compaction hooks, explicit resume/fork, and separate SDK/API memory mechanisms.
4. OpenClaw, Hermes, and Letta support bounded active memory, retrieved history, and background consolidation patterns.
5. Chitti should own sourced durable facts and receipts while preserving each Bot across underlying session changes.
6. Required prior `research.md` was absent; findings are documentation/source research, not runtime verification.

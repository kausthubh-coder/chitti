# Chitti: shared skills, plugins, and account connections

Chitti can share one skill library across Codex and Claude and manage bot capabilities from one UI. For Kausthubh's Gmail and Drive, use a Chitti-managed MCP service with his own Google OAuth grant, rather than connecting his Google account to his friend's ChatGPT account.

Research date: **2026-10-24**. All linked web sources were retrieved on that date. Publication or update dates are stated when the source exposes them. Findings labeled **documented**, **source**, **local**, **inference**, or **proposal** have different proof levels. No Mac runtime, model session, connector grant, or authenticated tool call was tested. Only this report was written; no settings, links, installations, or credentials were changed. Credential files, `auth.json`, and secret directories were not read.

The Codex source baseline is commit [`970111f6cb62cc02fe36a82ea7d71b37a2889c97`](https://github.com/openai/codex/commit/970111f6cb62cc02fe36a82ea7d71b37a2889c97), committed **2026-10-23**. Claude runtime-method findings also use the official published [`@anthropic-ai/claude-agent-sdk` package, version 0.3.310](https://registry.npmjs.org/@anthropic-ai/claude-agent-sdk/0.3.310), published **2026-10-23**, specifically its `package/sdk.d.ts`. These baselines do not establish which versions are installed on the Mac mini.

## 1. One skill library for both harnesses

### Codex discovery

**Documented:** Codex scans `.agents/skills` from the working directory through the repository root, plus user, administrator, and bundled system skills. It follows symlinked skill folders. Same-named skills are not merged. [Codex skill discovery](https://learn.chatgpt.com/docs/build-skills#where-codex-loads-local-skills).

| Scope | Location | Implication for Chitti |
| --- | --- | --- |
| User, preferred | `$HOME/.agents/skills/<skill>/SKILL.md` | Available across bots running as that OS user. |
| Repository | `<cwd>/.agents/skills`, then ancestor `.agents/skills` through the project root | Put bot-specific skills here. |
| User, compatibility | `$CODEX_HOME/skills`, normally `~/.codex/skills` | Still loaded in the inspected source, explicitly deprecated. |
| Project, compatibility | `skills` below each applicable project config folder, normally `.codex/skills` | Present in source; prefer `.agents/skills` for new work. |
| Administrator | `/etc/codex/skills` on Unix | Machine-level defaults. |
| System | Embedded skills cached at `$CODEX_HOME/skills/.system` | Managed by Codex. |
| Plugin | Skill roots supplied by enabled plugins | Installation, enablement, and policy determine availability. |
| Extra roots | Roots supplied to the skills service | App-server also has `skills/extraRoots/set`; do not treat this server-wide control as a bot isolation boundary. |

The compatibility locations, plugin roots, and extra roots are **source findings**, not additions to the public discovery table. See [`host_roots.rs`, especially lines 48-126](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/ext/skills/src/host_roots.rs#L48), and the [system cache implementation](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/skills/src/lib.rs#L60). `CODEX_HOME` relocates Codex configuration and compatibility skills; the inspected loader separately resolves `$HOME/.agents/skills` from the OS home.

### Claude Code and Agent SDK discovery

**Documented:** Claude Code loads personal skills from `~/.claude/skills/<name>/SKILL.md`, project and nested skills from `.claude/skills`, and skills from enabled plugins under `<plugin>/skills`. It supports symlinked personal and project skill folders. Plugin skills are namespaced as `/plugin-name:skill-name`. Additional directories can contribute `.claude/skills` through `--add-dir`. Managed and claude.ai-synced skills are additional sources. [Claude skill locations](https://code.claude.com/docs/en/skills#choose-where-skills-load).

**Current SDK documentation:** Omitting `settingSources` now loads user, project, and local filesystem sources. Explicit `settingSources: ["user", "project"]` retains global and bot-local skills and instructions; `[]` disables those filesystem sources. Use an explicit value so an SDK upgrade cannot silently change Chitti's intended setup. The `skills` option can select `"all"`, a list of discovered names, or `[]`; it does not register new skill text. Skills remain files. [SDK skills](https://code.claude.com/docs/en/agent-sdk/skills), [SDK configuration loading](https://code.claude.com/docs/en/agent-sdk/claude-code-features#control-filesystem-settings-with-settingsources).

Do not assume that `settingSources: []` means no external configuration. Managed policy and global Claude configuration still apply. Claude's documentation also explicitly says `mcpServers: {}` does not suppress claude.ai connectors. [Inputs outside `settingSources`](https://code.claude.com/docs/en/agent-sdk/claude-code-features#what-settingsources-does-not-control).

### What his library already does

**Local, read-only evidence:** [scripts/link.mjs](C:/Users/kaust/OneDrive/Documents/dev/agent-skills/scripts/link.mjs) already provides the shared library mechanism:

- Lines 14-23 set the source to the library's `skills/` directory and target `~/.agents/skills` and `~/.claude/skills`. It does not target `~/.codex/skills`.
- Lines 32-49 add local skill repositories from [sources.json](C:/Users/kaust/OneDrive/Documents/dev/agent-skills/sources.json), currently including `../critly/skills`, and reject duplicate folder names.
- Lines 75-103 skip missing target directories, preserve conflicting existing entries, and create Windows junctions or Unix directory symlinks. Create the target directories before running it on a new Mac setup.
- Lines 112-127 copy the marked block from [global/skills.md](C:/Users/kaust/OneDrive/Documents/dev/agent-skills/global/skills.md) into `~/.claude/CLAUDE.md` and `~/.codex/AGENTS.md`, preserving surrounding content.
- Lines 130-156 also manage library-owned hooks. Running the linker is therefore more than a skill-link operation. It was not run during this research.

The inspected Windows entries in both global skill folders are junctions into that same library. The legacy `.codex/skills` folder separately contains `.system` and `existing-ui-mockups`.

[scripts/sync.mjs](C:/Users/kaust/OneDrive/Documents/dev/agent-skills/scripts/sync.mjs) fast-forwards the library and configured local repositories with `git pull --ff-only`, then reruns the linker if a checkout moved. Its comments describe Windows and Mac scheduling, but the Mac LaunchAgent was not inspected. It does not sync plugin installations, OAuth grants, or harness credentials.

### Proposed Mac layout

This is a proposal under `/Users/dabot`, not a claim about existing Mac files:

```text
/Users/dabot/
  dev/agent-skills/
    skills/<shared-skill>/SKILL.md
    global/skills.md
    scripts/link.mjs
  .agents/skills/<shared-skill> -> ~/dev/agent-skills/skills/<shared-skill>
  .claude/skills/<shared-skill> -> ~/dev/agent-skills/skills/<shared-skill>
  .claude/CLAUDE.md                  # shared Claude instructions
  .codex/AGENTS.md                   # shared Codex instructions
  .chitti/
    registry.json                   # desired capabilities; credential references only
    packages/                       # pinned plugin packages
    bots/
      grok-bot/
        AGENTS.md                   # this bot's Codex instructions
        CLAUDE.md                   # this bot's Claude instructions
        .agents/skills/<bot-skill>/SKILL.md
        .claude/skills -> ../.agents/skills
        .codex/config.toml          # optional trusted project configuration
        .claude/settings.json      # generated bot settings
        .mcp.json                   # generated Claude MCP definitions, if used
        work/
      calendar-bot/
        ...
```

Launch each bot with its own bot directory as `cwd`. Global symlinks supply all common skills. The two bot-local skill paths expose the same bot-specific files. Keep bot-specific skills outside the library's globally linked `skills/` directory. Create an independent repository/project root per bot if Chitti needs discovery to stop there.

Codex reads its global `AGENTS.override.md` or `AGENTS.md`, then project instructions down to `cwd`, with nearer instructions taking precedence. Without a project root it checks only `cwd` for project instructions. Claude loads user and project `CLAUDE.md` according to its instruction-loading rules. Generate the bot persona and rules into each harness's instruction file from one Chitti record, with any harness-specific wording explicit. [Codex instructions](https://learn.chatgpt.com/docs/agent-configuration/agents-md), [Claude instructions](https://code.claude.com/docs/en/memory).

The shared artifact is the skill's portable instructions and resources. A Codex-specific tool name, Claude-specific frontmatter behavior, plugin connector ID, or executable dependency does not become portable merely because the folder is linked. Give such skills a small harness-specific adapter or clearly conditional instructions.

## 2. Codex plugins and connectors

### Package, marketplace, enablement, and authentication are separate

**Documented:** A plugin packages skills, MCP servers, or both, with optional interfaces and runtime hooks. ChatGPT and Codex share a universal plugin directory, but capabilities can depend on the execution surface. [Plugin architecture](https://developers.openai.com/plugins/concepts/plugins).

Current portable packages use root `plugin.json`, `skills/`, and `mcp.json`. Codex also supports the compatibility layout `.codex-plugin/plugin.json`, `.mcp.json`, and optional `.app.json`. The OpenAI `apps` field maps registered integrations; it is not a container for Google's OAuth credentials. [Package format and registered MCP mappings](https://developers.openai.com/plugins/build/plugins).

For a local-marketplace plugin, the configuration key is `plugin-name@marketplace-name`:

```toml
[plugins."chitti-tools@chitti-local"]
enabled = true
```

Project configuration can override user configuration when the project is trusted. Workspace-managed remote plugins can have workspace-managed enablement instead; local TOML does not override enforced installation policy. [Project enablement rules](https://developers.openai.com/plugins/build/plugins#enable-or-disable-a-plugin-for-a-repo).

**Local:** Windows [config.toml](C:/Users/kaust/.codex/config.toml) contains enabled entries for `chrome@openai-bundled`, `computer-use@openai-bundled`, and `google-calendar@openai-curated`, among others. Cache directories include `openai-bundled`, `openai-curated`, `openai-curated-remote`, `openai-primary-runtime`, and `created-by-me-remote`. Remote cache entries include Gmail, Drive, Calendar, GitHub, and Notion. Treat these names as observed distribution namespaces, not a stable public marketplace API contract.

The inspected cached Drive package is `google-drive/0.1.22`; its manifest declares `skills: "./skills/"` and `apps: "./.app.json"`. Its `.app.json` has a `google-drive` mapping. A cached package or `enabled = true` does not prove a connected Google account or callable tools.

### Exact app-server methods

**Source:** The following names exist in the pinned [client request enum](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/src/protocol/common.rs). They establish protocol availability in that source revision, not support in every installed binary.

| Purpose | Method names |
| --- | --- |
| Marketplaces | `marketplace/add`, `marketplace/remove`, `marketplace/upgrade` |
| Plugin discovery | `plugin/list`, `plugin/read`, `plugin/search`, `plugin/installed` |
| Plugin lifecycle | `plugin/install`, `plugin/uninstall`, `plugin/reconcile` |
| Remote skill text | `plugin/skill/read` |
| Apps/connectors | `app/list`, `app/read`, `app/installed` |
| Skills | `skills/list`, `skills/config/write`, `skills/extraRoots/set` |
| Configuration | `config/read`, `config/value/write`, `config/batchWrite`, `configRequirements/read` |
| Direct MCP authentication and refresh | `mcpServer/oauth/login`, `config/mcpServer/reload`, `mcpServerStatus/list` |
| Direct MCP operations | `mcpServer/tool/call`, `mcpServer/resource/read` |
| Thread configuration | `thread/start`, `thread/resume`, `turn/start` |

**Important documented limitation:** The [app-server documentation](https://learn.chatgpt.com/docs/app-server) marks `plugin/list`, `plugin/read`, `plugin/install`, and `plugin/uninstall` as under development and says production clients should not call them yet. Some additional schema methods or fields are experimental. Chitti should pin its binary, generate its client from that binary's schema, and keep unsupported plugin management visibly unavailable. Do not market the whole table as a stable production API.

The relevant request and response details are:

- `plugin/install` accepts `pluginName` and a `marketplacePath` or `remoteMarketplaceName`, with optional `installAttemptId`. Its response includes `authPolicy` and `appsNeedingAuth`. Installation is not authentication. [Install request](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/PluginInstallParams.ts), [response](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/PluginInstallResponse.ts).
- `app/list` is paginated and can evaluate a thread's configuration. App metadata includes `installUrl`, `isAccessible`, and `isEnabled`. `app/installed` reports effective `enabled` and `callable` state, with `threadId` and `forceRefresh` available. [App protocol types](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/src/protocol/v2/apps.rs).
- `skills/list` accepts `cwds` and `forceReload`. `skills/config/write` accepts a path or name selector plus `enabled`. [Skill listing](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/SkillsListParams.ts), [skill controls](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/SkillsConfigWriteParams.ts).
- `config/batchWrite` takes `edits` with `keyPath`, `value`, and `mergeStrategy`, plus optional `filePath`, `expectedVersion`, and `reloadUserConfig`. Omitting `filePath` targets the user's config. [Batch schema](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/ConfigBatchWriteParams.ts), [edit schema](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/ConfigEdit.ts).

There is **no `plugin/enable`, `app/connect`, `app/disconnect`, or `app/oauth/login` request in the inspected enum**. Use supported config controls for local enablement. Hosted connector authorization follows its returned connection/install URL and provider flow. `mcpServer/oauth/login` starts OAuth for a configured MCP server; it is not documented as a universal way to authorize ChatGPT-hosted Google connectors. [MCP login parameters](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/McpServerOauthLoginParams.ts).

Codex exposes `features.apps`, `apps._default.enabled`, `apps.<id>.enabled`, and per-app/per-tool controls. They control usage, not ownership or revocation of a Google grant. [Configuration reference](https://learn.chatgpt.com/docs/config-file/config-reference).

### The friend's ChatGPT account and Kausthubh's Gmail

There are three identities:

1. **Model and ChatGPT account:** the friend's account signs Codex in and supplies the subscription entitlement. [Codex authentication](https://learn.chatgpt.com/docs/auth).
2. **Resource account:** the Google account selected during consent determines which mailbox and Drive files the connector can access.
3. **OAuth client and saved connection:** Google authorizes the ChatGPT/OpenAI application for that Google account, and ChatGPT associates the resulting provider connection with the currently selected ChatGPT account/workspace. Connecting another provider account does not switch the ChatGPT account. [Account connection management](https://help.openai.com/en/articles/20001494-connecting-and-managing-app-accounts-in-chatgpt), updated **2026-10-22** according to its relative update label.

Therefore, if Kausthubh authorizes **his Gmail while Codex is using the friend's ChatGPT account**, it is his Google resource grant to OpenAI's app, saved as a connection in the friend's ChatGPT account context. It is not a private Chitti-only grant.

**Inference from those documented controls:** The friend, as someone who controls that same ChatGPT account, can review/manage the connection and can ask supported ChatGPT/Codex experiences to retrieve information or perform permitted actions through it. Limits still depend on scopes, app availability, workspace policy, and approval controls. This does not give the friend Kausthubh's Google password, a Google website login, or a documented UI for exporting raw OAuth tokens. It also does not establish that every email is automatically copied into chat history.

Google content used in ChatGPT can remain in conversations and eligible memories. Disconnecting does not automatically remove that saved content. [Google app data controls](https://help.openai.com/en/articles/10408842-google-app-data-controls-faq), updated **2026-10-22** according to its relative update label. Exact cross-device visibility of a particular local Codex transcript was not established; do not promise either universal syncing or confidentiality from the account owner.

A locally configured third-party MCP server can have OAuth independent of the ChatGPT account. That avoids creating the hosted Google connection on the friend's account. It does **not** make private tool results safe to send through a model session authenticated as the friend. The inference requests, account controls, and any retained output remain a separate concern.

## 3. Claude plugins and claude.ai connectors

### Claude Code plugins

**Documented:** Claude plugins can package skills, agents, hooks, and MCP servers. The usual manifest is `.claude-plugin/plugin.json`; component folders and `.mcp.json` live at the plugin root. [Manifest reference](https://code.claude.com/docs/en/plugins/manifest-reference).

Anthropic's official marketplace is `claude-plugins-official`. Chitti can use the documented shell commands behind its UI:

```text
claude plugin marketplace add <source>
claude plugin install <name>@<marketplace> --scope project
claude plugin enable <name>@<marketplace> --scope project
claude plugin disable <name>@<marketplace> --scope project
claude plugin uninstall <name>@<marketplace> --scope project
claude plugin list --json
```

These are shell commands; interactive `/plugin` is the in-session manager. [Plugin command reference](https://code.claude.com/docs/en/plugins/cli-reference).

`enabledPlugins` maps `name@marketplace` to enablement in user, project, or local settings. `extraKnownMarketplaces` describes additional sources. User settings live in `~/.claude/settings.json`, project settings in `.claude/settings.json`, and local settings in `.claude/settings.local.json`. Recording project enablement does not by itself download the package. [Install scopes](https://code.claude.com/docs/en/discover-plugins#choose-an-install-scope), [marketplace settings schema](https://code.claude.com/docs/en/plugins/marketplace-reference#source-objects-in-settings).

For SDK-managed packages, `plugins: [{type: "local", path: "/absolute/plugin/path"}]` is the direct API. Marketplace packages must first be downloaded to a local directory. [SDK plugin loading](https://code.claude.com/docs/en/agent-sdk/plugins).

**Local:** Windows `installed_plugins.json` records `cloudflare@cloudflare` at user scope, version `1.0.2`. Marketplace directories include `claude-plugins-official` and `cloudflare`. This does not prove any claude.ai connector connection.

### Do Gmail, Drive, and Calendar connections reach Code and SDK sessions?

**Yes, documented, with authentication conditions.** Claude's MCP documentation says claude.ai connectors become available when signed in with a claude.ai account. Its session table explicitly includes **Agent SDK** alongside terminal and IDE sessions. Gmail and Calendar are named examples of Anthropic-hosted connectors that must be authorized in claude.ai rather than through local OAuth. [Claude connector delivery and login conditions](https://code.claude.com/docs/en/mcp#use-mcp-servers-from-claudeai).

An active API key, alternative provider credential, or a `CLAUDE_CODE_OAUTH_TOKEN` created by `claude setup-token` does not fetch those connectors. A setup token can make model requests but is not interchangeable with a full interactive claude.ai login. An empty SDK `mcpServers` object does not remove automatically loaded connectors. [SDK configuration exceptions](https://code.claude.com/docs/en/agent-sdk/claude-code-features#what-settingsources-does-not-control).

The current Google Workspace help page documents Gmail search/read/draft/send, Calendar reads and changes, and Drive search/read/upload/share operations, subject to approval and permissions. That page describes Claude web/desktop capabilities; do not assume every UI feature or every action is identical in SDK sessions. Check the actual SDK MCP inventory. [Google Workspace connectors](https://support.claude.com/en/articles/10166901-use-google-workspace-connectors), labeled updated **2026-10-24**.

### What Chitti can control

| Operation | Supported route | Boundary |
| --- | --- | --- |
| First connect or reconnect a hosted connector | Authorize it at `claude.ai/customize/connectors` | No public account-level connector provisioning API was found. Chitti can launch the documented flow, not silently replace it. |
| Disable automatic hosted connectors | `disableClaudeAiConnectors: true` in settings, or `ENABLE_CLAUDEAI_MCP_SERVERS=false` in the process environment | For Code/SDK sessions that fetch connectors themselves. A lower-scope `false` cannot override a `true` elsewhere. |
| Block selected hosted connectors | `deniedMcpServers` entries by actual server name or URL | Discover the name; do not guess a Gmail/Drive identifier. |
| Toggle a connected server during an SDK session | `query.toggleMcpServer(serverName, enabled)` | Runtime use control, not Google-grant revocation. |
| Own MCP servers | SDK `mcpServers`, optionally `strictMcpConfig: true` | Explicit configuration is the most predictable bot-level integration. |

Connector configuration is documented in [Claude MCP controls](https://code.claude.com/docs/en/mcp#disable-claudeai-connectors); name/URL deny rules are documented in [MCP access controls](https://code.claude.com/docs/en/managed-mcp). Runtime method names above come from the published SDK declarations cited below. There is a small source discrepancy: the SDK declaration describes blocking explicit `claudeai-proxy` connections too, while the general MCP page says explicit `--mcp-config` servers are unaffected. Chitti should test its exact connector type and binary rather than use that edge case as an isolation guarantee.

Claude also now syncs account-installed plugins into Code, separately from connector fetching. The help page documents Code **v2.1.273 or later**, one-way account-to-Code sync, and `syncClaudeAiPlugins: false` to disable it. [Plugin sync](https://support.claude.com/en/articles/13837440-use-plugins-in-claude). Use the supported local/session settings scope for this opt-out; the inspected SDK declarations say checked-in project settings do not govern that key.

**Subscription scope remains a qualification:** The SDK docs establish the technical connector path with a claude.ai login. The [SDK quickstart](https://code.claude.com/docs/en/agent-sdk/quickstart#set-your-api-key) nevertheless says third-party developers need prior approval to offer claude.ai login or subscription rate limits in their products. The pages reviewed do not explicitly settle every personal-only Chitti use case. T3's behavior is not proof of Chitti's authorization, and no T3-specific approval was investigated. Do not turn this qualification into the inaccurate claim that SDK sessions can never receive subscription-account connectors.

## 4. One Chitti management layer

### Registry and adapters

**Proposal:** Store desired capabilities once. Treat package installation, bot enablement, connection identity, authorization health, and actual callable tools as separate fields. For example:

```json
{
  "packages": {
    "google-work": {
      "kind": "mcp",
      "implementation": "chitti-google",
      "connectionRef": "google-kausthubh",
      "credentialRef": "keychain:chitti/google-kausthubh"
    }
  },
  "bots": {
    "grok-bot": {
      "cwd": "/Users/dabot/.chitti/bots/grok-bot",
      "globalSkills": "all",
      "botSkills": ["daily-brief"],
      "plugins": [],
      "mcpServers": ["google-work"],
      "allowedActions": ["gmail.search", "gmail.draft", "drive.read"],
      "privateDataHarness": "claude-own-account"
    }
  }
}
```

Those registry and action names are **Chitti's proposed schema**, not provider API field names. Store package origin, pinned version/hash, harness-specific IDs, and observed runtime state alongside them. Keep refresh tokens in the Mac Keychain or a broker-only credential store. The bot gets a limited connection to the broker, not the Google refresh token.

The Codex adapter renders approved plugin/app/MCP settings into `config.toml`, or supplies configuration when starting a thread. The Claude adapter renders `.claude/settings.json` and `.mcp.json`, or supplies SDK `settings`, `plugins`, and `mcpServers`. Do not manually modify either harness's plugin installation ledger or cache as the installation mechanism.

For local Codex MCP servers, `mcp_servers.<name>` accepts a stdio command or HTTP URL, enablement, and tool filters. HTTP authentication can use a named environment variable through `bearer_token_env_var`; custom OAuth is separate from model sign-in. [Codex MCP configuration](https://learn.chatgpt.com/docs/extend/mcp?surface=cli).

For Claude, a bot's `.mcp.json` uses a root `mcpServers` object. SDK options can instead define servers directly. For deterministic selection, start with `strictMcpConfig: true` and pass the intended servers, while explicitly deciding which user/project skills and plugins to load. This suppresses ambient MCP configuration; it does not create an OS security boundary. [SDK MCP options](https://code.claude.com/docs/en/agent-sdk/mcp), [SDK configuration boundaries](https://code.claude.com/docs/en/agent-sdk/claude-code-features).

If Chitti uses `.mcp.json` instead, Claude's settings keys `enabledMcpjsonServers`, `disabledMcpjsonServers`, and `enableAllProjectMcpServers` govern project-server approval. They are distinct from `enabledPlugins` and hosted-connector authentication. These keys are present in the inspected [SDK settings declarations](https://registry.npmjs.org/@anthropic-ai/claude-agent-sdk/-/claude-agent-sdk-0.3.310.tgz). For Codex hosted apps, a deny-by-default projection can set `apps._default.enabled = false` and enable approved app IDs individually. For plugin selection in either harness, enumerate inherited installed plugins and explicitly disable excluded ones using supported controls; do not invent a wildcard disable key. Reconcile again when the installed inventory changes.

A bot working directory alone isolates discovery and instructions, not credentials or filesystem access. All bots running as `dabot` may still reach the same files unless Chitti adds enforced sandbox/OS boundaries. Chitti's broker must enforce each bot's tool and resource permissions server-side. A skill saying "do not send" is not an authorization rule.

### Runtime changes versus new sessions

| Change | Codex app-server | Claude Agent SDK |
| --- | --- | --- |
| Bot cwd, initial instructions, initial capability configuration | `thread/start` accepts `cwd`, `config`, `baseInstructions`, `developerInstructions`; `thread/resume` also has config overrides | Set `cwd`, `systemPrompt`/instructions, `settingSources`, `settings`, `plugins`, `mcpServers` when creating `query()` |
| Disable an installed plugin only for one thread | `turn/start.disabledPluginIds` replaces that thread's disabled list; omitted/null preserves it, `[]` clears it | Apply explicit plugin enablement, then use supported reload; do not uninstall a shared package to disable one bot |
| Persistent plugin/app settings | `config/batchWrite`, with `reloadUserConfig: true` for supported runtime refresh | Settings/CLI plus plugin reload; SDK has `applyFlagSettings` for session settings and `updateSettings` for supported persisted scopes |
| Add/remove/reconfigure MCP servers | Write config and call `config/mcpServer/reload`; refresh is queued for loaded threads | `setMcpServers`, `reconnectMcpServer`, `toggleMcpServer` |
| Skill changes | File watching emits `skills/changed`; `skills/list.forceReload` rescans metadata | `reloadSkills()` |
| Plugin package changes | Treat new-thread activation as the documented safe baseline; runtime APIs require version-specific verification | `reloadPlugins()` refreshes plugins/components; current declarations also support `addPlugins` with absolute local paths |
| Process environment, config home, binary version, or account change | Start/restart the affected app-server worker with intended environment and account | Start/restart the affected SDK worker with intended environment/account |

Codex thread and turn details above are **source findings** from [ThreadStartParams](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/ThreadStartParams.ts), [ThreadResumeParams](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/ThreadResumeParams.ts), and [TurnStartParams](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/TurnStartParams.ts). `turn/start` does **not** contain an arbitrary `config` object. Rejoining an already-running thread through `thread/resume` is not evidence that every supplied override is reapplied. Start a new bot thread for a configuration change unless a specific runtime API covers it.

`reloadUserConfig` does not reload session-static model, reasoning-effort, Plan-mode effort, or service-tier defaults. Use explicit supported turn overrides for those. The refresh implementation preserves session config layers, so a user-file edit need not override a higher-priority thread override. [Batch reload contract](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/ConfigBatchWriteParams.ts), [reload implementation](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server/src/request_processors/config_processor.rs#L377).

Claude runtime methods are verified in the **official SDK 0.3.310 declarations**, from the [versioned package metadata](https://registry.npmjs.org/@anthropic-ai/claude-agent-sdk/0.3.310) and [published package archive](https://registry.npmjs.org/@anthropic-ai/claude-agent-sdk/-/claude-agent-sdk-0.3.310.tgz), published 2026-10-23. `reloadPlugins` can hold a change because of prompt-cache impact. `setMcpServers` replaces dynamic servers but retains settings-owned and plugin-owned servers omitted from the payload. Thus `setMcpServers({})` is not an emergency disconnect-all operation. Inspect `mcpServerStatus()` and enforce revocation in Chitti's broker as well.

For Chitti's first implementation, one worker per bot is the simpler ownership model, even if several workers share a provider login. Keep shared package installation serialized and bot-specific settings separate. A global `config/batchWrite` or shared settings-file mutation must not race between bots. A later pooled app-server design can use per-thread controls after testing the exact binary.

The UI can own capability selection, installation status, local configuration, and Chitti OAuth. It cannot make undocumented provider account-management APIs exist. For hosted Codex or Claude connections, show the required external authorization flow and report "needs authorization" until runtime discovery confirms access.

## 5. Gmail and Drive: choose Chitti-managed OAuth and MCP

| Route | What is established | Fit for Chitti |
| --- | --- | --- |
| Claude's hosted connectors under his own account | Documented Code/SDK delivery under eligible full claude.ai login; authorization happens in claude.ai | Lowest initial connector setup, but Claude-specific and not fully administered inside Chitti |
| Google's official remote MCP servers | Official Gmail and Drive endpoints exist; currently Developer Preview | Useful upstream option after eligibility and tool coverage checks |
| Chitti-owned MCP service using his Google OAuth and Google APIs | Standard Google OAuth and public product APIs support an application acting for its authorized user | **Recommended** for cross-harness control, account ownership, and Chitti-managed permissions |

Google's official endpoints are `https://gmailmcp.googleapis.com/mcp/v1` and `https://drivemcp.googleapis.com/mcp/v1`, using Streamable HTTP and Google OAuth. The setup guide requires Developer Preview membership and a Cloud project. It also documents offline authorization for refresh tokens. [Official MCP setup](https://developers.google.com/workspace/guides/configure-mcp-servers), last updated **2026-10-19**.

The preview application requires Google Workspace account and Cloud project information. Kausthubh's eligibility, including ordinary consumer-Gmail access, was not established. Do not assume the endpoints work for every personal account. [Preview program](https://developers.google.com/workspace/preview), last updated **2026-10-23**.

The official Gmail MCP tool list contains search/read, draft creation/listing, and label operations; it does **not list a send tool**. [Gmail MCP reference](https://developers.google.com/workspace/gmail/api/reference/mcp). Drive has its own [official MCP reference](https://developers.google.com/workspace/drive/api/reference/mcp), with additional [file eligibility checks](https://developers.google.com/workspace/drive/api/guides/drive-mcp-server-file-eligibility), updated **2026-10-09**. Existing browser access does not guarantee MCP eligibility.

**Proposed implementation:** Chitti registers its own Google OAuth application, sends Kausthubh through Google's consent screen, and stores his refresh grant outside bot-readable files. Its MCP service exposes the chosen Gmail/Drive operations to both harnesses and enforces per-bot scopes, resource access, and write approval. Google documents user consent, offline access, refresh, and revocation for this application-owned model. [Google OAuth web-server flow](https://developers.google.com/identity/protocols/oauth2/web-server).

Use the established Gmail and Drive APIs behind that service for the initial implementation. Add Google's official MCP endpoints as optional upstream adapters when preview access and coverage are confirmed. If sending is required, Gmail's public `users.messages.send` method supports it with an appropriate scope; the narrower `gmail.send` scope is among those documented. [Gmail send API](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/send), last updated **2026-04-15**. Actual Google consent-screen verification, scope restrictions, and unattended refresh behavior still need checking for Chitti's exact application and accounts.

This recommendation requires implementing and maintaining a Google integration. It is not a promise that an existing hosted plugin can simply be copied into Chitti with its authentication intact.

For private Gmail/Drive content, initially route tasks to Claude on **his own account**, or to another model account he owns. Do not expose the private-data MCP service to friend-authenticated Codex workers by default. Chitti-owned OAuth prevents the friend from acquiring a hosted Google connection, but information returned to such a Codex worker still goes into a friend-authenticated model workflow. That distinction remains even if every OAuth token stays on the Mac.

## Remaining checks before implementation claims

- Pin the actual Mac Codex binary and Claude SDK/binary pair; generate/inspect that app-server schema rather than relying on GitHub `main`.
- Check global and bot-specific skill discovery in each real harness, including symlinks, instructions, and SDK `settingSources`.
- Confirm the active Claude login is a full claude.ai login, not a setup token or overriding API credential; inspect actual connector names and tools without logging credentials.
- Verify per-bot plugin/MCP enablement and removal at runtime. Configuration success alone is not proof of tool revocation.
- Establish personal subscription use/distribution requirements before treating either provider login as Chitti's supported product authentication.
- Verify Google's account eligibility, scopes, refresh/revocation, and requested Gmail/Drive actions using approved test resources. None of those authenticated checks ran in this research.

ISSUES
1. The existing linker already shares one skill library between both harnesses.
2. Put bot skills and instructions in each bot's own working directory.
3. Codex exposes plugin APIs, but key methods remain under development.
4. A hosted Gmail connection made on the friend's ChatGPT account is not private to Chitti.
5. Claude documents hosted connectors in SDK sessions using a full claude.ai login.
6. Chitti can manage configuration and runtime controls, while hosted consent still uses provider flows.
7. Use Chitti-owned Google OAuth and MCP; official Google MCP remains a preview option.
8. Mac runtime behavior, authenticated actions, and subscription-use qualifications remain unverified.

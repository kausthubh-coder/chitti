# Chitti: Codex browser, computer use, credentials, and approvals

## Sharing one Chrome between workers, 2026-12-18

I traced the installed Codex 0.178.0 computer-use plugin through the bundled `@oai/cua-repl` launcher, Chitti's per-bot extension socket and `harness/screenMcp.ts`. Each wrapper queues its own calls. Two workers have separate wrappers and share the bot's lease. On revision `2432984`, two live HTTP guards both granted access before the first finished. This reproduces a race. It doesn't establish that the race caused any particular production failure.

[DuskBot's browser lane](https://github.com/DuskBotAI/duskbot/blob/5e82b00286ebf505ecbca8ad4f132454d74b3bc3/server/browser-lane.ts) orders calls per browser through the result check. Chitti now keeps that order on the server, where both harnesses meet. The final health probe runs inside the current call's guard. Queuing the probe again would make it wait on itself. A single call may include several steps. Separate calls can still see a different active tab, so a worker needs to inspect the target again before a consequential click. Approval checks still bind the page, control and displayed values.

On this Mac, a real Astra manager and worker read a fresh forecast on a loopback page. An Opus manager delegated two separate pages and returned both readings. Each fixture saw one click per requested forecast. These checks cover the installed extension and Chitti tool path. The approval suite uses disposable pages, so it cannot establish that a live third-party site will accept a submission.

## Proven on the Mac, 2026-10-27

- A bare `codex app-server` with Chitti's Codex home drives Chrome through ChatGPT's extension. The runtime (`@oai/browser-desktop`) finds browsers as Unix sockets in `/tmp/codex-browser-use/`, one per extension host; `BROWSER_USE_BACKEND_PATHS` limits it to the listed sockets. Without it, a bot's `cua_repl` sees every Chrome with the extension, including his own.
- The extension loads into any `--user-data-dir` Chrome with CDP `Extensions.loadUnpacked` (Chrome 155, no extra flag), keeping its ID because the manifest's `key` comes from the Web Store CRX header. It needs `NativeMessagingHosts/com.openai.codexextension.json` inside that profile. It doesn't survive a restart, so Chitti loads it at every launch.
- The extension host checks the caller's audit token and code signature (OpenAI team `2DC432GLL2`, `node_repl`, `com.openai.codex*`). A relay through another process is refused with "Browser is not available"; a symlink works.
- `cua_repl` needs `_meta["x-codex-turn-metadata"]` (`session_id`, `turn_id`) on every call, and asks per site through MCP elicitation (`connector_id: "browser-use"`, `tool_name: "access_browser_origin"`). Claude Code doesn't send the metadata, and the Agent SDK's Claude Code sends a `server/discover` probe that `cua_repl` rejects before `initialize`.
- A CDP backend type exists in the runtime, but its server ships only in OpenAI's training setup.
- Extension tabs open in the background, so the window's visible tab stays `about:blank` until something brings the bot's tab forward.

Research date: **2026-10-24**. Recommendation: use the bundled Chrome integration on the real Mac, preserve its signed-in sessions, serialize desktop work, and show screenshots or Screen Sharing only when needed. **Do not yet assume that a standalone `codex app-server` client receives the desktop app's browser services, permission prompts, or secure login delivery.** Those are the main integration gaps.

This is read-only research, not a working Mac deployment. The Mac mini, macOS 26.4, `agent` vault, service account, and 45 items are user-provided facts, not independently verified. No passwords, tokens, `auth.json`, or `secrets/` were read. Only this report was written.

## Evidence and dates

Public sources below were retrieved on **2026-10-24**. An access date is not a publication date. OpenAI's living documentation generally does not show an article publication date. Where useful, a dated announcement or an immutable source revision is identified.

The public Codex source inspected was commit [`970111f6cb62cc02fe36a82ea7d71b37a2889c97`](https://github.com/openai/codex/tree/970111f6cb62cc02fe36a82ea7d71b37a2889c97), committed **2026-10-23**. The installed Windows bundled plugins all report version **26.1016.61520**. These are different evidence sets; the public source revision does not prove that the installed desktop binary implements every current schema field.

Local evidence, all inspected on 2026-10-24:

- [Codex configuration](C:/Users/kaust/.codex/config.toml), especially plugin entries and `mcp_servers.node_repl`.
- [Chrome manifest](C:/Users/kaust/.codex/plugins/cache/openai-bundled/chrome/26.1016.61520/.codex-plugin/plugin.json), [Browser manifest](C:/Users/kaust/.codex/plugins/cache/openai-bundled/browser/26.1016.61520/.codex-plugin/plugin.json), [Computer Use manifest](C:/Users/kaust/.codex/plugins/cache/openai-bundled/computer-use/26.1016.61520/.codex-plugin/plugin.json), and [unified runtime MCP definition](C:/Users/kaust/.codex/plugins/cache/openai-bundled/unified-computer-use/26.1016.61520/.mcp.json).
- Chrome/Browser packaged `docs/api.json`, `docs/confirmations.md`, `docs/browser-safety.md`, `docs/tab-claiming-chrome.md`, `docs/tab-cleanup-chrome.md`, `docs/chrome-troubleshooting.md`, and capability docs. Both bundles contain browser-client/service code. Their manifests point to `skills/`, but no physical Chrome or Browser `SKILL.md` was found in these versions. The runtime contains generated browser guidance instead.
- [Windows Computer Use skill](C:/Users/kaust/.codex/plugins/cache/openai-bundled/computer-use/26.1016.61520/skills/computer-use/SKILL.md) and its API/guidance/confirmation docs.
- [Browser settings](C:/Users/kaust/.codex/browser/config.toml), [Computer Use settings](C:/Users/kaust/.codex/computer-use/config.json), and [native-host registry](C:/Users/kaust/.codex/chrome-native-hosts-v2.json). Session contents were not needed or inspected.

The laptop configuration enables all four named plugins. Its browser settings contain `full_cdp_access_enabled = true`; this is an opt-in, not proof of per-origin approval. Computer Use's small JSON file contains UI strings and appearance settings, not a credential vault. A native-host registry entry matching plugin version 26.1016.61520 exists, but saved registration is not proof that a host process or extension is currently connected.

## 1. What the plugins provide

### Plugin and tool contracts

| Plugin | Actual purpose | Observed tool/API entry points | Important boundary |
| --- | --- | --- | --- |
| `chrome@openai-bundled` | Operates an installed Chromium browser with its existing tabs, cookies, logins, and extensions | Browser API through the persistent JavaScript runtime: `agent.browsers.list/get`, `browser.tabs.new/list/get`, `browser.user.openTabs/claimTab`, `tab.goto`, `tab.screenshot`, `tab.ax`, `tab.playwright`, `tab.cua`, optional capabilities | Targets an extension-connected browser/profile, not an isolated automation browser |
| `browser@openai-bundled` | Operates the desktop app's in-app browser, especially local apps/files | Substantially the same browser API, selecting the `iab` backend | Separate app-owned browser state, not the user's Chrome profile |
| `computer-use@openai-bundled` | Native application UI control | On this Windows installation, `node_repl` JavaScript importing `@oai/sky`; methods include `list_apps`, `list_windows`, `get_window_state`, `click`, `press_key`, `type_text`, `set_value`, `scroll`, `drag`, `activate_window` | This local bundle is explicitly Windows-specific; its API is not evidence of the Mac implementation |
| `unified-computer-use@openai-bundled` | App-managed automation runtime joining enabled surfaces | MCP server `cua_repl`, exact enabled tools `js`, `js_reset`, `turn_ended`; current externally exposed names include `mcp__cua_repl.js` and `.js_reset` | Installed configuration sets `CUA_REPL_ENABLED_SURFACES="browser"`; its name does not mean native desktop control is enabled |

The live tool catalog also exposes `mcp__node_repl__js`, `mcp__node_repl__js_reset`, and `mcp__node_repl__js_add_node_module_dir`. The older plugin manifests register cleanup hooks calling `node_repl.turn_ended`; the unified manifest calls `cua_repl.turn_ended`. These are lifecycle hooks, not purchase approvals. There is no separate observed `chrome.click` MCP tool. Clicks happen inside a JavaScript tool invocation.

The unified facade's documented browser entry points include `cua.getState()`, `cua.getBrowser(...)`, `cua.getTab(...)`, and `cua.createBrowserTab(...)`. The older `agent.browsers.*` API and this facade are different interfaces. Chitti should let Codex use the interface its installed runtime advertises rather than manufacture calls from another version.

### How Chrome is driven

**Extension plus native messaging is established.** The local native-host registry identifies `com.openai.codexextension`, an `extension-host` executable, browser-client/service paths, and an app-server executable. The setup scripts inspect Chromium NativeMessagingHosts manifests and registered extension origins. OpenAI documents extension permissions for page debugging and communication with cooperating native applications. [OpenAI browser extension documentation, accessed 2026-10-24](https://learn.chatgpt.com/docs/chrome-extension).

**CDP is also involved; it is not an alternative to the extension.** Google's `chrome.debugger` API transports DevTools Protocol commands to particular tabs. The installed Browser Use API additionally exposes an optional raw `cdp` capability with `send` and `readEvents`. The precise extension implementation was not available in the supplied plugin cache, so the exact command-by-command internal route is unverified. There is no evidence here that users must launch ordinary Chrome with `--remote-debugging-port=9222`. [Google debugger API, accessed 2026-10-24](https://developer.chrome.com/docs/extensions/reference/api/debugger); [local CDP capability](C:/Users/kaust/.codex/plugins/cache/openai-bundled/chrome/26.1016.61520/docs/capabilities/tab/cdp.md).

**Profile selection:** use the running profile in which the ChatGPT extension is installed and enabled. Browser discovery returns a browser ID, optional `profileName`, and `metadata.extensionInstanceId`; an explicit tab mention resolves to that exact extension instance. There is no basis for assuming `Default`, the most recently used Chrome profile, or a new per-thread profile. Local troubleshooting scripts can inspect a chosen profile through `CODEX_CHROMIUM_USER_DATA_DIR` / `CODEX_CHROMIUM_PREFERENCES_PATH`, but these diagnostic overrides do not establish a supported per-thread runtime profile selector. [Local tab-claiming rules](C:/Users/kaust/.codex/plugins/cache/openai-bundled/chrome/26.1016.61520/docs/tab-claiming-chrome.md); [local troubleshooting](C:/Users/kaust/.codex/plugins/cache/openai-bundled/chrome/26.1016.61520/docs/chrome-troubleshooting.md).

### In-app browser and headless app-server

OpenAI says the built-in browser belongs to the desktop app and is unavailable in Codex CLI and the IDE extension. It maintains a separate profile. **A bare app-server process should not be treated as creating an in-app browser.** No public standalone IAB-hosting contract was found. An installed plugin, or an environment value listing `iab`, does not prove a live backend exists. [OpenAI Browser documentation, accessed 2026-10-24](https://learn.chatgpt.com/docs/browser).

There are two separate cases:

- **Desktop app absent:** IAB availability is not established and is outside the documented desktop workflow. Design Chitti as though it is unavailable until demonstrated.
- **Desktop app running but no visible window:** background browser work is supported in the packaged guidance, but attachment of Chitti-owned app-server threads to that running app's IAB is **unknown**. Hidden tabs and a headless host are different things.

For real Chrome, the extension can operate in the background, but standalone Chitti app-server attachment is likewise **not proven** by these docs. Local configuration passes app-owned access-executor/pipe identity variables and native runtime paths. That is evidence of required integration, not a portable setup recipe. Keep the desktop app installed and running for the initial Mac proof; do not promise it can be removed later.

## 2. Several bots at once

**Parallel background Chrome tabs are a documented product capability.** OpenAI's May 4–8, 2026 release summary says the Chrome extension can work across tabs concurrently without taking over the browser. That supports parallel browser work, but it does not explicitly certify two independently launched app-server clients sharing one profile. [Dated OpenAI release summary, accessed 2026-10-24](https://learn.chatgpt.com/docs/whats-new).

The packaged API is session-aware: `browser.nameSession(...)`, agent-created tabs, explicit claims of user tabs, and turn-end cleanup. Unmarked agent-created Chrome tabs close at turn end; unmarked claimed user tabs are released and remain open. Use `markHandoff()` before waiting for a login/approval and reapply it on later turns if needed. Use `markDeliverable()` for a completed result that must remain open. [Local cleanup contract](C:/Users/kaust/.codex/plugins/cache/openai-bundled/chrome/26.1016.61520/docs/tab-cleanup-chrome.md).

**Locking evidence has limits.** The source includes caller/session tab acquisition and claiming, but the explicit documented sentence allowing only one caller per tab is in the **Dot** backend's guidance. It must not be presented as proof of Chrome's locking semantics. No authoritative Chrome lock scope, fairness, timeout, cross-process exclusion, or profile-wide lock guarantee was found. Treat simultaneous control of the same tab as unsupported for Chitti, regardless of whether the runtime rejects or interleaves it.

| Arrangement | Assessment for Chitti |
| --- | --- |
| Two bots, separate tabs in one profile | Plausible intended product use; verify actual app-server attachment and tab ownership on the Mac |
| Two bots, same tab | Serialize the complete interaction; never interleave observation and action |
| Two windows in one profile | Organizes UI, but shares cookies, storage, login state, extension state, and account identity |
| Separate Chrome profiles with extension installed in each | Browser discovery can distinguish connected instances; deterministic selection by returned ID is possible in the API model, but full simultaneous Mac/app-server behavior remains untested |
| One thread asks for an arbitrary new profile at launch | No documented Browser Use profile-provisioning API found |

The optional `management` capability supports normal window creation and moving a tab to a window, subject to restrictions. It does not create profiles. A window-per-bot convention is therefore organization, not isolation. [Local management capability](C:/Users/kaust/.codex/plugins/cache/openai-bundled/chrome/26.1016.61520/docs/capabilities/browser/management.md).

What can break even with separate tabs: one bot logs out or switches the account used by another; shared carts and server-side records change; OAuth popups appear outside the original tab; browser permission dialogs and password-manager UI need attention; a user closes or navigates a claimed tab; lifecycle cleanup closes an unmarked blocked task. Different profiles reduce browser-state interference but do not isolate actions on the same remote account.

Recommendation: begin with one Chitti Chrome profile, explicit tab ownership by thread ID, and a Chitti lease for shared account workflows. Parallelize unrelated tab work after a Mac smoke test. Hold a broader lease whenever a task enters native UI, authentication, or a human handoff. These leases are Chitti orchestration, not new browser tools.

## 3. Computer use on one Mac desktop

**Do not transfer Windows cursor behavior to macOS.** The local Windows skill uses SendInput, UI Automation, and Windows.Graphics.Capture; its input methods automatically activate the target window. OpenAI explicitly describes Windows as foreground control that moves the pointer. The same documentation describes macOS as supporting scoped work in the background while the person works elsewhere. It requires macOS Screen Recording and Accessibility permissions. The exact Mac cursor-injection and focus behavior was not established from the Windows artifacts. [OpenAI Computer Use documentation, accessed 2026-10-24](https://learn.chatgpt.com/docs/computer-use).

Thus, “always takes the real cursor and requires foreground on Mac” is **not supported**. “Every bot gets an independent desktop” is also **not supported**. App-local UI, shared menus, clipboard state, dialogs, and authentication still deserve coordination on this one Mac.

A person can watch a Mac using Screen Sharing's Observe mode without driving its pointer. This is the natural blocked-task viewing path; compatibility with this exact Codex/Mac configuration still needs a live check. Before switching to Control mode to solve a login/passkey, Chitti should pause all desktop automation and any browser work touching that account. [Apple Screen Sharing guide, accessed 2026-10-24](https://support.apple.com/guide/mac-help/share-the-screen-of-another-mac-mh14066/mac).

Implement a single machine-level desktop lease initially: bot acquires it before native UI; keep it through the full observe-act-verify sequence; human takeover preempts it; resume only after the human releases control and the bot observes fresh state. Do not release between a screenshot and its corresponding click. Serialize two Computer Use tasks against the same application. OpenAI specifically warns against parallel tasks in the same app. [OpenAI computer-use workflow guide, accessed 2026-10-24](https://learn.chatgpt.com/use-cases/use-your-computer-with-codex).

Locked use is an explicit macOS opt-in, not a feature that a generic app-server client should assume it inherits. OpenAI describes temporary unlocking scoped to trusted active Computer Use turns, display covers, and relocking when local input is detected. How Screen Sharing interacts with those protections on macOS 26.4 is **unknown**. Test viewing and handoff separately from ordinary unlocked use.

## 4. Approvals and Chitti's purchase/submission gate

### Exact app-server requests

The current public [`ServerRequest` union](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/ServerRequest.ts) includes these relevant method names:

| Exact method | What it actually means |
| --- | --- |
| `item/commandExecution/requestApproval` | A command-execution approval; not a universal browser-action checkpoint |
| `item/fileChange/requestApproval` | A proposed file change |
| `item/permissions/requestApproval` | A request for network/filesystem permissions, as confirmed by `RequestPermissionProfile`; not a native app/site permission type |
| `item/tool/requestUserInput` | Agent questions, including approval-like questions; contains `threadId`, `turnId`, `itemId`, `questions`, and current schema field `isBlocking` |
| `mcpServer/elicitation/request` | MCP server form/URL requests; includes `serverName`, `threadId`, nullable `turnId`, and a mode-specific payload |
| `item/tool/call` | A client-implemented dynamic tool call; Chitti can implement its own approval tool here, or use its own MCP server |

Legacy `execCommandApproval` and `applyPatchApproval` also remain in the union. There is **no** public `browser/requestApproval`, `computerUse/requestApproval`, or `purchase/requestApproval` in that union.

Some prose documentation calls the question method `tool/requestUserInput`; the actual current wire method is **`item/tool/requestUserInput`**. Pin to the schema generated by the deployed app-server version. Handle blocking approval requests as blocking; never resolve purchases on a timer or infer consent from silence. [Question schema](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/ToolRequestUserInputParams.ts).

MCP elicitation supports `form`, `openai/form`, the current compatibility spelling `openaiForm`, and `url`. The response has `action: "accept" | "decline" | "cancel"`, `content`, and optional metadata. Advertise `mcpServerOpenaiFormElicitation` when supporting OpenAI extended forms. Secret forms need a private rendering/handling path, not insertion into the chat transcript. [Request schema](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/McpServerElicitationRequestParams.ts); [app-server documentation, accessed 2026-10-24](https://learn.chatgpt.com/docs/app-server).

**Unknown:** which native app/site access and secure credential prompts, if any, the proprietary desktop browser services forward through that public JSON-RPC connection. Local browser-service code uses an access IPC named `browser/access`, together with `BROWSER_USE_ACCESS_PIPE_PATH`, executor identity, and verifying identity. That internal name is not proof of a public app-server method. Do not claim all desktop approvals reach Chitti until an actual Mac trace proves it.

### Codex's confirmation behavior

The installed browser confirmation policy instructs the model to obtain action-time confirmation for financial transactions and representational submissions, plus sensitive-data transmission, deletion, access changes, and other risky operations. It treats typing sensitive data into a form as transmission. It distinguishes ordinary site/login permission from approval of consequential actions. Its “no confirmation” category includes cookie consent and accepting terms/privacy policy during account creation; therefore Chitti's desired terms handoff needs an additional explicit instruction. [Installed browser confirmation policy](C:/Users/kaust/.codex/plugins/cache/openai-bundled/chrome/26.1016.61520/docs/confirmations.md).

These are behavioral instructions, not proof of a deterministic detector before each click. An allowed website is not a preapproved purchase. Automatic approval review is another layer: OpenAI's “Approve for me” routes eligible requests to automatic review. For Chitti's human-only business approvals, keep that workflow separate from any automatically reviewed technical permissions. [OpenAI permission modes, accessed 2026-10-24](https://learn.chatgpt.com/docs/permission-modes).

### BrowserUseConfig and per-origin restrictions

The public `BrowserUseConfig` has `allow_history_access`, `default_origin_policy`, and `origins`. Its local origin policy has exactly these four capability fields, each nullable `allow`/`deny`:

| Field | Effect of a deny |
| --- | --- |
| `access` | Blocks agent Browser Use for that origin |
| `downloads` | Blocks browser downloads there |
| `uploads` | Blocks browser uploads there |
| `full_cdp_access` | Blocks full debugging access there |

Origins include scheme, host, and optional port, not `/checkout` paths. Normal HTML form submission is not the same capability as file upload. `uploads="deny"` therefore does **not** mean “cannot click Buy.” A merchant may also redirect to payment or identity-provider origins that need separate access. [Immutable BrowserUseConfig](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/BrowserUseConfig.ts); [origin policy schema](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/BrowserUseOriginPolicyConfig.ts).

`allow` permits the normal permission checks to continue; it does not grant blanket approval. A policy `deny` is a restriction, not an “ask me” setting that a routine approval dialog overrides. Managed denies win over user allows. Managed requirements additionally support controls for automatic review, persistent approvals, and approval lifetime. Do not copy those extra managed-only fields into the four-field local policy schema. [OpenAI configuration reference, accessed 2026-10-24](https://learn.chatgpt.com/docs/config-file/config-reference).

### How Chitti should gate purchases and submissions

1. Give every bot an explicit rule to stop before purchasing, submitting, sending, accepting terms, or transmitting newly supplied sensitive data. Preparing the action must stop before transmission, including forms that autosave while typing.
2. Have the bot call a Chitti approval tool with destination origin/account, exact action, data to be sent, amount/currency where relevant, and a recent non-secret screenshot. The tool stores a pending request and waits for Kausthubh in Chitti.
3. Return approval only for that concrete request, bound to the thread, task, and action details. Changed amount, destination, account, or payload requires fresh approval. Cancellation/expiry means no execution.
4. Keep the relevant tab/account lease while waiting, mark the tab for handoff, and reobserve immediately before acting. Verify the resulting receipt or submitted state before reporting success.

This creates a practical human approval workflow while retaining built-in browser tools. **It does not create a hard security boundary if the model can ignore the rule and still invoke a general browser JavaScript tool.** One JavaScript invocation can contain several browser actions. Tool-call notifications are not a guaranteed pre-action veto interface.

For a strict guarantee without implementing/intercepting browser control, let the human make the final consequential action after Chitti approval, while the bot is paused. A future automatic final click needs a verified enforcement hook or action-level broker; no such public contract was established here. Restricting an entire origin can help with a separate payment origin, but cannot distinguish research from checkout on the same origin.

## 5. Login choices and password exposure

### A. 1Password extension in the selected Chrome profile

This is the closest fit to “use existing tools, no new browser implementation.” After a human signs into and unlocks the 1Password extension, a user can choose an inline suggestion or Open & Fill. Whether Codex's exact Chrome backend can interact with every extension-owned inline/pop-up UI needs a Mac test. A locked extension or biometric challenge remains a handoff. [1Password save/fill documentation, accessed 2026-10-24](https://support.1password.com/save-fill-passwords/).

**Clicking fill need not put a password in a tool argument or model response. It does not establish that the password is inaccessible to the model afterward.** A masked password field hides rendered characters, not necessarily its DOM value, page script access, debugging output, or a site's reveal control. Whether this Codex backend redacts all those paths after ordinary 1Password autofill was not established. Do not test that by extracting a real password. 1Password places its Autofill security boundary at the fill action, and its documentation warns about page-side exposure. [1Password Autofill security, published 2026-08-17, accessed 2026-10-24](https://support.1password.com/browser-autofill-security/).

Disable automatic form submission where a separate review is required. A normal login submission can be separately authorized, but autofilling an identity or card can transmit data before any later Submit click. Also disable automatic sign-in to the 1Password web vault in the bot profile. A full human account merely containing an `agent` vault is not a vault-only security boundary; the service account's restricted vault access does not constrain a separately unlocked human browser extension. [1Password AI-assisted browsing advisory, published 2026-01-30, accessed 2026-10-24](https://1password.com/blog/security-advisory-for-ai-assisted-browsing-with-the-1password-browser).

### B. `fill_login(site)` backed by the service account

Service accounts provide vault-scoped machine access through supported CLI/SDK workflows. They are not documented as a way to sign into the ordinary 1Password browser extension. The service-account token belongs in a trusted process, never the bot's environment, prompt, tool result, or logs. [1Password Service Accounts, accessed 2026-10-24](https://developer.1password.com/docs/service-accounts/); [CLI authentication and supported commands, accessed 2026-10-24](https://developer.1password.com/docs/service-accounts/use-with-1password-cli/).

An MCP tool can retrieve a secret internally and return only status. The unresolved part is **delivery into the built-in Chrome session**. No supported external API was found for Chitti's MCP server to invoke another plugin's live tab handle, or to pass a service-account secret into the Chrome extension's fill mechanism. A second CDP client, custom extension, or custom input helper would be new browser/credential tooling and conflicts with the stated scope.

There is a useful existing capability: `await tab.capabilities.get("browserAuth")`, followed by `browserAuth.request(...)`. Its documented flow validates the visible form, collects credentials through a secure user form, fills/submits without returning values, and returns non-secret status. It also describes native credential observation protections. **There is no documented service-account or 1Password item argument.** Availability must be discovered per backend; the presence of the docs in both bundles does not prove a connected Chrome session supports it. [Installed secure authentication capability](C:/Users/kaust/.codex/plugins/cache/openai-bundled/chrome/26.1016.61520/docs/capabilities/tab/browserAuth.md).

The installed rules prohibit entering secret login values through model-visible Playwright, vision, or other general tool arguments. If secure authentication is unavailable, use the supported human handoff rather than returning the password to the agent. A `submitted` status also requires visible signed-in verification; it is not itself a successful-login receipt.

Do not confuse two real 1Password integrations with this missing bridge. Its Codex Environments MCP integration handles runtime developer secrets, and its explicit zero-exposure browser integration is announced for **Claude**. Neither source establishes unattended service-account login injection into Codex Chrome. [Codex integration announcement, 2026-05-20](https://1password.com/press/2026/may/openai-codex-integration); [1Password for Claude announcement, 2026-07-16](https://1password.com/blog/1password-for-claude).

### C. Save logins in Chrome

Chrome can save passwords locally or in a Google account and offer autofill. That removes a 1Password unlock from some flows, but creates another credential store and does not retain the service account's vault boundary or access reporting. Autofill still does not prove model-inaccessible secrets; OS reauthentication may also interrupt a task. Saving passwords through Browser Use itself requires action-time confirmation under the installed policy. [Google Password Manager documentation, accessed 2026-10-24](https://support.google.com/chrome/answer/95606); local confirmation policy above.

**Recommendation: A, with a restricted credential identity if available, plus existing sessions and human/`browserAuth` handoff for blocked authentication.** This changes the authentication arrangement from “service account alone fills every site”; disclose that limitation. Prefer an account actually entitled only to the needed vault over a display filter on a broad personal account. Do not implement B by quietly adding a second automation stack, and do not duplicate the vault into Chrome as the default.

If “service account only, fully automatic, never model-visible passwords” is mandatory, none of A/B/C is verified to satisfy all three with the currently established built-in interfaces. That requirement remains an integration issue, not something this report can honestly mark solved.

## 6. Watching when blocked and streaming

**Screenshots are available.** The bundled API specifies `tab.screenshot(...) -> Uint8Array`, and its screenshot guidance specifies JPEG. The unified JavaScript runtime can emit image content. At the app-server layer, completed `mcpToolCall` items can contain `result.content`, including MCP image content represented as JSON. Chitti can render images that are actually emitted in its connected thread; merely calling a screenshot function without emitting it does not guarantee an image reaches the client. [Local screenshot guidance](C:/Users/kaust/.codex/plugins/cache/openai-bundled/chrome/26.1016.61520/docs/screenshots.md); [app-server MCP result schema](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/McpToolCallResult.ts); [thread item schema](https://github.com/openai/codex/blob/970111f6cb62cc02fe36a82ea7d71b37a2889c97/codex-rs/app-server-protocol/schema/typescript/v2/ThreadItem.ts).

Use an on-demand screenshot, site/title, and blocker explanation in the Chitti chat. This avoids building a stream for routine progress, but no latency, bandwidth, or token-cost measurements were made. Suppress authentication-stage captures when the secure runtime restricts observation; do not bypass those protections for a nicer status card. If an output is a Mac-local file/resource reference rather than inline image data, Chitti must transfer it through an authorized artifact path; the remote chat cannot open an arbitrary Mac filesystem path.

When actual interaction is needed, pause the bot, reveal the relevant Chrome window/tab, and view the real Mac through Screen Sharing. Observe mode is sufficient for looking; transfer Control only for the blocking action, then resume from fresh state. A virtual display supplies a visible screen, not an independent bot session or credential protection mechanism. Screen Sharing from this Windows laptop, including the chosen client and network route, was not configured or tested.

**Reverse-engineering IAB streaming is not justified for this requirement.** It would involve identifying the proprietary desktop renderer/browser host, tab/session routing, IPC authentication and permission checks, the capture or surface-rendering path, and lifecycle behavior; then safely exporting frames and possibly translating input across versions. Public `openai/codex` source does not provide a documented remote IAB video endpoint. This is an engineering estimate of the work involved, not a claim that a hidden streaming protocol has been located.

The easier path is built-in screenshots for a status card plus ordinary Screen Sharing for the rare human intervention. It preserves the “one real desk” model and does not require Chitti to become a browser host.

## Required Mac proofs before implementation claims

1. Run Chitti's actual app-server client with the intended bundled plugins. With the desktop app running, discover real Chrome, open a harmless page, emit a screenshot, and observe exactly which prompts reach Chitti versus only the desktop app. Repeat with the app closed to settle the headless question.
2. Start two harmless threads against separate tabs. Verify routing, user takeover, tab claims/conflicts, turn-end cleanup, and restart recovery. Repeat with two extension-enabled profiles if profile isolation is needed.
3. Use a dummy login, not any of the 45 real items, to test 1Password UI fill and secure `browserAuth` availability. Verify non-exposure through the supported observation contract without extracting real secrets.
4. Exercise Chitti's approval flow against a test site with a harmless fake checkout. Verify that decline, timeout, changed amount, changed origin, and human takeover cannot accidentally resume the prepared action. Distinguish an instruction-following demonstration from a hard enforcement guarantee.
5. Check native Computer Use, Observe-mode Screen Sharing, control handoff, virtual-display behavior, and locked use on the actual macOS 26.4 host. The Windows plugin inspection cannot substitute for this.

## Status and eight-line summary

**ISSUES**

1. Chrome uses the installed browser profile through an extension and native host; CDP is also part of its capabilities.
2. The in-app browser is desktop-app-owned; standalone app-server hosting and attachment remain unverified.
3. Parallel Chrome tabs are documented, but cross-client locking and profile isolation need a Mac proof.
4. macOS supports background Computer Use; serialize native UI and pause bots for human control.
5. Public app-server requests cover questions, MCP forms, commands, files, and permissions, not every browser action.
6. Chitti can add explicit approvals, but a hard purchase/submit guarantee needs enforcement or the human's final click.
7. Prefer scoped 1Password extension use; service-account-to-Codex secure autofill is not an established integration.
8. Emit blocked-state screenshots and use Screen Sharing; avoid reverse-engineering an IAB stream.

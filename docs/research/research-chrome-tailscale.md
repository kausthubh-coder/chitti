# Chrome and Tailscale design research

Research date: 2026-10-24. Target: a personal agent on a Mac mini, macOS 26.4, current stable Chrome. This is source research, not a test on that Mac. No installed Chrome or Tailscale version was inspected. `main`, `HEAD`, and tip-of-tree sources are moving implementation evidence, not proof that a feature has shipped in the target stable build. Source dates below are publication/validation dates where displayed; otherwise **undated**. Retrieval date is not a source date.

## Part A: Chrome

### 1. One owner per user data directory

**Two independent running Chrome browser instances cannot share one user data directory.** Chromium's `ProcessSingleton` explicitly scopes the singleton to that directory. A second launch can forward its command line to the existing browser and exit; it is not another independent owner. The POSIX implementation documents `SingletonLock`, a socket, and a cookie. Its introductory explanation is Linux-specific, so do not treat that description as a complete specification of macOS locking. [Chromium singleton interface, undated](https://github.com/chromium/chromium/blob/main/chrome/browser/process_singleton.h); [POSIX implementation, undated](https://chromium.googlesource.com/chromium/src/+/HEAD/chrome/browser/process_singleton_posix.cc).

Playwright explicitly prohibits multiple launches with the same `userDataDir`. `launchPersistentContext` launches persistent storage and returns its sole context; closing that context closes the browser. Use one launcher/owner and attach task controllers to the running browser. Separate independent launches need separate directories. [Playwright BrowserType, undated](https://playwright.dev/docs/api/class-browsertype#browser-type-launch-persistent-context).

The Chrome 136 premise is correct: both remote debugging port and pipe switches require a nonstandard `--user-data-dir` for regular Chrome. Merely specifying the normal default directory does not satisfy this. Chrome recommends Chrome for Testing for automation. [Chrome announcement, 2025-03-17](https://developer.chrome.com/blog/remote-debugging-port).

### 2. Windows organize tasks; they do not isolate sessions

Within the same regular profile/context, windows do not create separate cookie or localStorage stores. Browser contexts are the isolation boundary exposed by Puppeteer; popups inherit their opener's context. Thus same-origin top-level task pages ordinarily share login state. [Puppeteer BrowserContext, undated](https://pptr.dev/api/puppeteer.browsercontext). Chromium stores service-worker registrations and scripts in profile storage; registration scope determines which pages a worker controls. [Chromium service-worker implementation, undated](https://chromium.googlesource.com/chromium/src/+/master/content/browser/service_worker/README.md).

This is not a claim that every iframe shares every store: Chrome partitions third-party storage and communications by origin and top-level site, with further ancestor considerations. [Chrome storage partitioning documentation, undated](https://developer.chrome.com/docs/privacy-sandbox/storage-partitioning). Nor should sessionStorage be treated as the shared persistent login store: Playwright distinguishes it from reusable cookies/localStorage/IndexedDB state. [Playwright authentication documentation, undated](https://github.com/microsoft/playwright/blob/main/docs/src/auth.md).

The following are design inferences from those storage boundaries, not verified product behavior:

| Scenario | Consequence |
| --- | --- |
| Two tasks using the same Gmail account | The browser session can be shared. Independent pages are possible, but simultaneous edits, deletes, labels, and account-wide settings still affect the same mailbox. No guarantee of conflict-free concurrent Gmail workflows was found. |
| Two Cloudflare accounts | A window alone cannot isolate any shared login cookie. Whether Cloudflare supports concurrent identities through its own account switcher is **unknown in this research**. Use separate contexts/profiles if genuinely independent sessions are required. |
| Moodle configured to invalidate sessions | Exact behavior depends on the deployment and authentication configuration and is **unknown**. A second tab reusing one cookie is not necessarily a second login. Separate profiles cannot defeat a server policy that invalidates another session for the same account. |
| Either task signs out or changes shared authentication state | Other task pages may lose authentication. Windows do not protect them. |

Recommendation, inferred from the shared state model: schedule conflicting writes and login/logout operations per site/account. A window per task provides a useful UI boundary, not a security boundary.

### 3. Two Google web accounts do not automatically require two profiles

Google explicitly supports signing into multiple Google accounts at once and switching using the account menu. It warns that a new window can ambiguously use default-account settings. Therefore two Google accounts alone are not a reason to require another Chrome profile. [Google Account Help, undated](https://support.google.com/accounts/answer/1721977?hl=en).

Web multi-login and browser sign-in/sync are distinct concepts. Chromium describes local profiles that do not require sync and profile-specific windows in one browser instance. The page is an old design document, so its historical sync details should not be used as current UI instructions. [Chromium multiple users design, undated](https://www.chromium.org/user-experience/multi-profiles/).

**Unknown:** a supported universal contract for `/u/0`, `/u/1`, or `authuser` across all Google products. The official multi-login help does not specify those URL patterns or stable numbering. Select the account and verify the visible identity in each task; do not store a numeric slot as an immutable account identity. Separate profiles remain useful when account selection is unreliable or the user wants independent sign-outs.

### 4. CDP browser contexts are a temporary isolation option

`Target.createBrowserContext` creates an empty context, described by CDP as similar to incognito with multiple contexts permitted. It returns `browserContextId`; pass it to `Target.createTarget`, optionally with `newWindow: true`. `disposeOnDetach` controls disposal when the debugging session disconnects. [CDP Target definition, undated](https://github.com/ChromeDevTools/devtools-protocol/blob/master/pdl/domains/Target.pdl).

It does not inherit the default context's cookies/cache. Puppeteer states that non-default Chrome contexts are incognito and have isolated storage. These are suitable for temporary per-task sessions, not disk-persistent profiles that retain the user's already established logins after restart. The API offers no persistent-profile-directory parameter. [Puppeteer createBrowserContext, undated](https://pptr.dev/api/puppeteer.browser.createbrowsercontext); [Puppeteer BrowserContext, undated](https://pptr.dev/api/puppeteer.browsercontext).

Recommendation: use a temporary context for a task that needs clean authentication, accepting a new login; use another persistent profile/directory when that second identity must survive restarts. This is a design recommendation based on the preceding API contracts.

### 5. Live view and background rendering

`Page.startScreencast` is a per-page experimental CDP command. It emits compressed `screencastFrame` events; consumers acknowledge frames with `Page.screencastFrameAck`. CDP also exposes `screencastVisibilityChanged`. This is page content, not a macOS desktop/window-chrome capture. [CDP Page definition, undated](https://github.com/ChromeDevTools/devtools-protocol/blob/master/pdl/domains/Page.pdl).

Chromium's macOS occlusion design explicitly distinguishes covered/other-desktop windows from visible windows and describes hiding renderer widgets to drop resources. It also distinguishes background capture from ordinary visibility. This is historical architecture evidence, not a measured current-stable result. [Mac window occlusion design, undated](https://www.chromium.org/developers/design-documents/mac-occlusion/).

Chrome documents background restrictions including suppressed animation callbacks and timer throttling. A separate window does not itself promise foreground scheduling. That document describes Chrome 57, so its precise timer budgets are not asserted for today's Chrome. [Chrome background-tab policy, 2017-03-09](https://developer.chrome.com/blog/background_tabs).

Both retrieved launcher sources include these defaults:

| Flag | Intended effect |
| --- | --- |
| `--disable-background-timer-throttling` | Disable background timer throttling. |
| `--disable-backgrounding-occluded-windows` | Prevent an occluded window from causing foreground content to be backgrounded. |
| `--disable-renderer-backgrounding` | Disable renderer-process backgrounding; this is not a promise that every compositor surface remains visible. |

Sources: [Puppeteer ChromeLauncher, undated](https://github.com/puppeteer/puppeteer/blob/main/packages/puppeteer-core/src/node/ChromeLauncher.ts), [Playwright Chromium switches, undated](https://github.com/microsoft/playwright/blob/main/packages/playwright-core/src/server/chromium/chromiumSwitches.ts), [Chrome tooling flag guide, undated](https://github.com/GoogleChrome/chrome-launcher/blob/main/docs/chrome-flags-for-tools.md). These are launch defaults, not flags automatically added by attaching CDP to an already running manually launched browser. Playwright cautions that connecting to a browser launched with different arguments can affect functionality. [Playwright BrowserType, undated](https://playwright.dev/docs/api/class-browsertype#browser-type-connect-over-cdp).

Other flags need care. `CalculateNativeWinOcclusion` is explicitly a **Windows** feature in the tooling guide, not a macOS fix. Playwright also disables `PaintHolding`; Puppeteer uses `--allow-pre-commit-input`. Neither establishes a guarantee for minimized windows. Do not copy an entire test launcher's flags into a signed-in daily agent profile without reviewing effects on sync, extensions, keychain, and browser services. Sources are the three launcher/flag links above, all undated.

**Unknown:** whether every background, fully occluded, minimized, off-screen, other-Space, display-disconnected, or screen-locked window continuously screencasts on macOS 26.4/current stable. Chromium's retrieved handler starts a video consumer and reports visibility; that code does not establish an unconditional OS-level guarantee. Its screenshot path separately forces frame production, which must not be misread as proof about screencast. [Chromium PageHandler, undated](https://github.com/chromium/chromium/blob/main/content/browser/devtools/protocol/page_handler.cc).

Acceptance test proposal: animate a counter in each task window, collect and acknowledge each stream, then cover, background, minimize, move off-screen, change Spaces, lock the screen, and disconnect the display. Verify advancing content, not merely repeated last frames. Run on the exact installed build before promising always-live task views. No such test ran here.

### 6. Google automation sign-in blocks

Google says it may block browsers controlled by software automation, alongside unsupported extensions, disabled JavaScript, and embedded browsers. It does **not** publish a deterministic trigger list. [Google supported-browser help, undated](https://support.google.com/accounts/answer/7675428?co=GENIE.Platform%3DDesktop&hl=en).

The Chrome tooling guide documents `navigator.webdriver = true` for `--enable-automation`, headless, remote debugging pipe, and specifically remote debugging port **0**. That is evidence about a browser-exposed signal, not proof of Google's login decision. A fixed nonzero debugging port is not documented there as setting that signal. Whether simply attaching CDP during login causes a Google block is **unknown**. [Chrome tooling flag guide, undated](https://github.com/GoogleChrome/chrome-launcher/blob/main/docs/chrome-flags-for-tools.md).

Manual sign-in before attaching is a reasonable provisioning experiment, but **no official Google guarantee or documented Google workaround endorsing that exact sequence was found**. General persistence and reuse of authenticated state are documented by Playwright. Sessions can expire and require reauthentication. Do not promise that manual login, removing `--enable-automation`, or hiding `webdriver` prevents rejection. [Playwright authentication guidance, undated](https://github.com/microsoft/playwright/blob/main/docs/src/auth.md).

### 7. Crash scope and memory

Correct the phrase "one Chrome process" to **one browser instance with a process tree**. Chromium uses browser, renderer, GPU, and other processes. A renderer crash affects the tabs/frames in that renderer, rather than necessarily all windows. Renderer sharing means the boundary is not guaranteed to be exactly one tab or one task. [Chromium architecture, undated](https://www.chromium.org/developers/design-documents/multi-process-architecture/); [process model and Site Isolation, undated](https://chromium.googlesource.com/chromium/src/+/HEAD/docs/process_model_and_site_isolation.md).

A browser-process crash takes down the app, creating a shared failure point across its task windows. Separate browser instances reduce that shared browser-process dependency. [Chromium stability documentation, undated](https://github.com/chromium/chromium/blob/main/docs/stability.md).

**Unknown:** an official memory figure for N task windows in one instance versus N instances with separate user data directories on this Mac. Architectural inference: separate instances duplicate browser-level infrastructure and profile caches, but workload, renderer reuse, extensions, GPU behavior, and shared OS pages prevent an honest fixed saving or per-instance estimate. No benchmark ran, and no numeric memory claim is made.

### 8. Profile subdirectories versus separate user data directories

A user data directory contains profile subdirectories such as `Default` and `Profile 1`. They are not interchangeable terms. [Chromium user data directory documentation, undated](https://chromium.googlesource.com/chromium/src/+/HEAD/docs/user_data_dir.md).

Multiple profile-specific windows can coexist inside one instance. They keep separate profile state but share its browser lifetime. The directory-level singleton still prevents independently launching two browser instances against that same parent directory, even when they request different profiles. [Chromium multiple users design, undated](https://www.chromium.org/user-experience/multi-profiles/); [singleton interface, undated](https://github.com/chromium/chromium/blob/main/chrome/browser/process_singleton.h).

For independent browser owners and debugging endpoints, use distinct nondefault user data directories and distinct debugging ports. Separate directories are Chromium's documented parallel-instance approach. [Chromium profile creation guide, undated](https://www.chromium.org/developers/creating-and-using-profiles/). **Unknown:** a stable supported CDP contract for enumerating/creating/selecting all persistent Chrome UI profiles in one instance. `Target.createBrowserContext` creates an incognito-like context, not `Profile 2`. Do not depend on a second launch retroactively changing the existing browser's debugging flags. [CDP Target, undated](https://github.com/ChromeDevTools/devtools-protocol/blob/master/pdl/domains/Target.pdl).

### Chrome verdict, five lines

1. Confirm one dedicated nondefault user data directory, owned by one browser instance, with a window per task. Sources: Chrome remote-debugging announcement, 2025-03-17, and singleton interface above, undated.
2. Treat windows as organization only; serialize conflicting site/account operations. Source: Puppeteer BrowserContext above, undated; scheduling is a recommendation.
3. Correct the Google exception: web multi-login can handle two accounts; add persistent isolation when actual session conflicts require it. Source: Google multi-login help above, undated.
4. Use CDP contexts for temporary clean sessions, not inherited or durable logins. Sources: CDP Target and Puppeteer BrowserContext above, undated.
5. Accept shared browser-crash scope; leave minimized-window live view and Google automated-login success unproven pending target-machine tests. Sources: Chromium stability and PageHandler above, undated.

## Part B: Tailscale Services

### 1. Requirements, approval, and plan

Services require a tagged host, Tailscale 1.86.0+, and Owner/Admin/Network admin setup permissions. First define `agent`, endpoint `tcp:443`, in the admin console. Approve its host manually or automatically; separately grant client access. User-authenticated hosts are ineligible. [Services documentation, validated 2026-10-07](https://tailscale.com/docs/features/tailscale-services).

No prescribed tag name exists. Define a host tag and its owners, then apply it to the Mac. Tags replace user identity. [Tags documentation, validated 2025-12-04](https://tailscale.com/docs/features/tags). Example policy additions below, merged into the existing policy rather than replacing it:

```json
{
  "tagOwners": { "tag:agent-host": ["autogroup:admin"] },
  "autoApprovers": {
    "services": { "svc:agent": ["tag:agent-host"] }
  },
  "grants": [
    { "src": ["YOUR-TAILSCALE-LOGIN"], "dst": ["svc:agent"], "ip": ["tcp:443"] }
  ]
}
```

Tag/login values are placeholders. Auto-approval is optional; grants control access. [Services policy examples, validated 2026-10-07](https://tailscale.com/docs/features/tailscale-services).

Services are GA and available on all plans, including Personal, with up to **10 services**. The GA announcement also describes a temporary beta-usage exception; do not infer unlimited current usage from the older beta announcement. [GA announcement, 2026-02-19](https://tailscale.com/blog/services-ga). Current pricing lists Personal as free with 50 included tagged resources; service count and tagged-resource allowance are different limits. Exact accounting for this tailnet's existing usage is **unknown**. [Pricing, undated](https://tailscale.com/pricing).

Use clients 1.94.1+ to avoid accepting subnet routes, per the GA announcement. Services docs say 1.94+; conservatively use 1.94.1+. Older Linux clients through 1.93 need `tailscale set --accept-routes`. [GA announcement, 2026-02-19](https://tailscale.com/blog/services-ga); [Services documentation, validated 2026-10-07](https://tailscale.com/docs/features/tailscale-services).

### 2. Hostname and HTTPS

Yes: `agent` produces `https://agent.taile36082.ts.net/`, assuming that unverified tailnet suffix. [Services documentation, validated 2026-10-07](https://tailscale.com/docs/features/tailscale-services). Serve provisions TLS automatically, requiring tailnet HTTPS enabled through its consent flow. [Serve documentation, validated 2026-01-20](https://tailscale.com/docs/features/tailscale-serve).

### 3. What tagging changes

Tagging replaces the Mac's user ownership/identity; it does not preserve both identities. User-based permissions and `autogroup:self` assumptions must be reviewed. First tag authentication disables node-key expiry by default; the expiry setting can subsequently be changed. [Tags documentation, validated 2025-12-04](https://tailscale.com/docs/features/tags).

Taildrop cannot send to or from tagged nodes. [Taildrop documentation, validated 2026-01-05](https://tailscale.com/docs/features/taildrop). Tagged devices cannot use Tailscale SSH to connect to user-owned devices according to the tags guide. This does not mean ordinary OpenSSH over Tailscale IP connectivity is inherently disabled; that path still needs network policy and SSH-server authentication. The latter is an architectural distinction, not a tested configuration. [Tags documentation, validated 2025-12-04](https://tailscale.com/docs/features/tags).

Tagging is a Tailscale network-identity change, not a macOS login-account change. Recommendation: if keeping the mini as a personal Taildrop/user-owned device matters more than a service-specific hostname, use plain Serve below.

### 4. Multiple names or a shared path

A single node can host configurations for multiple Services. Define and approve `agent` and `desktop` independently, then use separate `--service` values and backend ports. The CLI exposes all-service configuration operations. [Serve CLI reference, validated 2026-01-26](https://tailscale.com/docs/reference/tailscale-cli/serve).

Plain Serve can instead mount the agent under the device hostname:

```sh
tailscale serve --bg --https=443 --set-path=/agent http://127.0.0.1:PORT
```

Expected URL, assuming the node name and tailnet suffix are correct: `https://mac-mini.taile36082.ts.net/agent/`. Plain Serve does not require the Services host-definition/approval workflow. `--set-path` is documented for URL mounts. [Serve CLI reference, validated 2026-01-26](https://tailscale.com/docs/reference/tailscale-cli/serve). Recommendation: verify redirects, absolute asset URLs, WebSocket paths, and cookie paths in the actual app; a proxy mount does not prove that an app supports a subpath.

### 5. Command sequence and reboot behavior

This is a proposed operator sequence, not commands executed on the mini. `PORT` and `YOUR-TAILSCALE-LOGIN` are placeholders. Existing tailnet policy must be merged, not overwritten.

1. Complete the setup and policy prerequisites above; confirm the actual tailnet suffix. Sources: Services and Serve documentation above, validated 2026-10-07 and 2026-01-20.
2. Apply `tag:agent-host` to the mini in the Machines admin console using an authorized tag owner/admin. Sources: [Tags, validated 2025-12-04](https://tailscale.com/docs/features/tags).
3. Start the actual backend listening on `127.0.0.1:PORT`, then run:

```sh
tailscale version
tailscale status
tailscale serve --service=svc:agent --https=443 http://127.0.0.1:PORT
tailscale serve status --json
```

4. Approve under Services > agent unless auto-approved. From an authorized second device, verify:

```sh
curl -v https://agent.taile36082.ts.net/
```

The command configures and advertises the endpoint. [Services setup, validated 2026-10-07](https://tailscale.com/docs/features/tailscale-services). Service mode implicitly persists in the background and resumes after reboot when Tailscale runs. [Serve CLI reboot behavior, validated 2026-01-26](https://tailscale.com/docs/reference/tailscale-cli/serve). `curl` checks HTTP/TLS, not agent actions, streaming, or reboot recovery.

**Configuration persistence is not pre-login availability.** The macOS app has a start-on-login helper. [System-policy documentation, undated](https://tailscale.com/docs/features/tailscale-system-policies). The current unattended guide says macOS runs within the user login session and that unattended mode is Windows-only. [Unattended guide, validated 2026-09-25](https://tailscale.com/docs/how-to/run-unattended).

There is a documentation tension worth preserving: the macOS variants page separately describes open-source CLI-only `tailscaled` as an option for experienced administrators doing unattended installations. It is distinct from the **Standalone GUI app**, despite the similar terminology. [macOS variants, validated 2026-01-05](https://tailscale.com/docs/concepts/macos-variants). Maintainer source includes `tailscaled install-system-daemon`, which installs a launchd daemon with `RunAtLoad`. This provides implementation evidence for that separate deployment path, not a guarantee for macOS 26.4 or the GUI app. [Darwin daemon installer, undated](https://github.com/tailscale/tailscale/blob/main/cmd/tailscaled/install_darwin.go).

For an intentionally chosen CLI-only installation, after installing its binaries, the source-supported bootstrap is:

```sh
sudo tailscaled install-system-daemon
sudo tailscale up
# Complete authentication, apply the host tag, then run the Serve sequence above.
```

Do not run that alongside the GUI app as an improvised fix. **Unknown:** the user's installed variant, pre-login/FileVault reboot recovery, daemon reliability on this build, and backend/Chrome auto-start. Test a real reboot from another device. Persisting Serve does not start the agent backend or create a usable Chrome desktop session.

### 6. WebSockets, SSE, and identity

**Supported by implementation, with an end-to-end test still required.** Serve uses Go `httputil.ReverseProxy`. Go's maintainer source explicitly forwards WebSocket upgrades and flushes `text/event-stream` responses immediately. This supports ordinary WSS and SSE through the HTTP reverse-proxy mode, including a service HTTPS frontend. It is an inference from the implementation, not a published per-version Tailscale streaming SLA. [Tailscale proxy implementation, undated](https://github.com/tailscale/tailscale/blob/main/ipn/ipnlocal/serve.go); [Go reverse proxy implementation, undated](https://github.com/golang/go/blob/master/src/net/http/httputil/reverseproxy.go).

Serve supplies `Tailscale-User-Login`, `Tailscale-User-Name`, and optionally `Tailscale-User-Profile-Pic`, replacing incoming copies to prevent spoofing through Serve. They describe the **requesting client**, not the tagged service host. They are absent for requests originating from tagged devices and for public Funnel traffic. Bind the backend to localhost and trust these headers only on the Serve path; local processes remain within that trust boundary. [Serve identity headers, validated 2026-01-20](https://tailscale.com/docs/features/tailscale-serve).

Acceptance test proposal: from an authorized second device, establish WSS and exchange messages, stream several separately flushed SSE events, and inspect the backend's received identity. Repeat with a tagged client to verify the missing-user-header case. No streaming or header tests ran here.

## Remaining unknowns that affect implementation

- Exact installed stable Chrome/Tailscale builds and whether retrieved moving-source behavior matches them.
- Continuous CDP frames in all macOS visibility, display, and lock states.
- Google's private detection rules and whether manual provisioning succeeds for this account.
- Cloudflare/Moodle deployment-specific account and session behavior.
- Memory savings for the actual task workload.
- Real reboot recovery before macOS login, plus backend and Chrome startup.

Research result: **ISSUES**. The proposed architecture is reasonable with the qualifications above; the report does not claim target-machine runtime verification.

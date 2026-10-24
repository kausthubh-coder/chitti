# 1Password Personal for an unattended Mac agent

Researched 2026-10-24. Case: Individual account, existing Personal vault, macOS 26.4, logged-in Mac mini, local broker filling Chrome. This is documentation and source-code research, not a test on Kausthubh's Mac. Dates below are page publication dates where shown; "undated" means no publication date was established. Source limits and inferences are explicit.

**Finding:** Personal-vault access through a human CLI session is possible, but the sources do not establish an indefinitely unattended, phone-approved `op` workflow. Hermes uses session-token authentication rather than solving the desktop authorization lifetime. The new agent platform is relevant, but custom-agent access requires a partner conversation. See the cited evidence below.

## 1. How Hermes's credential vault actually uses `op`

The credential-vault documentation says: "keeps only the session token in memory" and "a locked password manager reports `unavailable_in_this_session`". It describes a masked master-password prompt, a 30-minute idle session, password delivery to `op signin` through stdin, and `OP_SERVICE_ACCOUNT_TOKEN` for headless work. [Hermes Passwords & Logins, undated](https://hermes-agent.nousresearch.com/docs/user-guide/features/credential-vault).

The implementation makes the mechanism more precise:

| Question | Source-code result |
| --- | --- |
| Normal unlock | `OnePasswordLoginBackend.unlock()` runs `op signin --raw`, optionally adding `--account`, and requires nonempty stdout as the token. Its subprocess helper writes the supplied master password plus a newline to stdin, never argv. |
| Later commands | The backend supplies the token in each child's `OP_SESSION_<configured-account>` environment variable, or plain `OP_SESSION` when no account is configured. It lists Login items and fetches an individual item's password or OTP at fill time. |
| Unattended alternative | A configured service token takes precedence and is passed as `OP_SERVICE_ACCOUNT_TOKEN`; this bypasses the unlock prompt. |
| Desktop integration | The code does **not** turn integration off. Its comment mentions both desktop integration and account-level auth, but the executed command expects a raw token. This proves the intended session-token path, not that desktop integration reliably mints such a token. With integration enabled, `op` behavior is controlled by 1Password. |

Sources for this table: [Hermes backend, undated, inspected at revision `5894e750c3dba980d43b25aa29e3958149ba2c61`](https://github.com/NousResearch/hermes-agent/blob/5894e750c3dba980d43b25aa29e3958149ba2c61/agent/vault_backends/onepassword.py), [stdin helper, same undated revision](https://github.com/NousResearch/hermes-agent/blob/5894e750c3dba980d43b25aa29e3958149ba2c61/agent/vault_backends/base.py). The backend's latest path-specific commit was [2026-10-15](https://github.com/NousResearch/hermes-agent/commit/d7c4d49db996f7ca85fb0239a82418060f1fc529). These are implementation observations, not a successful live authentication test.

Hermes has no periodic keepalive in its unlock-state module. Actual token retrieval for a manager call updates a monotonic last-used timer; a status probe does not. After 30 minutes idle it deletes the cached token. Explicit locking, the owning gateway session ending, and process shutdown also discard it. The state is scoped by profile and backend inside the process, so an interactive unlock is not a documented cross-process login service for a separate cron/API process. [Hermes unlock-state implementation, undated, same revision](https://github.com/NousResearch/hermes-agent/blob/5894e750c3dba980d43b25aa29e3958149ba2c61/agent/vault_backends/unlock.py).

When `op` returns an authentication error mentioning a session or sign-in, the backend clears the cached token and raises `UnlockRequired`. The browser tool requests an interactive unlock or returns an unlock-required result; it does not silently retain the password and re-sign in. Headless contexts have no prompt callback. [Backend, undated](https://github.com/NousResearch/hermes-agent/blob/5894e750c3dba980d43b25aa29e3958149ba2c61/agent/vault_backends/onepassword.py), [browser tool, undated](https://github.com/NousResearch/hermes-agent/blob/5894e750c3dba980d43b25aa29e3958149ba2c61/tools/browser_vault_tool.py), [unlock state, undated](https://github.com/NousResearch/hermes-agent/blob/5894e750c3dba980d43b25aa29e3958149ba2c61/agent/vault_backends/unlock.py).

Do not confuse this with Hermes's separate API-secret source documentation. That source resolves configured secret references for provider/environment configuration; the browser credential vault has the dedicated backend inspected above. [Hermes 1Password secret source, undated](https://hermes-agent.nousresearch.com/docs/user-guide/secrets/onepassword).

## 2. Manual sign-in without desktop integration

1Password documents `op account add` prompting in the terminal for sign-in address, email, Secret Key, and account password. Subsequent manual sign-in uses `eval "$(op signin)"`; `--raw` outputs a token for explicit export. Current documentation names `OP_SESSION`. The session key is encrypted on disk and its random wrapper key lives in the shell environment. Tokens expire after **30 minutes of inactivity**. [Manual sign-in, undated](https://www.1password.dev/cli/sign-in-manually).

The idle wording implies that use prevents idle expiry, but this page gives no separate absolute maximum and no explicit refresh-algorithm guarantee. **Unknown:** whether a continuously used manual token has any hard lifetime. Do not import the desktop integration's 12-hour maximum into this mode or call the token permanent. [Manual sign-in, undated](https://www.1password.dev/cli/sign-in-manually).

The documented password-entry location is the terminal running `op`, not necessarily the physical Mac keyboard. Hermes demonstrates a programmatic stdin implementation. That is source-code evidence of what Hermes attempts, not an official guarantee that every `op` version supports no-TTY sign-in. [Manual sign-in, undated](https://www.1password.dev/cli/sign-in-manually), [Hermes stdin helper, undated](https://github.com/NousResearch/hermes-agent/blob/5894e750c3dba980d43b25aa29e3958149ba2c61/agent/vault_backends/base.py).

1Password warns that manual authentication can expose account access to other processes running as the same user on some platforms. It recommends desktop integration for local noninteractive shells and service accounts or Connect for remote noninteractive shells. **Unknown:** a documented, supported manual `op signin` bootstrap from launchd with neither terminal nor supplied password. A valid token could be supplied to a child process, as Hermes does, but launchd does not acquire one merely because a shell was authenticated. This last statement is an inference from the explicit environment-token mechanism. [Manual sign-in, undated](https://www.1password.dev/cli/sign-in-manually), [Hermes backend, undated](https://github.com/NousResearch/hermes-agent/blob/5894e750c3dba980d43b25aa29e3958149ba2c61/agent/vault_backends/onepassword.py).

**Password storage question:** I did not find a primary-source sentence specifically saying "do not store the account password for unattended re-signin." The verified recommendation is to prefer app integration over manual sign-in and use machine authentication for unattended environments. Do not present the stronger, specific prohibition as a quote. [Manual sign-in, undated](https://www.1password.dev/cli/sign-in-manually).

## 3. Background launchd broker and remote approval

The macOS identity documented by 1Password is "an ID that's based on the current `tty`, plus the start time." The page also describes identifying the terminal/application and showing the authorizing process. **It does not specify the fallback identity when there is no TTY.** Thus a long-lived Node/Go parent PID is not enough evidence to promise authorization reuse across its `op` subprocesses. Do not apply the page's Windows PID rule to macOS. [App integration security, undated](https://www.1password.dev/cli/app-integration-security).

For documented terminal sessions, authorization refreshes on CLI use, expires after ten idle minutes, and always requires reauthorization after twelve hours. Locking the app revokes prior authorizations; a command already in flight may finish. There is no documented launchd exception. **Unknown:** actual no-TTY LaunchAgent grouping/reuse, or LaunchDaemon access to the user's GUI app. [App integration security, undated](https://www.1password.dev/cli/app-integration-security).

1Password explicitly recommends desktop integration for local noninteractive shells, so lack of an interactive shell is not itself a documented blanket prohibition. A logged-in GUI LaunchAgent is a plausible candidate, but launchd-specific behavior still needs a real test. [Manual sign-in, undated](https://www.1password.dev/cli/sign-in-manually). Setup is Settings > Developer > Integrate with 1Password CLI; Mac troubleshooting also requires keeping 1Password in the menu bar. [App integration setup, undated](https://www.1password.dev/cli/app-integration).

Mac CLI approval uses the operating system's biometric dialog, with Touch ID or Apple Watch; if biometrics are unavailable, the documented fallback is the **Mac device password**. This authorizes account access for the session, not just one named password. [App integration security, undated](https://www.1password.dev/cli/app-integration-security). The app can separately allow unlocking with the Mac login password when Touch ID/Watch unlock is enabled. [Unlock settings, 2026-09-11](https://support.1password.com/unlock-auto-lock/).

Touch ID requires touching a Mac/keyboard sensor. Apple Watch approval requires a side-button double-click. [Touch ID, 2026-08-17](https://support.1password.com/touch-id-mac/), [Apple Watch, 2026-08-17](https://support.1password.com/apple-watch-mac/). Apple's Auto Unlock guidance requires the Watch to be very close to the Mac and says to ensure screen sharing is off. It is not internet approval from a Watch elsewhere. [Apple Auto Unlock, 2026-07-13](https://support.apple.com/en-us/102442).

**Screen Sharing / Jump Desktop:** no verified official procedure guarantees approval of the Mac CLI dialog from either remote-control product on macOS 26.4. Typing the Mac password over a remote screen is a candidate to test, not a confirmed capability. An official-community user report describes Screen Sharing triggering a Touch ID prompt with no password fallback and repeated locking; it has no staff resolution and is not proof of present behavior. [Screen Sharing report, undated, reports 1Password 8.10.56/macOS 15.2](https://www.1password.community/discussions/developers/bug-when-trying-to-unlock-1password-during-screen-sharing/28224). Tailscale reachability alone does not establish authentication support.

## 4. App auto-lock settings and indefinite unlocking

The current Mac support page uses the exact labels **"Lock when device locks or sleeps"** and **"Lock after the device is idle for"**. The first covers Mac/display sleep and user switching. The second measures keyboard, mouse, and trackpad inactivity. Settings are local to each device. It also documents account-password confirmation intervals and the device-unlock setting, including the exact value **Off**. [Unlock and auto-lock, 2026-09-11](https://support.1password.com/unlock-auto-lock/).

**Documentation gap:** that page does not enumerate the idle-time dropdown values, including Never, or every account-password interval. I cannot cite a complete current option list from it. No Mac app was inspected. Older 1Password staff guidance explicitly confirms that setting idle time to **never** prevents idle locking and disabling the sleep/screensaver/user-switch checkbox prevents those locks. The older labels differ from today's support page. [1Password staff replies, 2022-03-25 and 2022-04-01](https://www.1password.community/1password-at-home-31/how-to-keep-beta-8-on-mac-always-unlocked-20463).

Therefore, disabling automatic lock triggers can keep the app unlocked during a continuing app/OS session, subject to current-build verification. It is not a promise of surviving quit/reboot, and it does not remove CLI reauthorization. The app's password-confirmation interval concerns future unlocks; the source does not say that it periodically locks an already-unlocked app. [Unlock settings, 2026-09-11](https://support.1password.com/unlock-auto-lock/), [app integration security, undated](https://www.1password.dev/cli/app-integration-security).

## 5. Service accounts on Individual and Families

**Yes, current official material supports personal-plan availability.** The developer-security FAQ says exactly:

> Yes, 1Password Service Accounts have hourly and daily rate limits that vary by tier (Individual or Family, Teams, and Business).

[Developer-security FAQ, undated](https://1password.com/developer-security). The official limits table separately includes 1Password and 1Password Families, with the previously established personal limits. This is stronger evidence than the old Business-only beta announcement, but I did not find a standalone current sentence literally saying "service accounts are available on Individual and Families." [Rate-limit table, undated](https://www.1password.dev/service-accounts/rate-limits).

The supported creation route is to sign into 1Password.com, then open the service-account creation wizard, choose name/vault access/permissions, create, and save the once-shown token. The docs say: "You can find your new service account under 'Service accounts'" on the Developer page. [Creation instructions, undated](https://www.1password.dev/service-accounts/get-started).

Direct destinations from those instructions:

- [Developer page, undated](https://start.1password.com/developer-tools/active).
- [Service-account creation wizard, undated](https://start.1password.com/developer-tools/infrastructure-secrets/serviceaccount/?source=dev-portal).

The signed-out web response does not verify an Individual account's exact navigation menu labels. Use the documented direct wizard rather than inventing a profile-menu path. CLI creation with `op service-account create` is also documented. Built-in Personal, Private, Employee, and default Shared vaults cannot be granted. Thus this fallback requires a permitted custom vault and changes the stated requirement. [Creation and limitations, undated](https://www.1password.dev/service-accounts/get-started).

## 6. The October 22, 2026 agent platform

The announcement offers a distinct credential-use approval flow: the user selects/approves access, and 1Password fills the destination without giving the model the secret. It is available without extra cost for Individual/Family accounts on 1Password.com; .eu/.ca are currently excluded. Partner capabilities vary. [Announcement, 2026-10-22](https://1password.com/blog/1password-for-ai-agents).

For custom builders, its exact call to action is:

> Integrate with 1Password for Agents to give users a seamless, secure way to approve sign-ins when their agent reaches a login.

The linked action is to contact its partnerships team. This is an invitation to integrate, not documentation of a self-service SDK available to any custom broker. [Announcement, 2026-10-22](https://1password.com/blog/1password-for-ai-agents). The product FAQ explicitly restricts support to supported integrations, with approval frequency varying by integration. [Agent-platform FAQ, undated](https://1password.com/personal-ai-agent-integrations).

Phone-oriented approval exists in the official partner presentation: the Grok Bot page depicts a phone request with Authorize/Deny and says rollout is over the coming days across all platforms. That does not establish a reusable phone-approval API for Kausthubh's custom Mac agent, nor does it extend a CLI session. **Unknown:** custom-agent enrollment eligibility, public protocol, usable rollout status for this account, and generic phone approval for arbitrary local brokers. [Grok Bot partner page, undated](https://1password.com/partners/spacexsi-grokbot).

Do not conflate it with the older Claude integration, whose security documentation explicitly locates approval in the desktop app and scopes release to an agent session. [Claude security, published date not established, undated](https://support.1password.com/1password-claude-security/).

## 7. Eight-line bottom line

1. Existing Personal-vault access can use human `op` authentication; service tokens cannot access that built-in vault. [App integration, undated](https://www.1password.dev/cli/app-integration), [service limitations, undated](https://www.1password.dev/service-accounts/get-started).
2. Desktop mode asks Kausthubh to authorize account access in a Mac OS dialog using local biometrics or the Mac-password fallback; phone push for `op` is unverified. [Integration security, undated](https://www.1password.dev/cli/app-integration-security).
3. For a stable terminal session, ten idle minutes or twelve total hours requires approval again; a launchd broker without a TTY has unverified session reuse. [Integration security, undated](https://www.1password.dev/cli/app-integration-security).
4. If ten daily fills are each over ten minutes apart, expect ten approvals/day, about seventy/week; batching reduces this. This is a conditional estimate, not a measured week. [Timeout rule, undated](https://www.1password.dev/cli/app-integration-security).
5. Screen Sharing/Jump Desktop password approval needs testing; Touch ID needs the sensor and Watch approval needs proximity, so unattended remote approval is not guaranteed. [Touch ID, 2026-08-17](https://support.1password.com/touch-id-mac/), [Apple, 2026-07-13](https://support.apple.com/en-us/102442).
6. Manual-token mode instead needs password sign-in after thirty idle minutes; its hard maximum is undocumented, and Hermes loses its in-memory token on shutdown. [Manual sign-in, undated](https://www.1password.dev/cli/sign-in-manually), [Hermes state, undated](https://github.com/NousResearch/hermes-agent/blob/5894e750c3dba980d43b25aa29e3958149ba2c61/agent/vault_backends/unlock.py).
7. Locking 1Password revokes desktop CLI grants; after reboot plan to restore GUI login, app/broker operation, unlock, and authorization rather than assume grants survive. [Integration security, undated](https://www.1password.dev/cli/app-integration-security), [app setup, undated](https://www.1password.dev/cli/app-integration).
8. If unattended operation cannot tolerate human reauthorization, service-account/custom-vault access is the documented fallback; keeping Personal unchanged instead needs a confirmed supported agent integration or further validation. [Service creation, undated](https://www.1password.dev/service-accounts/get-started), [custom-agent announcement, 2026-10-22](https://1password.com/blog/1password-for-ai-agents).

Status: ISSUES. The research is complete; no-TTY session identity, current dropdown enumeration, remote approval, and custom-agent availability remain unresolved by the verified sources.

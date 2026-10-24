# 1Password for an unattended personal agent

Research date: 2026-10-24. Official sources only. Dates beside links are the page's displayed publication date, or **undated** when none is displayed. Retrieval date is not a publication date. Unknown means the reviewed official sources do not establish the answer. This is documentation research, not a tested Mac integration.

**Recommendation: use a vault-scoped service account for the unattended broker, preferably through the SDK.** Keep desktop authentication as an optional attended path. Phone approval for purchases belongs in the agent's app; do not depend on it satisfying a 1Password desktop prompt. This follows 1Password's distinction between automated service-account access and local human-approved desktop access. [SDK authentication concepts](https://www.1password.dev/sdks/concepts), undated.

## 1. Service accounts

| Question | Finding and source |
| --- | --- |
| Personal/Private/Employee vaults? | **Cannot access any of these built-in vaults.** The default Shared vault is also excluded. Use a newly created custom vault. [Get started](https://developer.1password.com/docs/service-accounts/get-started), undated. |
| Individual and Families? | **Yes.** Both appear explicitly in the service-account limits table. Secrets Automation is included with a 1Password subscription. [Limits](https://www.1password.dev/service-accounts/rate-limits), undated; [comparison](https://www.1password.dev/secrets-automation), undated. |
| How many? | **Up to 100 service accounts.** No plan-specific account-count variation is stated on the overview page. [Service accounts](https://www.1password.dev/service-accounts), undated. |
| Read Credit Card items? | **Yes for ordinary card data.** SDK item management supports `CreditCard`; supported fields include card numbers, concealed values, text, and month/year. CLI can retrieve specified fields and reveal concealed values. [SDK item management](https://www.1password.dev/sdks/manage-items), undated; [SDK field types](https://www.1password.dev/sdks/concepts), undated; [CLI item get](https://www.1password.dev/cli/reference/management-commands/item#item-get), undated. |
| All fields? | Do not promise every possible field type. SDKs explicitly limit operations to supported types; unsupported data can prevent updates/deletion. Standard number, expiry, CVV and cardholder fields can be read by the broker, subject to the item's actual field schema. A service account is not limited to password-only access. [SDK concepts](https://www.1password.dev/sdks/concepts), undated; [item get](https://www.1password.dev/cli/reference/management-commands/item#item-get), undated. |
| Change scope later? | **Create a new service account** to change vault access or permissions. Merely rotating a token preserves its permissions. [Get started](https://www.1password.dev/service-accounts/get-started), undated; [token rotation](https://www.1password.dev/service-accounts/manage-service-accounts), undated. |
| Save a new login? | **Yes**, with `read_items` plus `write_items` in the destination vault. Write permission also permits updates and deletion; it is broader than create-only. [Security guarantees](https://www.1password.dev/service-accounts/security), undated; [create Login items](https://www.1password.dev/sdks/manage-items), undated. |

Published rate limits, not measurements:

| Plan | Reads/hour, per token | Writes/hour, per token | Combined requests/24 hours, across all service accounts in the 1Password account |
| --- | ---: | ---: | ---: |
| Individual | 1,000 | 100 | 1,000 |
| Families | 1,000 | 100 | 1,000 |
| Teams | 1,000 | 100 | 5,000 |
| Business | 10,000 | 1,000 | 50,000 |

Hourly read and write allowances are independent. The hourly window starts at the first request. Some CLI commands cost multiple requests, so one fill is not necessarily one request. Adding tokens does not multiply the daily allowance. [Rate limits](https://www.1password.dev/service-accounts/rate-limits), undated.

**Token storage:** 1Password says to save the token immediately in 1Password, treat it like a password, and never store it in plaintext. CLI authentication uses `OP_SERVICE_ACCOUNT_TOKEN`; SDKs also accept the token. Rotation and revocation are supported. [Setup and storage instructions](https://www.1password.dev/service-accounts/get-started), undated; [manage tokens](https://www.1password.dev/service-accounts/manage-service-accounts), undated.

**Design recommendation, not an official prescribed Mac recipe:** retain a recovery copy outside the broker-accessible vault, protect the Mac's runtime copy with an OS credential store, and supply it only to the broker. Do not put it in a plist, source file, shell history, agent tool output, or logs. Whether a chosen Keychain configuration permits unattended access after reboot must be tested; these sources do not specify a launchd/Keychain bootstrap recipe. A token locked behind desktop approval would reintroduce the availability problem.

## 2. Moving items to a custom vault

| Property | Move | Duplicate/copy or share |
| --- | --- | --- |
| Current item and future edits | Move copies into the destination and deletes the original. There is then one active destination item. | Duplicates are independent; edits do not synchronize. Share-by-link is also a copy and requires a new link to share later edits. |
| Historical versions | **Unknown retention guarantee** in the reviewed official sources. Do not promise that prior versions migrate. | **Unknown retention guarantee** for duplication. Do not equate a shared snapshot with item history. |
| Passkeys | Officially supported: the passkey guide explicitly describes moving a passkey item between vaults. | Sharing through a shared vault is documented. The reviewed sources do not explicitly guarantee passkey preservation for every duplicate/link-sharing route; leave that unknown. |
| Attachments | **Unknown explicit preservation guarantee** in the move documentation. Verify before removing the old item permanently. | Link sharing can include files, but a shared item containing files cannot currently be saved into the recipient's 1Password account. Do not use that route as a lossless vault migration. |
| Watchtower | Available for items in selected vaults/accounts/collections; a custom vault does not inherently remove it. | Copies remain ordinary items, but may add duplicates. Watchtower explicitly detects duplicate items. |

Sources for the table: [move/copy behavior](https://support.1password.com/move-copy-items/), 2026-08-28; [link sharing and files](https://support.1password.com/share-items/), 2026-08-03; [passkey movement and vault sharing](https://1password.com/blog/how-save-manage-share-passkeys-1password), 2024-01-16; [Watchtower](https://support.1password.com/watchtower/), 2026-08-17. Unknowns are limits of those sources, not claims that data is lost.

**Autofill after moving: yes in the user's browser extension and yes on the phone**, provided the user still has vault access and includes that vault in their selected account/collection/filter. Browser settings can filter visible vaults; iOS Autofill can select accounts or collections. Moving does not require a separate agent-only 1Password account. [Browser use](https://support.1password.com/getting-started-browser/), 2026-09-11; [iOS Autofill](https://support.1password.com/ios-autofill/), 2026-10-05.

**Families visibility:** custom vaults can be shared with selected family members; they are not necessarily shared with everyone. Everyone granted viewing access can read, print, and copy their items. Managing a vault is explicitly distinct from permission to view/edit its contents. Check Manage Access and the move confirmation before proceeding. Do not claim that every family organizer automatically reads every custom vault. [Create/share vaults and permissions](https://support.1password.com/create-share-vaults/), 2026-08-03. Family organizers manage family resources and recovery. [Organizer role](https://support.1password.com/family-organizer/), 2026-04-28. The practical downside is that these items now depend on custom-vault access settings instead of staying solely in the built-in Private vault.

Moving changes item IDs, so update broker references after migration. [Unique identifiers](https://www.1password.dev/sdks/concepts#unique-identifiers), undated.

## 3. CLI desktop-app integration

**Lifetime and scope:** authorization lasts 10 minutes of terminal inactivity, refreshes with use, and has a hard maximum of 12 hours. It is per account and terminal window/tab. On macOS it extends to subshells in that terminal; the session identity uses the tty and start time. [CLI integration security](https://www.1password.dev/cli/app-integration-security), undated.

**Prompt:** the local desktop prompt identifies the account and requesting process, such as Terminal or iTerm2. The user authorizes with a supported local unlock method, including fingerprint, Apple Watch, or device password. This is not an item-by-item approval boundary. [CLI security](https://www.1password.dev/cli/app-integration-security), undated; [integration setup](https://www.1password.dev/cli/app-integration), undated.

**Locked app:** approving a new CLI request can unlock 1Password. Locking 1Password revokes existing approvals; subsequent commands need approval again. A command already running may finish. [CLI security](https://www.1password.dev/cli/app-integration-security), undated.

**Locked Mac:** 1Password has configurable device-lock/sleep and idle-lock settings. If those lock 1Password, the revocation rule above applies. The exact ability to display or complete CLI authentication while macOS is at its lock screen is **unknown** from these sources. Do not assume a still-running GUI session means unattended approvals will work. [Auto-lock settings](https://support.1password.com/auto-lock/), undated.

**Phone/Watch:** documented approval is through the local desktop integration. Apple Watch can approve an unlock by double-clicking its side button after setting up Mac Auto Unlock. The 1Password page does not document internet/Tailscale approval from a distant phone or Watch, and does not state a distance limit; remote WAN approval is **not established**. [Watch unlock](https://support.1password.com/apple-watch-mac/), 2026-08-17; [CLI methods](https://www.1password.dev/cli/app-integration), undated.

**launchd with no GUI session:** **not documented as a supported unattended path**. The integration requires the desktop app and local IPC; troubleshooting requires keeping the app in the menu bar. Whether a particular LaunchAgent works with a logged-in GUI needs testing; that is different from a LaunchDaemon with no GUI session. Do not choose this mode for unattended availability. [Integration requirements/troubleshooting](https://www.1password.dev/cli/app-integration), undated. This is a design conclusion, not a claim that every launchd invocation necessarily fails.

## 4. SDK desktop-app authentication

SDK desktop auth is **per account and per process**. Each integration process requires its own approval; access ends after 10 minutes idle or when the account locks. The local prompt names the account and requesting executable/process and explains scope and duration. On macOS communication uses local Mach ports. [SDK local integration security](https://www.1password.dev/sdks/desktop-app-integrations), undated.

The authorization grants the process access to the authorized account, including its built-in Personal/Private/Employee vaults, rather than a single requested item. [Authentication comparison](https://www.1password.dev/sdks/concepts), undated.

**Hard maximum duration:** unknown; do not import the CLI's 12-hour cap into SDK desktop auth. **Prompt delivery to a phone:** undocumented. **No-GUI launchd/headless approval:** undocumented and unsuitable as an availability assumption because explicit desktop approval is required. **Locked account:** revokes SDK authorization immediately. **Locked macOS screen:** exact prompt behavior unknown; account auto-lock can independently revoke access. [SDK security](https://www.1password.dev/sdks/desktop-app-integrations), undated; [Mac lock settings](https://support.1password.com/auto-lock/), undated.

## 5. Remote approvals and 2026 agent/MCP products

**No reviewed official source establishes a general phone-push approval mechanism for an arbitrary CLI/SDK broker.** Service accounts automate access without human approval; they do not offer per-fill 1Password prompts. The agent's own phone approval is a separate control implemented by the broker/app. [Authentication modes](https://www.1password.dev/sdks/concepts), undated.

- **Apple Watch unlock** is documented as Mac Auto Unlock plus a Watch-side button confirmation, not as a remote phone approval API. [Watch instructions](https://support.1password.com/apple-watch-mac/), 2026-08-17.
- **Another-device approvals exist for other purposes.** Unlock with SSO can use an already-linked app on a phone to verify enrollment of a new 1Password app/browser. That is not CLI/SDK secret-access approval. The exact feature label "Approve requests from another device" was not located in the reviewed sources. [SSO trusted-device setup](https://support.1password.com/sso-trusted-device/), undated.
- **1Password for Claude** pairs a verified, allowlisted partner app, then authorizes approved items for agent sessions. Approval occurs in the desktop app; currently documented items are logins and one-time codes. This is not a public generic broker authorization contract. [Claude security](https://support.1password.com/1password-claude-security/), 2026-08-17.
- **1Password for Agents was announced October 22, 2026.** It supports direct credential filling for approved partner agents, with capabilities/platforms varying by partner. It is available at no additional charge for Individual/Family accounts on 1Password.com, not currently .eu/.ca. The announcement invites custom-agent builders to contact partnerships. It does not establish a self-service public API, arbitrary local-broker compatibility, or phone approval for this Mac design. Those remain **unknown**, not impossible. [Announcement](https://1password.com/blog/1password-for-ai-agents), 2026-10-22.
- **Environments MCP Server** manages developer Environments and local runtime injection; list operations return names instead of secret values. Its authorization prompts are local desktop prompts. It is not documented as a login/card browser-autofill or remote-approval service. [MCP explanation](https://1password.com/blog/the-1password-environments-mcp-server-is-now-on-cursor-marketplace), 2026-07-30.
- **Credential Broker** describes workload identity, signed platform credentials, and configured trust policies. It is a different enterprise workload-access product; the reviewed announcement does not establish personal phone approval for browser fills. [Credential Broker](https://1password.com/blog/introducing-1password-credential-broker), 2026-06-15.

## 6. Connect server

Connect is a **self-hosted private REST API**, with local encrypted caching. Service accounts call 1Password without running that extra service. Connect allows unlimited re-requests of cached secrets; its overview still reserves internal 1Password stability limits for initial fetching. Thus "no service-account quotas" is accurate; "no possible limits anywhere" is not. [Connect overview](https://www.1password.dev/connect), undated; [comparison](https://www.1password.dev/secrets-automation), undated.

Connect also **cannot access built-in Personal, Private, Employee, or default Shared vaults**. Setup needs a custom vault, deployment credentials file, access token, and infrastructure such as two Docker containers. Additional tokens can be issued; changing a token's accessible vaults requires a new token. [Connect setup](https://www.1password.dev/connect/get-started), undated.

**Plans:** the current official comparison says Connect is included with a 1Password subscription, without excluding Individual or Families. That supports availability on those plans as well as Teams/Business. The setup page's organization/group language is not a clear plan restriction, and no separate current personal-plan entitlement matrix was found. Account-specific provisioning was not tested. [Subscription comparison](https://www.1password.dev/secrets-automation), undated; [requirements](https://www.1password.dev/connect/get-started), undated.

Connect has no documented phone approval benefit. For this single-Mac design, its main gain is cached access without service-account request quotas; its cost is operating another secrets service and protecting both its credentials and tokens. This is a recommendation based on the documented architecture. [Server configuration](https://www.1password.dev/connect/server-configuration), undated.

## 7. Cards and browser filling

**No public general-purpose card-autofill API for arbitrary non-Claude agents was established by this research.** The SDK/CLI APIs read and manage item fields; their documentation about setting autofill websites configures ordinary 1Password suggestions, not a command to fill an arbitrary browser tab. For the proposed custom broker, the supported building blocks are to read card fields inside the trusted broker and have the broker enter them into the page. The model should receive only status. This is an architectural inference, not an official 1Password browser-injection API. [SDK management](https://www.1password.dev/sdks/manage-items), undated; [CLI field retrieval](https://www.1password.dev/cli/reference/management-commands/item#item-get), undated.

The current Claude security page documents login/OTP support, not cards. The October platform announcement does not establish a public card-fill API for custom agents. Partner-only capabilities may differ and remain **unknown** here. [Claude security](https://support.1password.com/1password-claude-security/), 2026-08-17; [Agents announcement](https://1password.com/blog/1password-for-ai-agents), 2026-10-22.

**Virtual cards: yes, through Privacy integration.** 1Password documents creating and filling merchant-locked Privacy Cards with spending controls and saving them in 1Password. This is an integration with Privacy, not evidence that 1Password itself issues cards. The workflow uses browser settings and card creation at checkout; the reviewed page does not document a broker API for issuing Privacy cards. [Privacy Cards](https://support.1password.com/privacy-cards/), 2026-08-17.

**Critical design implication:** returning only "filled" does not by itself prove that the model cannot see secrets. Your implementation must also prevent agent DOM reads, screenshots, logs, error messages, clipboard access, or arbitrary tool calls from retrieving filled values or broker secrets. Hold the browser out of agent control during sensitive filling and clear failed forms before returning it. This is a design requirement inferred from the goal; 1Password's own Claude integration explicitly protects the injection channel and exposed page values. [Claude security model](https://support.1password.com/1password-claude-security/), 2026-08-17. Purchases waiting for approval do not prevent credential leakage during filling.

## 8. Recommendation in eight lines

1. Choose a service account scoped to a new custom vault for unattended fills, using SDK or CLI inside the broker. [Authentication modes](https://www.1password.dev/sdks/concepts), undated.
2. At setup, the user selects items, checks vault access, provisions the token, and authorizes its intended permissions. [Setup](https://www.1password.dev/service-accounts/get-started), undated.
3. Prefer read-only access; add a separate write-capable vault/token if saving newly created logins is required. [Write permissions](https://www.1password.dev/service-accounts/security), undated.
4. Routine fills need no 1Password approval per fill or session; enforce any desired phone approval in the broker/app. [Service-account model](https://www.1password.dev/sdks/concepts), undated.
5. Require explicit phone approval for each purchase or consequential submission, bound to the actual destination and action; this is the proposed app policy.
6. Keep desktop CLI/SDK auth for attended exceptions, accepting local prompts and expiring sessions. [CLI](https://www.1password.dev/cli/app-integration-security), undated; [SDK](https://www.1password.dev/sdks/desktop-app-integrations), undated.
7. Give up built-in private-vault access and 1Password-enforced per-use consent; accept token custody, quotas, and broker isolation work. [Setup](https://www.1password.dev/service-accounts/get-started), undated; [limits](https://www.1password.dev/service-accounts/rate-limits), undated.
8. Revisit the partner agent platform when custom-agent APIs and phone approval are confirmed; use Connect only if caching/quota needs justify operations. [Agents](https://1password.com/blog/1password-for-ai-agents), 2026-10-22; [Connect](https://www.1password.dev/connect), undated.

## Remaining evidence gaps

Exact history/attachment retention for every migration route; SDK desktop hard maximum; locked-screen and no-GUI launchd behavior; distant Apple Watch approval; a public custom-agent phone-approval/card-fill API; account-specific Connect provisioning. None was inferred as a guaranteed capability. No vaults, tokens, accounts, or live Mac settings were changed.

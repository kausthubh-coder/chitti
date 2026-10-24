# Unattended passkeys for Chitti

**As of 2026-10-24: use a separate Chitti credential on compatible sites. There is no supported 1Password service-account, CLI, or SDK route to extract an existing native passkey or ask it to sign a WebAuthn assertion.**

Chrome's virtual authenticator can supply a software credential in a normal visible browser. That makes the proposed design technically feasible, subject to each site's policy. It is an experimental testing interface, not a supported production password manager or a guarantee of unattended access everywhere.

This is source research, not a Mac mini experiment. No accounts were accessed, passkeys registered, secrets retrieved, or browser settings changed. All linked sources were checked on **2026-10-24**. Publication/update dates appear where the source supplies them; otherwise the date is the access date. Statements marked **inference**, **recommendation**, or **unknown** are not vendor promises.

## 1. What 1Password can provide

| Route | Answer for Chitti |
| --- | --- |
| Service account reading `agent` | Can read permitted ordinary secrets. Vault access does not add a WebAuthn signing operation. |
| `op item get` / `op read` | Can read supported fields of a Login item, including one that also has a passkey. No supported native passkey private-key export or assertion command. |
| 1Password SDK | The official functionality checklist explicitly leaves Passkeys unsupported. Notes, concealed fields, documents, and attachments are supported. |
| A raw Chitti key stored as a Secure Note or Document | Readable as ordinary secret data when vault permissions allow it. Chitti's helper, not 1Password's passkey engine, would use that key. |

The distinction is native passkey handling versus storing arbitrary bytes. A service-account token is an authentication method for secrets access, not a remote authenticator. Sources: [service accounts](https://www.1password.dev/service-accounts), [SDK functionality](https://www.1password.dev/sdks/functionality), including the explicit unchecked Passkeys entry in the [Markdown source](https://www.1password.dev/sdks/functionality.md), accessed 2026-10-24.

The CLI documentation also warns that a JSON-template update to an item containing a passkey can overwrite that passkey. Do not round-trip existing passkey items through `op item get --format json` and template editing. The documented `--otp` flag generates a one-time code; it does not perform a passkey assertion. [CLI item reference](https://www.1password.dev/cli/reference/management-commands/item), accessed 2026-10-24.

### Passkey export is now possible, with limits

The blanket claim that 1Password cannot export passkeys is outdated. Its support article, published **2026-09-03**, documents:

- **iOS/iPadOS 26 or later:** unlock 1Password, open Settings, Advanced, Start Export, and transfer to a compatible app through Credential Exchange.
- **Android 14 or later:** begin import in a compatible destination app, choose 1Password as the source, and follow the prompts. The article specifically names Dashlane.
- **Desktop:** 1PUX/CSV export still does not export passkeys. The article says passkey export is currently mobile-only.

This is an interactive provider-to-provider migration, not `op export-passkey`, a service-account API, or a downloadable CXF key file. [1Password export instructions](https://support.1password.com/export/).

FIDO distinguishes **CXF**, the credential data format, from **CXP**, the exchange protocol. The current download page links CXF 1.0 Proposed Standard with **2026-03-09 errata**, and CXP's **2024-10-03 Working Draft**. CXF's passkey record includes `credentialId`, `rpId`, `username`, `userDisplayName`, `userHandle`, and `key`. Its `key` is a base64url-encoded PKCS#8 DER private key. This describes what providers exchange, not an API 1Password exposes to Chitti. [FIDO downloads](https://fidoalliance.org/download-credential-exchange-specifications/), [CXF passkey dictionary](https://fidoalliance.org/specs/cx/cxf-v1.0-ps-errata-20260309.html#dict-passkey).

**Alternative migration path, inferred and untested:** a human could transfer a selected 1Password passkey to a compatible Bitwarden mobile app, then use Bitwarden's documented JSON export, which includes stored passkeys. Bitwarden documents CXP import/export, but this exact 1Password-to-Bitwarden-to-CDP chain was not tested. Validate the exported key algorithm, encoding, credential ID, backup flags, and counter behavior before considering it. Do not infer compatibility from the JSON extension alone. [Bitwarden passkey migration](https://bitwarden.com/help/storing-passkeys/#export-and-import-passkeys), [Bitwarden export formats](https://bitwarden.com/help/export-your-data/), accessed 2026-10-24.

CXF excludes passkeys with nonzero signature counters and requires importers to keep imported counters at zero. A migrated synced passkey should therefore not be loaded into an incrementing virtual authenticator without resolving that mismatch. The fresh Chitti credential design avoids copying Kausthubh's everyday credential. [CXF passkey requirements](https://fidoalliance.org/specs/cx/cxf-v1.0-ps-errata-20260309.html#dict-passkey), errata 2026-03-09.

## 2. CDP WebAuthn in normal Chrome

**Yes, visible Chrome supports it.** Google's DevTools instructions demonstrate virtual authenticators in an ordinary browser tab, with registration, authentication, export, and increasing signature counts. No headless mode is required. However, the CDP WebAuthn domain is explicitly experimental and intended for testing. That is technical availability outside a test runner, not a production-support commitment. [Chrome guide](https://developer.chrome.com/docs/devtools/webauthn/), updated **2024-10-01**; [CDP domain](https://chromedevtools.github.io/devtools-protocol/tot/WebAuthn/?fw-lang=nodejs), accessed 2026-10-24.

### Exact calls and fields

Illustrative CDP payloads below contain placeholders, not usable credentials. Send these on a CDP session attached to the relevant **page/frame target**. With a browser WebSocket connection, attach to that target first and route commands using its session.

```json
{"method":"WebAuthn.enable","params":{"enableUI":false}}

{"method":"WebAuthn.addVirtualAuthenticator","params":{"options":{
  "protocol":"ctap2",
  "transport":"internal",
  "hasResidentKey":true,
  "hasUserVerification":true,
  "isUserVerified":true,
  "automaticPresenceSimulation":true
}}}

{"method":"WebAuthn.addCredential","params":{
  "authenticatorId":"<returned authenticatorId>",
  "credential":{
    "credentialId":"<base64 credential ID bytes>",
    "isResidentCredential":true,
    "rpId":"example.com",
    "privateKey":"<base64 PKCS#8 DER ECDSA P-256 private key>",
    "userHandle":"<base64 original user-handle bytes>",
    "signCount":0
  }
}}

{"method":"WebAuthn.getCredentials","params":{
  "authenticatorId":"<returned authenticatorId>"
}}
```

`addVirtualAuthenticator` returns `authenticatorId`; `getCredentials` returns `credentials`, including exportable private-key material for these virtual credentials. `rpId` must be supplied when adding a credential. A resident credential also needs `userHandle`, at most 64 bytes. Preserve binary values exactly and convert base64url website values to CDP base64 when needed. PKCS#8 here means encoded DER bytes, not a PEM header or a JSON Web Key. Sources: [CDP schema](https://chromedevtools.github.io/devtools-protocol/tot/WebAuthn/?fw-lang=nodejs) and [Chromium credential import implementation](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/content/browser/devtools/protocol/webauthn_handler.cc), accessed 2026-10-24.

`hasResidentKey`, `hasUserVerification`, and creation-time `isUserVerified` default to false. `automaticPresenceSimulation` defaults to true; set all four explicitly. Later changes use `WebAuthn.setUserVerified({authenticatorId,isUserVerified})` and `WebAuthn.setAutomaticPresenceSimulation({authenticatorId,enabled})`. `enableUI` belongs to `enable`, not the authenticator options. `ctap2Version` is optional and defaults to `ctap2_0`. The example's `signCount:0` is a fresh-credential illustration; restoring a used credential requires its current counter state. [Protocol definitions](https://github.com/ChromeDevTools/devtools-protocol/blob/master/json/browser_protocol.json), accessed 2026-10-24.

### Scope, lifetime, and interference

| Question | Documented or implementation-backed answer |
| --- | --- |
| Per tab or browser-wide? | The implementation indexes virtual-authenticator managers by `FrameTreeNode`. Descendants can inherit their ancestor's manager. Enabling on the top frame covers its frame tree, not every tab or the Chrome profile. |
| Navigation? | State is associated with the frame-tree node rather than the current document. Normal same-tab navigation can retain it. A separate popup/new tab needs handling. |
| Persistence? | It is an in-memory manager. Disable destroys it; destruction of its frame-tree node also removes it. No passkey persistence in `--user-data-dir`, Google Password Manager, or macOS Keychain is provided. |
| Disconnect/reconnect? | Treat detach, target replacement, and Chrome restart as recovery boundaries. Reattach, inspect/recreate the environment, and restore saved credentials. Do not depend on detach survival as a persistence contract. |

These conclusions come from [`Enable`/`Disable` in the CDP handler](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/content/browser/devtools/protocol/webauthn_handler.cc) and [the environment's manager map, ancestor lookup, and destruction callback](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/content/browser/webauth/authenticator_environment.cc), rolling main sources inspected 2026-10-24. They are not a test of the installed Mac Chrome build.

Enabling the virtual environment replaces real authenticator discovery in its scope. It should not be treated as an additional Google Password Manager provider. Normal platform/security-key discovery is displaced; `getCredentials` does not expose real Google, iCloud, or 1Password passkeys. `enableUI:false` selects automated behavior; `enableUI:true` enables an optional debugging UI, not access to real vaults. Disable emulation before asking the human to use a real authenticator. Browser extensions may also intercept WebAuthn requests separately, so competing passkey extensions need an explicit coexistence test. [Chrome implementation explanation](https://developer.chrome.com/docs/identity/webauthn-tab/), updated **2020-10-22**; [CDP enable semantics](https://chromedevtools.github.io/devtools-protocol/tot/WebAuthn/?fw-lang=nodejs).

Chrome 136 onward requires a non-default `--user-data-dir` for remote debugging switches. Chitti's proposed dedicated directory fits that requirement. Keep the debugging endpoint local and inaccessible to untrusted processes/networks. Chrome documents remote debugging being used to steal cookies. [Chrome remote-debugging change](https://developer.chrome.com/blog/remote-debugging-port), **2025-03-17**.

**Unknown:** this research does not establish that Codex's Chrome plugin exposes arbitrary `WebAuthn.*` commands. Plan a trusted local CDP helper alongside the plugin. CDP supports multiple clients, but ownership of emulation must be coordinated; two clients should not independently enable/disable or mutate the same frame's authenticator. Inspect the running Chrome's `/json/protocol` rather than assuming tip-of-tree features exist. [CDP version and multiple-client documentation](https://chromedevtools.github.io/devtools-protocol/), accessed 2026-10-24.

## 3. A separate passkey named Chitti

**Feasible in principle.** A site that accepts a discoverable software credential without trusted-hardware restrictions can register a new key pair generated by Chrome's virtual authenticator. It still must complete real server registration; injecting a local key with `addCredential` does not add that key to the site's account.

Recommended enrollment and use, derived from the Chrome registration/export workflow:

1. Sign in through an existing method and open the site's add-passkey settings. Initial enrollment may require Kausthubh's current MFA or approval.
2. Enable the virtual authenticator on the exact tab that will execute registration, before the site's `navigator.credentials.create()` call. Keep real authenticators available in a different tab or complete step-up first.
3. Let the website request creation. The virtual authenticator generates the key; the website verifies registration and stores its public key and credential ID.
4. Give it the site-side nickname `Chitti`, if that site offers nicknames. Renaming a DevTools authenticator only changes a local debugging label. It does not name the credential on the website.
5. Export the resulting credential through `getCredentials` or the `credentialAdded` event. Store its full supported state plus account identity, approved origins, RP ID, site-side label, and revocation instructions in an encrypted record. Confirm the website lists the extra credential before closing the tab.
6. For a later login, attach the helper to the actual login tab, create an authenticator with the same capabilities, load only that site's credential, then trigger the site's normal passkey ceremony. Persist the updated credential state after assertions and before teardown.
7. Verify the authenticated account on the website, then remove the virtual authenticator or disable the domain when the operation ends.

Source for browser mechanics: [Chrome registration/export workflow](https://developer.chrome.com/docs/devtools/webauthn/), updated 2024-10-01; [Chromium virtual credential storage/import](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/content/browser/webauth/virtual_authenticator.cc), inspected 2026-10-24. The orchestration and storage steps are recommendations.

### Compatibility and actual blockers

There is no verified universal list of sites blocking this design. Do not claim that all banks, Google accounts, or Apple accounts behave alike.

| Site/policy | What can be concluded |
| --- | --- |
| Ordinary consumer WebAuthn site | Candidate if it allows another credential and accepts the authenticator's algorithm, attachment, discovery, and extensions. Acceptance and future risk checks remain site-specific. |
| Trusted authenticator attestation required | A virtual testing authenticator cannot supply a genuine approved vendor's hardware attestation. Asking for `attestation:"direct"` alone is not proof of rejection; server validation and trust policy decide. |
| Microsoft Entra work/school account | Concrete policy-controlled blocker. Administrators can require attestation, restrict device-bound/synced types, and allow/block AAGUIDs. Tenant policy can reject an unapproved virtual authenticator. [Entra policy documentation](https://learn.microsoft.com/en-us/entra/identity/authentication/how-to-enable-passkey-fido2), accessed 2026-10-24. |
| Microsoft personal account | Supports additional sign-in methods and several passkey storage locations. That documents standard passkeys, not CDP acceptance. Test separately from Entra. [Microsoft personal-account setup](https://support.microsoft.com/en-us/accounts-billing/security/create-save-passkey), accessed 2026-10-24. |
| Google personal account | Google documents creating passkeys on computers, phones, and FIDO2 security keys. There is no documented blanket CDP ban in that guidance, nor a promise to accept it. New keys may face a trust delay or suspicious-key checks. Treat registration and unattended reuse as unverified. [Google Account passkeys](https://support.google.com/accounts/answer/13548313?hl=en), accessed 2026-10-24. |
| Google Workspace / Advanced Protection | Do not extrapolate from ordinary Google accounts. Account policy, enrollment restrictions, recovery rules, or step-up can change the result. Exact Chitti-account compatibility is unknown. |
| Apple Account / iCloud.com | Apple's documented passkey path uses an Apple device with iCloud Keychain, including QR-based sign-in. I found no documented general add-an-arbitrary-provider-passkey enrollment for Apple Account. Treat this as outside the supported Chitti enrollment design unless a real current account demonstrates otherwise. [Apple iCloud sign-in](https://support.apple.com/en-gb/guide/icloud/mm281e3e7d/icloud), accessed 2026-10-24. |
| Security Keys for Apple Account | Apple's supported setup requires physical FIDO Certified security keys and enrollment through Apple device settings. A CDP credential is not a documented substitute. [Apple security-key requirements](https://support.apple.com/en-gb/102637), accessed 2026-10-24. |

WebAuthn lets relying parties select trust policies and validate attestation. Passkeys.dev recommends that most consumer relying parties omit attestation or use indirect attestation; that is guidance, not evidence every site follows it. [W3C WebAuthn Level 3](https://www.w3.org/TR/2026/REC-webauthn-3-20260825/), **2026-08-25**; [passkeys.dev bootstrapping guidance](https://passkeys.dev/docs/use-cases/bootstrapping/), accessed 2026-10-24.

### Counters, backups, and concurrent bots

For a counter-enabled credential, the relying party can flag an assertion whose counter does not exceed the stored value when either is nonzero. It may reject it, request step-up, or apply its own risk policy. Reimporting yesterday's counter or using one key concurrently in multiple tabs/bots can cause this problem. [W3C assertion verification, signature-counter check](https://www.w3.org/TR/2026/REC-webauthn-3-20260825/#sctn-verifying-assertion), 2026-08-25.

**Recommendation:** one helper owns each credential, serializes assertions, and maintains durable monotonic counter state. Saving after success alone leaves a crash window. Reserve a bounded counter range durably before enabling assertions, enforce that bound, and use a fresh higher range after recovery; otherwise re-enroll when state is uncertain. This reservation design is an engineering proposal, not an existing 1Password feature.

The current tip-of-tree schema has `signCount:-1`, meaning no counter and assertion values of zero, and permits setting it with `setCredentialProperties`. Do not assume the installed Chrome supports this. If verified available, choose it before first registration/assertion for sites that accept counterless credentials. Do not switch an already-used positive counter to zero. Registration-created credentials need their counter mode set explicitly if using this approach. [Current protocol source](https://github.com/ChromeDevTools/devtools-protocol/blob/master/json/browser_protocol.json), accessed 2026-10-24.

Persist `backupEligibility` and `backupState` when supported, and restore them consistently. Do not toggle backup eligibility after registration or pretend that a software backup is hardware-bound. Unsupported required extensions, unsupported algorithms, or policies requiring genuine hardware remain reasons to fall back. [W3C backup-flag checks](https://www.w3.org/TR/2026/REC-webauthn-3-20260825/#sctn-verifying-assertion), [CDP credential properties](https://chromedevtools.github.io/devtools-protocol/tot/WebAuthn/?fw-lang=nodejs), accessed 2026-10-24.

Chitti's existing service account is described as **read-only**. That cannot upload a new enrollment record or persist changed counters to `agent`. Use a narrowly scoped enrollment/state writer, or keep counter state in a durable encrypted local store with an explicit recovery policy. Do not silently expand the reader's permissions. [Service-account access controls](https://www.1password.dev/service-accounts), accessed 2026-10-24.

### Security tradeoffs and mitigations

These are design recommendations, not claims that the virtual authenticator has production security certification.

- **Private-key extraction becomes possible.** The helper receives raw keys, and Chrome/CDP can export loaded virtual credentials. Vault encryption protects storage and transport, not a compromised process after retrieval. Keep keys and the service-account token out of model context, shell arguments, logs, recordings, and crash dumps. Use an isolated helper and load one site's key only when needed.
- **Presence and verification are simulated.** `automaticPresenceSimulation:true` and `isUserVerified:true` let software satisfy the checks. They do not prove Kausthubh touched a sensor or approved that login. Use a narrow policy allowlist and require human involvement where the account's security policy needs real verification.
- **A nickname grants no permissions.** An extra credential on Kausthubh's account normally authenticates as Kausthubh. It is not a separate agent identity or a restricted account. Use a separate site account with reduced permissions when available.
- **Prompt injection can request authorized-looking actions.** A trusted policy layer should bind the task to the approved account, exact HTTPS origins, and RP ID. Keep origin checks in Chrome; never disable origin or RP validation. Restrict account settings, recovery, credential enrollment, and other sensitive changes separately from login.
- **Revocation must happen at the relying party.** Deleting a vault note or revoking the 1Password service token does not invalidate copies already loaded or stolen. Remove the Chitti credential on the website and revoke relevant sessions after compromise.
- **Browser access is account access.** Restrict local access to CDP and the profile, use a separate OS user where practical, protect disk/backups, and keep independent human recovery credentials. Turning emulation off does not end the authenticated web session.

## 4. Alternatives and October 2026 agent integrations

| Option | What the primary sources establish | Fit for this Mac mini |
| --- | --- | --- |
| Bitwarden browser extension | Stores and invokes passkeys; JSON export includes them; mobile CXP migration is documented. | Possible alternative provider. Its standard user-facing passkey selection/unlock flow is not proof of an unattended assertion API. A JSON-to-CDP adapter would still need validation. [Passkeys](https://bitwarden.com/help/storing-passkeys/), [exports](https://bitwarden.com/help/export-your-data/), accessed 2026-10-24. |
| KeePassXC + KeePassXC-Browser | Passkeys work through a connected database and the extension. The guide shows registration/authentication confirmation dialogs and unencrypted JSON `.passkey` import/export. | Local encrypted storage is possible, but unattended approval/unlock needs separate work. No supported passkey-signing CLI is established by that guide. [User guide, Passkeys](https://keepassxc.org/docs/KeePassXC_UserGuide#_passkeys), accessed 2026-10-24. |
| `bulwarkid/virtual-fido` | Open-source virtual FIDO2/U2F USB device with encrypted credential storage and pluggable approvals; README supports Windows/Linux through USB/IP and says Mac support is coming later. | Not a documented ready Mac implementation. [Project README](https://github.com/bulwarkid/virtual-fido), accessed 2026-10-24. |
| `soft-fido2` | Rust software CTAP2 implementation with virtual-authenticator callbacks and Linux UHID transport. | Useful building block, not evidence of a production Mac browser integration. [Crate documentation](https://docs.rs/soft-fido2/latest/soft_fido2/), accessed 2026-10-24. |
| `madeye/swpasskey` | Project claims Linux/macOS virtual HID CTAP2 support. macOS requires a signed app with Apple's restricted `com.apple.developer.hid.virtual.device` entitlement. Normal operation has presence prompts; test auto-approval is Debug-only. | Worth investigation, not a verified unattended solution. No install, binary audit, or Chrome experiment was performed. [Project README](https://github.com/madeye/swpasskey), accessed 2026-10-24. |
| Yubico `python-fido2` | Implements CTAP client communication and relying-party verification. | A client library does not itself install a browser-visible software authenticator or remove hardware touch requirements. [Yubico README](https://github.com/Yubico/python-fido2), accessed 2026-10-24. |
| GitHub SoftU2F | Archived macOS software U2F project. | U2F is not a discoverable CTAP2 passkey replacement. Do not select it for this design. [Archived project](https://github.com/github/SoftU2F), accessed 2026-10-24. |

**TOTP is the simplest unattended fallback where the website allows password plus authenticator code.** Chitti can read a TOTP secret or request a current code through the SDK/CLI, for example `op item get <item-id> --vault agent --otp`. Keep output inside the helper and maintain accurate system time. This does not handle SMS-only or Duo Push-only challenges. Keeping password and TOTP in one agent-accessible vault also concentrates both factors. [1Password CLI OTP support](https://www.1password.dev/cli/reference/management-commands/item#item-get), [SDK functionality](https://www.1password.dev/sdks/functionality), accessed 2026-10-24.

### 1Password for Agents and Grok Bot

1Password announced **1Password for Agents on 2026-10-22**. Its announcement says Individual and Families accounts on `1password.com` are eligible at no extra cost; `.eu` and `.ca` are not currently supported. Availability varies by partner. This does not automatically add an integration for a custom Chitti service account. [Launch announcement](https://1password.com/blog/1password-for-ai-agents).

The official Grok Bot partner page describes specific logins approved by the user, with 1Password filling passwords or one-time codes. It says rollout is occurring over the coming days. **It does not document unattended passkey assertions, private-key export, or bypassing user approval.** Treat passkey support and approval reuse as unknown rather than inferring them from the word credentials. [1Password for Grok Bot](https://1password.com/partners/spacexsi-grokbot), accessed 2026-10-24.

### Browserbase

Browserbase's **2026-10-22** announcement documents a request, human approval, and credential fill flow. Its implementation guide requires an OAuth application registered through a **Business** account and a separate US-region Individual/Families end-user account. An existing Individual subscription and service-account token alone do not satisfy those custom-integration prerequisites. [Browserbase announcement](https://www.browserbase.com/blog/browserbase-is-partnering-with-1password-for-agents), [implementation guide](https://docs.browserbase.com/integrations/1password/agentic-autofill).

The partner-preview API runs in the 1Password extension service worker over CDP. It exposes `createAccessRequest`, `getAccessRequestStatus`, and `fillCredential`, with Agentic Mode scoped to a tab or the whole browser. This is distinct from the CDP `WebAuthn` domain. Neither this reference nor Browserbase's guide documents a passkey assertion operation. They do not establish a zero-human passkey solution. The public guide also makes explicit that the user chooses and approves the login. [1Password extension API](https://www.1password.dev/agentic-autofill/partners/extension-api), accessed 2026-10-24.

**Unknown as of the cutoff:** whether a partner has private passkey capabilities not described publicly; whether any integration can retain a suitably scoped approval for later use; whether Chitti could receive partner-preview access without a Business OAuth registration. These require vendor confirmation. No public source reviewed supports claiming that Grok Bot or Browserbase solves unattended passkeys today.

## 5. When Kausthubh is still needed

- SMS codes, Duo pushes, and captchas remain explicit human handoff points for this design. Where a site independently offers TOTP, that alternative may avoid a push; do not assume it exists.
- A real hardware security key still needs whatever touch, PIN, or biometric procedure that key/site requires. Creating a virtual authenticator cannot copy its non-exportable private key.
- Existing native platform passkeys may require OS unlock, biometrics, PIN, or phone confirmation. A CDP helper cannot simply export them from iCloud Keychain or Google's password manager.
- **Correction to the premise:** iCloud Keychain passkeys are normally synced, not inherently device-bound. Older local credentials and security-key credentials are separate cases. Apple documents cross-device use and synchronization, but not an unattended Chitti signing API. [Apple passkey security](https://support.apple.com/en-gb/102195), [passkeys.dev terminology](https://passkeys.dev/docs/reference/terms/), accessed 2026-10-24.
- Enrollment, account recovery, suspicious-login checks, device trust, and sensitive-action step-up can demand a person even after a successful automated passkey login. Apple's documented flow can also require trusted-device or security-key verification. [Apple iCloud sign-in](https://support.apple.com/en-gb/guide/icloud/mm281e3e7d/icloud), [Google passkey setup and trust checks](https://support.google.com/accounts/answer/13548313?hl=en), accessed 2026-10-24.

## Recommended design in eight lines

1. Keep Chitti in its dedicated Chrome directory and restrict remote debugging to trusted local access.
2. Use a trusted helper beside the Chrome plugin to control target-scoped virtual authenticators.
3. Enroll a separate site-side Chitti passkey on each compatible account, with human-assisted setup when required.
4. Store its raw credential record encrypted in `agent`, with secrets excluded from model context and logs.
5. Load only the matching RP's key, preserve backup flags, and serialize use with crash-safe counter state.
6. Use a narrow state writer or encrypted local state because the current vault reader cannot save updates.
7. Retain password/TOTP fallbacks and independent recovery; revoke Chitti's key at the website when needed.
8. Hand off SMS, Duo, captchas, real-device verification, and unsupported policies to Kausthubh.

## What must be verified before implementation is called working

The research supports a prototype, not a deployment claim. On the Mac mini, verify the installed Chrome protocol, simultaneous plugin/helper access, real tab/popup routing, and extension interference. Register a fresh credential at a test relying party, authenticate, restart Chrome, restore it, and authenticate again. Then test a selected real site with the correct account, repeated assertions, crash recovery, and revocation. Record the site's acceptance or rejection; do not publish a universal compatibility claim from one success. No runtime verification occurred in this research task.

ISSUES

1. Native 1Password passkeys have no supported service-account/CLI/SDK extraction or signing route.
2. Mobile Credential Exchange export exists, but the proposed migration-to-CDP chain is untested.
3. Visible Chrome can emulate a passkey; its frame-scoped keys need explicit encrypted persistence.
4. Separate Chitti credentials are feasible candidates, with site policy and counter handling unresolved.
5. Grok Bot and Browserbase document approved password/OTP filling, not unattended passkey signing.
6. Human recovery, real-device verification, SMS, Duo, captchas, and Mac/site validation remain necessary.

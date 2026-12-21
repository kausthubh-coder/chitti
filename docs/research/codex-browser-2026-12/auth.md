# Authentication, approvals and recovery

The agent can describe a sign-in form without receiving a password. A trusted component asks the user, applies the selected credential to the reviewed document, and reports an outcome. Then the agent must establish which account, if any, is active.

## Four distinct flows

| Flow | Identity and result |
|---|---|
| Codex account | The desktop sends `account/login/start` to its app server. The inspected branches support ChatGPT, device code and API key. A ChatGPT login has a login ID and URL. Completion matches the login ID, cancellation unwinds the pending login, and account updates publish the new auth mode. No account was opened or changed. |
| Browser profile | The built-in browser can receive a supplied session or fall back to a persistent app partition. The extension works with a Chrome profile. A session cookie can make an account available. Verify the visible identity before acting. |
| Website credentials | A tab may advertise `browserAuth`. The agent describes the visible choices and target fields. A trusted prompt collects credentials. One inspected path returns a short-lived reference to the service. The agent-facing result has status and optional metadata. |
| Sign in with ChatGPT | The `siwc` capability can detect candidates, authenticate and inspect the outcome. Detection alone starts nothing. Saved approval is scoped to the ChatGPT account and site origin. An initiated flow may still need consent. |

See C, S5, S6, D and R in [the ledger](evidence.md). This investigation did not inspect personal profile databases, browser history, account settings, tokens or a password vault.

## Sign-in state machine

1. **Observe.** Identify the current URL, sign-in controls and user state. If the requested account is already active, continue. Preserve an explicitly selected browser. Without a user preference, the packaged guidance permits considering another available browser after a visible sign-in block.
2. **Select a method.** For a supported ChatGPT button use the separate sign-in flow. For multiple methods present the actual options. For account creation, an unsupported challenge or an unavailable credential capability, switch to manual assistance when supported. Do not collect a password in conversation.
3. **Describe the form.** `browserAuth.request` accepts an origin, fields and optional choices, QR marker or submit descriptor. A locator must belong to this browser and tab. The client converts it to a selector. A QR-only request contains no fields. A submit descriptor expresses an explicit click or Enter on a target.
4. **Bind the document.** The service checks frame-action authority and backend availability. It compares the security origin and frame URL with the requested origin. It retains frame ID, loader ID and URL. The credential frame additionally has a target identity. It inspects field visibility, uniqueness and form relationships. A hidden field can yield `locator_invalid` with the field ID and `not_user_visible`.
5. **Review.** Depending on deployment, an automated safety check can examine proposed targets and their presentation. This is separate from credential consent. The inspected auth prompt requires user input and excludes automatic approval. The desktop accepts the browser-auth metadata only on the expected form request. Stale or unsupported flows can stop here.
6. **Apply.** A trusted prompt may return a credential reference to a broker or the host may apply the credential and report a receipt. The ordinary and private submission branches differ. The service can revalidate the reviewed presentation, selected option, field, frame, loader, URL and submission origin while waiting and before acting. Keep the form in the trusted browser process. Do not pass credentials through the model, event log or screenshot history.
7. **Reinspect.** A login may redirect, reveal an MFA challenge, show an error, change accounts or leave the same form visible. Verify a signed-in indicator and the intended account. Continue only from current evidence.

The fields route permits up to six fields and two to ten options when options are present. Each option describes either a selector or a set of field IDs. The service rejects duplicate IDs, repeated field selectors, duplicate option targets, unknown field references and a click-submit targeting a credential field. Enter can target a field. These constraints combine client parsing and service validation. The [isolated tests](decisions.json) cover the consistency predicate separately.

### What crosses the boundary

| Sender | Recipient | Data |
|---|---|---|
| Agent | Client | Origin, visible field descriptions, same-tab selectors, optional submit intent. See `auth.request.fields` and `auth.request.qr` in [wire.json](wire.json). |
| Service | Trusted approval UI | Challenge identity, origin, frame origin, requested fields and submit intent. Depending on the backend, also choices, expiry, a screenshot, QR presentation or account hint. Treat this as private UI data. |
| Trusted UI | Service or broker | Accept, decline or cancel. Reference-based paths pass an opaque selection or receive a host receipt. A reference is sensitive even if it contains no password. |
| Service | Agent | Validated status, optional selected option, recovery handle, field error or bounded diagnostics. The probe supplied an undeclared field in a fake response. The client stripped it. |

The service also has a split flow, `requestCredentials` followed by `fillCredentials`. The former can return `ready` with a handle. The latter accepts the handle or explicit resume, indexed fields, optional snapshot identity and optional submit index. Some branches require a current snapshot and verify input types. The packaged defaults hide these methods on all four backend types. The normal fixture saw only the single-request path. The split flow is conditional, with no evidence it was active on this laptop.

### MFA and account consent

- The email-code branch uses a separate approval preference. The inspected request path checks HTTPS, session, frame origin and the shape of the required field. It rejects mixing the OTP request with options, QR or password fields. The actual mailbox service and code delivery were not tested.
- For a QR sign-in, the user completes the challenge on their device. Reinspect the website afterward. Approval to begin sign-in does not imply that the website accepted it.
- For `siwc`, record the detected target and account, check the page, resolve permission using both account and origin, then recheck the account and page before starting. The code has an account-changed outcome and an explicit cloud-CDP branch that does not consult the ordinary saved decision. Check the outcome even after initiation.
- Credential handling does not cover payments, account creation, CAPTCHA solving or password changes. Keep those on separate paths.

## Outcomes an adapter needs to preserve

| Result or event | Next action in a reconstruction |
|---|---|
| `ready` | A selection exists. Proceed only through the supported fill flow. |
| `filled` | Inspect what the page shows before any separate submission. |
| `submitted` or `initiated` | Inspect the new page for completion or the next challenge. |
| `origin_changed`, `page_changed`, `locator_invalid` | Discard stale bindings. Observe again and prepare a fresh request if still needed. |
| `declined`, `cancelled` | Stop that attempt. Do not turn a refusal into an automatic retry. |
| `declined` with `user_took_over` | Wait for return of control. Inspect only the final state. |
| `unavailable` | Stop automated entry. Preserve the tab for manual sign-in if appropriate. |
| `expired`, `unknown`, `submission_failed`, `submission_timed_out` | Treat side effects as uncertain. Look for evidence of prior input before considering another attempt. |

This table combines related APIs. Each individual result union is in [browser.d.ts](browser.d.ts). The recovery actions are implementation guidance.

## Browser prompts, takeover and high-impact actions

The native prompt object carries the requesting origin, embedding origin, permissions, variant and available actions. To answer a pending prompt, the desktop checks the current owner window, tab, conversation, page, presentation and mount generation. A torn-down or replaced page cannot reuse that prompt through the inspected handler. The standard Electron permission check and request handlers default to false in this session setup. The browser-specific prompt handler supplies a separate path.

The cloud renderer distinguishes observing, controlling and another viewer controlling. Its button toggles between Take over and Return control. The shared sign-in UI also has a recovery path. A tab mark preserves work across turns. A manual handoff requests control transfer. They are separate operations. The installed desktop build does not prove local availability of every cloud control.

For Chitti, give the human exclusive input while they control the page. Pause waiting workers and withdraw stale cards. On return, acquire a fresh lease and inspect the final page. Treat a disconnect as uncertain ownership until the server confirms release.

The packaged confirmation guide requires a fresh decision for consequential acts such as sending messages, deleting data, paying or transmitting sensitive data. It treats entering sensitive text as transmission. It allows specific pre-authorization for some logins and file operations. That guidance and a browser's own permission dialog may both apply. For example, a download can require a service prompt even when the agent guidance permits the download.

## Where Chitti already matches

`apps/server/src/logins/loginTools.ts` around lines 489–545 rechecks revocation, reacquires the lease, resolves the tab and host, inspects the destination, checks expiry and claims the card before entry. `apps/server/src/logins/loginPage.logic.ts` around lines 66–78 includes the page URL, form action and method, field identity and submit overrides in its destination.

A useful next parity test changes the document without changing its URL or form markup while a card is open. Verify whether the original card becomes invalid. The Codex identity predicate rejected a changed loader in isolation. The Chitti comparison here was source inspection only. It does not establish a live defect.

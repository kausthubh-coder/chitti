# Codex Browser Use on Windows, December 2026

A signed-in browser, permission to read a site, and consent to submit a form answer different questions. Keep those decisions separate. A tab can stay signed in across tasks while the agent loses control at the end of each turn.

I examined the Windows package `OpenAI.Codex 26.1215.5372.0`, internal app and Browser plugin `26.1215.41732`. This is a behavior specification for Chitti. The [earlier Mac investigation](../research-codex-browser.md) describes a different installation.

## What can be reproduced

| Deliverable | Use it for | Evidence |
|---|---|---|
| [Public types](browser.d.ts) and [availability](availability.tsv) | Implement the object model, then hide unsupported members. | 23 interfaces, 157 members and 78 supporting types from the bundled manifest. Four missing auth aliases are reconstructed. |
| [Client requests](wire.json) | Compare the JSON an adapter emits, including selector strings and optional fields. | 53 sends recorded from the real client with a simulated service, including a failed click. |
| [Decisions](decisions.json) | Feed identical inputs to a new implementation and compare outcomes. | 60 cases evaluated by selected functions from the shipped service with synthetic inputs. |
| [Authentication and handoff](auth.md) | Build sign-in, takeover and recovery with a trusted UI. | Client probes plus inspection of service, desktop and renderer. No credentials entered. |
| [Proof and reproduction](evidence.md) | Re-run each probe, find source locations and identify gaps. | Digests, REA records, exact scope and pending tests. |

A type in the manifest establishes a possible call. The runtime decides whether the caller can see it. A recorded send proves serialization. An isolated decision proves the selected function's output on that input. Neither proves a real browser completed an action.

## 1. From an agent call to a tab

`agent.browsers` → browser client → trusted Node REPL RPC → browser service → chosen backend → page. The client and service have different responsibilities.

1. **Set up.** The Browser and Chrome clients have identical SHA-256 digests. The client requests `setup` on channel `browser`. It sends the environment, defaulting to `codex-app`, and optional documentation preferences. The reply supplies `apiManifest` and `disabledMemberIds`. Calls use `execute`. Some methods also report started, returned or thrown outcomes through `reportApiCall`.
2. **Expose supported methods.** Begin with disabled members. For each qualified name, apply an explicit backend support override when present, otherwise its manifest default. An initially disabled member stays disabled. The client proxy hides unsupported properties from reads, membership tests and enumeration. Add advertised browser and tab capabilities separately. The client recognizes `iab`, `extension`, `cdp` and `mcpapps`. The last two are internal backend types. Their presence says nothing about which ones are connected.
3. **Bind the owner.** The service carries session and turn IDs. A thread can supply separate context for automated review. The transport can retain the previous parameters for cleanup. The local access path verifies a signed response for the requested session. Treat access failure as a closed session. The Windows host and extension are separate trust boundaries. Do not build a replacement around their private IPC.
4. **Resolve the target.** Discovery returns browser ID, name and type, sometimes family, profile name, extension instance or Codex session metadata. Exact browser selection and URL routing are different operations. Preserve an explicit user selection. An existing Tab keeps its original browser ID.
5. **Acquire authority for this command.** Handlers specify what they need. The service prepares policy checks and potential prompts together, waits for checks, then calls approval functions in sequence. It can check cancellation between prompts. A failed check records the gate and reason. The browser command proceeds only after the required checks succeed.
6. **Perform the operation.** The selected adapter handles a typed command. The service can also forward backend-specific operations. It tracks navigation, tab ownership and turn cleanup. The client handles display side effects separately and rejects empty transport results. Auth methods additionally parse their output.
7. **Inspect the result.** The caller should look for the smallest reliable change on the page. A navigation commit, click or submitted credential is insufficient evidence that the user's task succeeded.

Source anchors are in [the ledger](evidence.md), entries C, S1 through S8, D and R.

## 2. Browser routing and tab ownership

### Choosing a browser

The default chooser prefers the first built-in browser, then the preferred extension instance, then any extension, then the first available backend. URL selection refreshes the inventory and applies this order.

1. If only one browser exists, select it. For `file:`, localhost, its subdomains and the loopbacks tested in the code, prefer the built-in browser when present.
2. Ask built-in browsers for their tabs and extensions for user tabs. A failed or timed-out list contributes no URLs. This build gives that read a one-second budget. This is a code constant.
3. Compare all candidates at each level before moving to the next. The levels are normalized URL excluding the fragment, origin plus pathname, hostname, then parent or child hostname. The last check requires a dot boundary and a dotted, non-IP shorter name. It does not compute a registrable domain.
4. At the first nonempty level choose built-in, preferred extension, then first match. With no match prefer built-in, then a preferred or first extension, then the first remaining backend. Report no browser if none exists.

A Chrome tab on the exact invoice can win over a built-in tab on the same host. The built-in browser wins if both match equally. A hostname match can ignore a port or scheme. **Never carry a grant across a routing match.** Access checks use their own resource keys.

### Opening and claiming

The bundled instructions match an explicit tab mention against the correct browser instance, then provider tab ID, title and URL. On a change, stop and resolve again. For built-in tabs use `tabs.list` then `tabs.get`. For an external user tab use `user.openTabs` then `user.claimTab`. In the recorded client call the claim transmits just browser ID and tab ID. The richer comparison belongs in the caller. Further extension-side validation remains unknown.

The service records who acquired each tab and the turn that claimed it. After an asynchronous claim returns, it checks the session and turn again. A missing tab invalidates its checkout, claim and pending events. When supported, a subsequent turn can reclaim the tab before acting. A disconnected browser requires fresh handles. An empty tab list alone does not.

| State at turn end | Expected behavior from packaged instructions |
|---|---|
| Agent created, unmarked | Close the temporary tab. |
| User owned, unmarked | Release control and leave it open. |
| Marked `handoff` | Retain unfinished work for the next turn, including sign-in and approval. Renew the mark if waiting again. |
| Marked `deliverable` | Keep the page as the requested output. |

The latest mark in a turn wins. The manifest routes Stop, Interrupt and SubagentStop to `turn_ended`. The service tracks cleanup by session and turn, clears page clipboards and pending navigations, detaches tabs for the matching turn and signals the backend even if local cleanup fails. The final close-versus-release behavior needs a live backend test.

## 3. Reading and acting

| Operation | Implementation details |
|---|---|
| Navigate | Reserve the tab, check the destination, follow the session tab, enable page events and inspect previous frame state. Arm the event listener before `Page.navigate`. Match the response with frame and loader events or a same-document event. Keep downloads and navigation failures separate. The inspected handler defaults to a ten-second timeout. |
| Observe | The DOM snapshot handler checks the current document, builds an ARIA snapshot, identifies visible frames and can insert child snapshots at their parent positions. Document-only mode omits expansion. Sign in with ChatGPT detection can attach a snapshot identity and discard stale results. |
| Select | Role, text, label and test-ID methods build selectors locally. Frame and nth selectors add segments. The action sends the composite selector. `fill` and `type` both emitted `playwright_locator_fill` with different `replace` values. |
| Diagnose | A failed click generated a count request with diagnostics and a separate one-second budget. It did not send another click. Inspect the new page and the match count before deciding whether to retry. |
| Alternate controls | The client supports a visible DOM with node IDs, coordinate actions, screenshots, dialogs and clipboard. AX methods use accessibility indices when enabled. AX and manual takeover were absent in the default built-in fixture. Always ask the live browser which methods exist. |
| Download | Start waiting before the action. A download event yields an ID. A separate path request can return null. The service distinguishes browser and runtime destinations and rechecks a changed download source. |
| Upload | Start the chooser wait before clicking the input. Keep the chooser ID and multiple-selection flag. Validate the target and files, acquire upload authority and only then assign files. A staged path also calculates digests. Consume the chooser after success. The fixture uses a synthetic name and opens no file. |

The guide favors a background browser for research and visible presentation for work the user wants to watch. Visibility, control and permission are independent. The packaged guidance favors available connectors for semantic tasks unless the user selected a browser. These are agent instructions.

## 4. Permission model

### Checks requested by the service

| Request | Checks visible in the inspected handlers |
|---|---|
| Navigate or initiate network traffic | Host restrictions, URL policy, origin policy and origin approval for recognized destinations. |
| Observe a document or act in a frame | Shared document authorization adds site safety. Background reads can require an existing decision. Frame actions and observations are distinct audit entries. |
| Read history | Separate managed and local policy, then a history decision. Built-in and extension preferences use different keys. |
| Upload or download | Separate directional permission and approval. Downloads can also involve host, URL, site status, source changes or cross-origin assets. |
| Raw DevTools access | Feature configuration, per-origin policy and its own approval. Ordinary automation can use CDP internally without exposing raw DevTools to the agent. |
| Invoke a site's WebMCP tool | Check site tools configuration and page access. Require JSON-compatible input. The approval describes tool, origin and input. The handler rechecks the page URL after waiting. |
| Camera or microphone | A website request goes to the built-in browser's native prompt path. The agent permission matrix is separate. |
| Pay, send, submit or delete | The packaged confirmation guide asks for action-time confirmation. A generic click checks frame authority. The inspected code does not establish a universal classifier for the business meaning of every click. |

These are conditional checks. The backend, operation and policy determine which ones run. A policy allowing access means the operation is eligible for approval. It does not establish user consent.

### Policy merge

Normalize HTTP(S) origins with scheme, hostname and effective port. The tested wildcard `*.school.example` excludes the apex. `**.school.example` includes it. A file resource uses a URL without query or fragment. The shipped preference reader also handles older host-and-port entries.

Within a layer, resolve each field separately. A restrictive matching rule wins. Otherwise an unambiguous matching permissive rule can replace that layer's default. Canonically duplicated patterns cannot supply a permissive override. Combine the managed and local results with the restrictive value winning. Blocking access also blocks upload, download, raw DevTools and auto-review in the effective policy. A restriction on remembered approvals and a turn-only lifetime are separate fields.

The service's baseline for an unspecified origin permits the policy checks, permits persistence and uses thread lifetime. Network restrictions, feature settings, safety and the approval resolver still apply. The renderer exposes defaults plus site exceptions for browsing, download, upload, site tools and debug access. A separate page controls browser device permissions.

### Saved decisions

Keep origin, upload, download, raw DevTools and Sign in with ChatGPT records separate. The last uses both account and origin. The client can ask for a decision, receive a human response or use an eligible automated reviewer. Do not collapse reviewer, scope and resource into a single boolean.

| Inputs after policy checks | Isolated result |
|---|---|
| No matching decision | No automatic answer. The caller decides whether to prompt or stop. |
| Global denial and chat allow | Deny. |
| Chat denial and global always-allow mode or matching wildcard | Deny. |
| Chat denial and exact global origin allow with persistence permitted and no global deny | Approve globally in this build. This exception concerns origin access. |
| Origin allowed, request is upload or raw DevTools | No automatic answer from the origin grant. |
| Human origin accept or decline with no scope | Save the corresponding conversation decision in the tested preference function. Cancellation stores neither. |
| Human upload accept with no scope | No remembered upload grant. An explicit session scope can persist it for the conversation. |
| Global origin accept with persistence disallowed | Reduce to conversation scope. A turn-only policy can shorten it again. |
| Same account and site after a saved ChatGPT sign-in approval | The saved decision matches. A different account does not match. |

These results exercise the preference resolver and writer with fake storage. A UI choice may supply extra metadata. In particular, do not equate a label like “Allow once” with a missing scope on every resource.

The legacy reviewer cache tracks session, turn, origin and an expiry. The newer path can share in-flight review for a thread and origin, then recheck policy and cached authority. It can revoke a decision after a decline. The automated reviewer's reasoning and server rollout are unknown. The history setting offers ask, allow and disable. Download prompts can offer once, session, always for this site, and all sites only when advertised. Requests for the same session and download origin queue and recheck the saved answer before asking again.

### Implementation choices for Chitti

Retain the existing per-bot browser lease, trusted credential entry and explicit payment and submission approvals. The following are recommendations for Chitti.

- Keep bot identity, browser profile, provider tab, owning turn and document identity together. Recheck ownership after any wait. Make the UI reject a stale approval even if the button is still visible.
- Bind a consequential approval to the account, destination, action, displayed values and a short-lived request ID. Consume the decision atomically before performing the action. Resolve an uncertain result by reading the destination before offering a retry.
- Record requested authority, resource, reviewer, scope, final decision, reason and result. Keep secret material, full sensitive URLs and form values out of shared logs. The shipped service can include transfer paths in its own records.
- Track the user's visible browser separately from the automation lease. On takeover, suspend worker input until control returns and re-inspect the final page.

For the installed version, [OpenAI's browser guide](https://help.openai.com/en/articles/20001277-using-the-built-in-browser-in-the-chatgpt-desktop-app) corroborates separate built-in and Chrome state. [Workspace controls](https://help.openai.com/en/articles/20001510-manage-browser-and-computer-use-in-your-enterprise-workspace) distinguish manual browsing, agent browser access and computer use. The exact decision cases above come from the local artifact.

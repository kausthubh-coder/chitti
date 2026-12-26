# Claude in Chrome and the Codex extension: browser use and permissions, December 2026

Chitti's bots get stuck on forms because Chitti guesses from labels where the other two agents let the page or the model say what is what. Codex finds the upload input by letting the page open its own file chooser. It finds a sign-in form's fields because the model names them, and only then does Codex validate them. Claude in Chrome reads pages that contain password and card fields and blanks those fields' values. Chitti refuses those pages outright. Neither shipping agent classifies a click by its button label at runtime. Codex leaves "is this a submit" to model instructions. Claude in Chrome asks per site, or once for a whole plan.

The three changes worth copying first:

1. **Bind an upload to the file chooser the page opens.** Codex intercepts the chooser and gets the exact `<input type=file>` the page picked, then attaches the files to it. Chitti already intercepts the chooser, but it cancels it and makes the bot name the upload button by label (`browserComputer.ts:270`, `screenApproval.ts:97-106`).
2. **Read pages that hold password, code or card fields, with those values blanked.** Claude in Chrome redacts the values and keeps reading. Chitti's `look` returns "Use sign_in for this private page" for the whole page (`browserView.ts:31-36`). A job form with a "create a password" field or a checkout page is then invisible to the bot.
3. **Let the bot nominate the sign-in fields and have Chitti validate them.** Codex's `browserAuth.request` takes fields by element index. The service checks origin, frame, visibility and uniqueness, and only then does a trusted prompt fill. Chitti's `signInTarget` only accepts top-frame forms on the exact host with name-based username detection, so other pages get "no form Chitti can fill safely" (`loginTools.ts:493`).

The rest of the ranking, the side-by-side table and the evidence follow. Each claim carries a mark:

- **[O]** observed in the shipped file at the anchor given, listed in [the evidence ledger](browser-extensions-2026-12/evidence.md).
- **[I]** inferred from observed code.
- **[U]** unknown.

## What was examined

| Target | Version and location | How |
|---|---|---|
| Claude in Chrome | Extension `fcoeoabgfenejglbffodgkkbkcdhcgfn` 1.0.121, Chrome `Profile 2`. Manifest name "Claude". | Copied to a scratch folder, pretty-printed, read at the anchors. REA parsed the service worker, tool bundle and accessibility-tree script. |
| Codex extension | Extension `hehggadaopoacecdllhhajmbjkdcmajg` 1.26.1217.11231, `Profile 2`. Manifest name "ChatGPT", description "Control your browser with ChatGPT.", side panel `codex-work-sidepanel.html`. | Same. REA parsed `background.js`. The in-extension kernel `chunks/js-kernel-host-*.js` holds the same authority gates as the desktop service. |
| Codex desktop service and plugin | Earlier thread's notes, copied unchanged to [codex-browser-2026-12/](codex-browser-2026-12/README.md). Plugin docs in `~/.codex/plugins/cache/openai-bundled/chrome/26.1215.41732/docs/`. | Not redone. This note only fills the gaps. |
| Chitti | `main` at `cfa60d8`. PR #269 (approve the control and its form, not the whole page) is open and not merged. | Source reading of `apps/server/src/screen/`, `apps/server/src/logins/`, `packages/core/src/approvalGroup.logic.ts` and `docs/architecture.html`. |

Nothing was run against a signed-in profile. No cookies, tokens or saved passwords were read. Extension folders contain only shipped code. I ran no runtime probe. Static reading answered each question to the level marked below, and a throwaway-profile run would not have exercised the permission prompts without an account.

## 1. Claude in Chrome: reading, clicking and addressing

**Reading.** `read_page` injects a script that builds a text accessibility tree of the page and returns it with the viewport size, capped at 50,000 characters by default. It takes `filter: "interactive" | "all"`, `depth` (default 15) and `ref_id`, which reads just one subtree [O: `read_page` tool]. The script lives in a content script injected into every frame at `document_start` (`assets/accessibility-tree.js-*`, manifest `content_scripts`) [O]. Other read tools:

- `get_page_text` returns page text.
- `find` takes a natural-language query ("login button") and returns up to 20 elements with refs [O: `find` tool]. A helper model matches the query to the tree [I].
- `computer` has `screenshot` and `zoom`. A scaled screenshot keeps coordinates in the full-resolution frame [O: `computer` schema].

**Sensitive fields are redacted, not refused.** The tree marks a field sensitive in four cases: `type=password|hidden`, an autocomplete of `current-password|new-password|one-time-code|cc-number|cc-csc|cc-exp*`, CSS text-security masking, or a `claude.sensitiveField` symbol. Their values print as `[value redacted]` and the rest of the page still reads [O: accessibility-tree `"one-time-code"`, `"[value redacted]"`].

**Addressing.** Each listed element gets `ref_N`, kept in `window.__claudeElementMap` as a `WeakRef` with a reverse map, so the same element keeps its ref across reads [O: `new WeakRef(`]. A dead ref returns `ref_stale`: "It may have been removed from the page. Use read_page without ref_id" [O]. A file input is listed with role `file-input` even when hidden, so the model can target it directly [O: `"file-input"`]. Before reading, the tool pins the page. If the tab's origin changes while it reads, it returns "this tab moved to a different page as Claude began to read it, so nothing was read" [O].

**Acting.** `computer` takes `left_click`, `right_click`, `double_click`, `triple_click`, `type`, `key`, `scroll`, `scroll_to`, `hover`, `left_click_drag`, `wait` and `zoom`. A click takes either `coordinate` or `ref`, never both [O: `computer` schema]. `form_input` sets a value on a ref: a string, a checkbox boolean, or a select option by value or text [O: `form_input`]. `file_upload` is covered in section 2. `javascript_tool` runs page JavaScript under its own permission kind [O: `EXECUTE_JAVASCRIPT`].

## 2. Claude in Chrome: permissions

**Three modes.** The modes are `ask`, `follow_a_plan` and `skip_all_permission_checks` [O: sidePanelContexts `"follow_a_plan","skip_all_permission_checks"`].

- In `ask` mode every tool checks the tab's URL with `permissionManager.checkPermission(url, toolUseId)`. Without a grant, the tool returns `{type: "permission_required", tool: <kind>, url}`. The kinds are navigate, read page content, read console, read network, click, type, upload, domain transition, plan approval, execute JavaScript and page tools. The side panel then shows a prompt [O: `READ_PAGE_CONTENT="read_page_content"` and each tool's `permission_required`].
- For a click, the prompt carries a screenshot with the click point marked [O: `computer` dispatcher]. If a JavaScript alert is open, the prompt quotes it: "This will press OK on: ... End of the pop-up's words." [O: `answer a pop-up from`].
- In `follow_a_plan` mode, the system reminder says "Before executing any tools, you must first present a plan ... using the update_plan tool". The plan has `domains` and 3 to 7 `approach` lines [O: `You are in planning mode`, `update_plan`]. One approval stores the domains as turn-approved, and actions on them then run without prompts [O: `setTurnApprovedDomains(`]. While a plan is active, a host outside it is refused (`offPlanHost`) [O: `async checkPermission(`].
- `skip_all_permission_checks` allows everything. Site blocks still apply [O].

**Grants.** A grant has a scope (`netloc`, or `domain_transition` from one host to another), an action (allow or deny) and a duration [O: `async grantPermission(`].

- `once` is bound to one tool-use ID and origin, and is consumed on use [O: `findApplicablePermission(`].
- `always` persists, per surface (side panel or MCP).
- A deny always wins over an allow for the same netloc.
- Moving to another domain needs its own `domain_transition` grant or a turn-approved domain [O].

**Site categories enforced by the extension.** Before acting, Claude in Chrome posts the URL to `api.anthropic.com/api/web/url_hash_check/browser_extension` and caches the category for 5 minutes [O: `url_hash_check/browser_extension`].

- Categories 1 and 2, org-blocked sites and failed lookups block navigation [O: navigate tool].
- An org "read-only" site lets Claude read but not click or type: "Your organization doesn't let Claude click or type on this site. Claude can still read it." [O: `site_read_only`]
- A "sign-in only" category also exists [O: `category_sign_in`].
- Claude's own Settings, Customize and Plugins pages are off limits [O: `claude_settings_off_limits`].
- `about:blank` and `blob:` tabs are refused because "Claude in Chrome cannot tell which site, if any, the page belongs to" [O].

**Consequential actions.** I found no runtime check that classifies a click as pay, send, submit or delete before running it [O, bounded search of the tool bundle and service worker for the action path]. The gate is the per-site prompt or the plan approval. Any rule like "confirm before purchases" lives in model instructions. Those instructions are not in the bundle. The `update_plan` description is replaceable through `setPromptsConfig`, which suggests the prompts are server-supplied [I]. Their content is unknown [U].

**Logins.** The service worker has a full sign-in fill pipeline [O: `function signInForm`, `function stepNamesAnAct`]:

- A login vault (`e.vault.logins`).
- A classifier that decides whether a form is "a plain sign-in form". It returns `no_button`, `form_not_plain` (a `target` or `<base target>` that leaves the page) or `not_a_sign_in_form`.
- A multilingual lexicon that refuses when the form or page "names an act": pay amounts, "delete account", "grant access", "link a device", "turn off 2FA", currency figures.
- A server check (`/form`) that can answer "not a sign-in" or "bank".

In 1.0.121 the fill entry point returns `{end: "not_filled", missed: "not_opened"}` and the save entry point returns `"not_saved"`, so the feature is compiled in but switched off [O: `missed:"not_opened"`]. It is the closest thing to Chitti's `sign_in` in either extension. Its rules for spotting a sign-in button are broad: `login|logon|signin|signon`, plus `submit|continue|next|go|enter|ok|verify` for code steps. Its refusals are narrow: the form leaves the site, or the page names an act.

**Captchas.** I found no captcha-solving gate for third-party sites [O, bounded search]. The extension finds hCaptcha frames by sitekey. It uses `declarativeNetRequest` rules to stop controlled tabs from loading Anthropic's own hCaptcha [O: `excludedInitiatorDomains:["claude.ai","hcaptcha.com"]`]. Whether the model is told to stop at captchas is unknown [U].

**Uploads.** `file_upload` takes file bytes (base64, 10 MB total) and a ref. It refuses anything that is not `<input type=file>`: "Element is not a file input. Found: <button> ... call read_page with filter "all" and look for type="file"" [O]. It writes through a `DataTransfer` and fires `input` and `change`. Its description tells the model: "Do not click on file upload buttons or file inputs, clicking opens a native file picker dialog that you cannot see" [O]. Uploads need the site's upload permission like any other action [O: `UPLOAD_IMAGE` checks].

**Takeover.** Claude works in its own tab group, with a "Stop Claude" command and an on-page indicator (manifest `commands`, `agent-visual-indicator.js`) [O]. I found no exclusive-control lease or explicit hand-back flow for the human [U].

## 3. Codex: what the extension itself enforces

The earlier thread mapped the desktop service: routing, tab ownership, origin, upload and download policy, saved decisions, `browserAuth` and `siwc`. See [codex-browser-2026-12/README.md](codex-browser-2026-12/README.md) and [auth.md](codex-browser-2026-12/auth.md). The extension adds the following.

**The gates run inside the extension too.** `chunks/js-kernel-host-*.js` holds the same authority builder: `originApproval`, `uploadApproval`, `downloadApproval`, `historyApproval`, `fullCdpApproval` and `webMcpApproval`. Every grant or denial is logged as `codex.browser_use.authority_acquisition` [O: `gate:"originApproval"`, `codex.browser_use.authority_acquisition`]. An upload prompt reads "Allow upload to {origin}?" and offers `session` and `always` when persistence is allowed for that origin [O: `Allow upload to `]. So the extension enforces these gates even without the desktop app [I].

**Reading and addressing.** The extension holds the `debugger` permission. It reads with CDP `Accessibility.getFullAXTree`, `DOM.getNodeForLocation` and `DOM.describeNode`, and acts with `Input.dispatchMouseEvent` and `Input.insertText` [O: `background.js` `Accessibility.getFullAXTree`]. A Rust or WASM module (`browser-accessibility.wasm`) turns the tree into text "revisions" with element indices. It keeps an identity for each element, so an index from an old revision can be checked, and it diffs against the previous revision [O: `computer_use_browser_wasm_revision_identity_length`]. The model gets `tab.ax.write()` and acts by index (`click`, `setValue`, `typeText`, `performSecondaryAction`). It must re-read after acting and never reuse old indices (plugin `docs/accessibility.md`) [O].

**Uploads.** The upload flow has three steps [O: `playwright_wait_for_file_chooser`, `playwright_file_chooser_set_files`]:

1. `playwright_wait_for_file_chooser` turns on `Page.setInterceptFileChooserDialog`. When the page opens a chooser, it stores `{tabId, backendNodeId, isMultiple}` under a new chooser ID.
2. The model clicks whatever opens the chooser: the input, a label or a styled button.
3. `playwright_file_chooser_set_files` checks act-in-frame authority, that the chooser belongs to this tab, and the multiple-files flag. It acquires `uploadFiles` authority for the tab's origin, calls `DOM.setFileInputFiles` on that exact `backendNodeId` and consumes the chooser.

Raw CDP access refuses `DOM.setFileInputFiles` and `Page.setInterceptFileChooserDialog` with "Use tab.playwright.waitForEvent("filechooser") and chooser.setFiles(...) instead" [O: `"DOM.setFileInputFiles","Input.dispatchKeyEvent"`]. The page, not a label match, decides which input gets the file.

**Captchas are enforced at runtime.** The `captchaGuidance` capability's `check()` sends `tab_captcha_guidance_check` and returns `allowed` (source `automatic` or `user`), `declined` or `unavailable` [O: `tab_captcha_guidance_check`]. Each attempt spends from a 24-hour automatic allowance per site, across conversations and subdomains. After that, or under an "always ask" rule, the user must approve each attempt. The model must not ask in chat or offer ongoing permission [O: `The 24-hour allowance spans conversations`]. A per-account server flag `dot_rule_allows_solving_captchas` feeds the decision [O]. The allowance size is server-side [U].

**Sign-in and handoff.** The extension carries the `browserAuth` wire types. `tab_browser_auth_request_credentials` takes fields by AX `element_index`, either `username_password` with a username type or `password`, or an OTP handle. The result can carry `reason: "user_took_over"` [O: `tab_browser_auth_request_credentials`, `"user_took_over"`]. Handoff reasons are `authentication`, `captcha`, `user_requested` and `other` [O]. A `browsingIssue.report()` capability records why sign-in, checkout or search failed: `captcha_failed`, `hard_block` and so on. The model must report before retrying [O].

**Other extensions' frames.** A content script blanks iframes from other extensions, such as password-manager popups, in controlled tabs, so the agent cannot click into them [O: `__codexForeignExtensionFrameMonitor`].

**Consequential actions.** As the earlier notes found, the click path checks frame authority only. Pay, send, submit and delete confirmations are model-instructed through `docs/confirmations.md`. That file asks for one confirmation that groups "multiple imminent, well-defined risky actions", and asks to "confirm at the end when ready, except confirm before typing sensitive data" [O: plugin docs]. I found no runtime classifier for these in the extension either [O, bounded search].

## 4. Side by side

| | Codex extension | Claude in Chrome 1.0.121 | Chitti today (`main`) |
|---|---|---|---|
| Page reading | CDP full AX tree, turned into indexed text revisions by WASM, sent as diffs. Screenshot on request. | Injected script builds an AX-like tree, with interactive or all elements, depth and subtree options. `find` by natural language. Screenshot and zoom. | Own DOM walker in `browserView.ts` lists targets with refs, plus a screenshot. Refuses the whole page if any password, OTP or card field exists (`browserView.ts:31-36`). |
| Element addressing | `element_index` from the latest revision, with an identity per element. Playwright-style locators as a fallback. | `ref_N` in a per-page `WeakRef` map that is stable across reads and returns `ref_stale` when gone. Or coordinates. | Refs `docid-N` in a WeakMap with an identity check. Clicks at the element's point, re-checked before sending (`browserComputer.ts:236-249`). |
| Consequential-action gate | No runtime classifier. The model is told by `confirmations.md`. Runtime gates cover access kinds: origin, upload, download, history, raw CDP, WebMCP, captcha, ChatGPT sign-in, credentials. | No runtime classifier. A per-site prompt for each tool kind in ask mode (with the click point and dialog text), one plan approval in plan mode. A server site category can block or make a site read-only. | The `final` label regex plus file inputs and submit buttons route to `request_approval` (`browserView.ts:90-120`). The card reviews the control and page (control and form after #269), with a digest re-check before the click. Bots on Forms Allow self-approve (`formsUnasked`). |
| Per-site permissions | Origin approval saved once, per session or always. Managed policy merges with local policy. An automated reviewer can answer. Separate upload and download grants per origin. | Netloc grants: once (bound to one tool use) or always, plus deny. Domain-transition grants. Turn-approved plan domains. Org read-only and blocked categories. | None per site. Login grants per bot and host. Forms and uploads is per bot, not per site. Script access per card. |
| Uploads | The page opens a chooser, the extension intercepts it and binds to that chooser's `backendNodeId`. Upload authority per origin. Raw `setFileInputFiles` is banned. | Sets bytes on a `file-input` ref through `DataTransfer`. Never clicks the picker. 10 MB cap. Site permission needed. | `browser_attachments` plus `request_approval` with the upload button's label. Picker buttons matched by a label regex, refused as ambiguous when the scope has more than one file input (`screenApproval.ts:97-106`, `139`, `192`). The chooser is intercepted only at approval time. When the bot clicks, it is cancelled (`browserComputer.ts:270`). |
| Sign-in and captcha | `browserAuth`: the model names fields by index, the service validates origin, frame and visibility, a trusted prompt fills, results come back as handles. `captchaGuidance`: 24-hour per-site allowance, then one-time approval. | Sign-in fill pipeline compiled in but switched off in this build. "Sign-in only" site category. No third-party captcha gate found. | `sign_in` with the 1Password vault. Fills only top-frame, exact-host forms whose username field matches name or id hints (`loginPage.logic.ts:32-60`). Otherwise posts a blocked card "no form Chitti can fill safely" (`loginTools.ts:493`). Captchas get a blocked card. |
| Takeover | Tab marked `handoff` across turns. `user_took_over` result. Take over and Return control in the cloud viewer. | Own tab group, a Stop command and an indicator. No exclusive human lease found. | Blocked card with live screen and Take over or Give back. The bot pauses under its lease (`architecture.html` cards table). |

## 5. Ranked changes for Chitti

Ranked by how many known stuck runs each one removes, then by size.

### 1. Bind uploads to the chooser the page opens

- **Copy.** Codex's `wait_for_file_chooser` and `set_files` pair. When a bot clicks an upload button in `browser_computer`, Chitti already gets `Page.fileChooserOpened` with a `backendNodeId` (`browserComputer.ts:193-205`). Keep that chooser instead of cancelling it. Record `{tab, frame, loaderId, backendNodeId, isMultiple, accept}`. Post the upload card bound to that node, and on approval call `DOM.setFileInputFiles` on the same node after re-checking the frame and loader. The card names the input's own form or dialog, which #269 already reads.
- **Fixes.** Picker-button guessing by upload names: the label regex at `screenApproval.ts:97-106`, the `refusal("control")` and `refusal("ambiguous")` paths, and the "Use browser_attachments and request_approval with the upload button label" detour at `browserComputer.ts:270-272`.
- **Files.** `apps/server/src/screen/browserComputer.ts`, `screenApproval.ts`, `uploadFields.ts`, `fileControl.ts`, the `screenAction.file` shape in `packages/core/src/protocol.ts`, and `uploads.e2e.ts`.
- **Evidence.** Codex flow [O]. That the change removes those refusals [I]: the chooser's node is the input the site uses, so neither the label nor the input count matters.

### 2. Read pages that hold sensitive fields, and blank only those fields

- **Copy.** Claude in Chrome's redaction rule. List password, OTP and card fields as targets with `value redacted`, and keep reading the rest of the page. Keep typing into them forbidden: `fill` on such a field keeps returning "Use sign_in", and card fields stay behind a payment approval.
- **Fixes.** "Use sign_in for this private page" on pages that are not sign-in pages: application forms with a create-account password, checkout pages, settings pages. Today those pages leave the bot blind, and `sign_in` then refuses them too, so the run ends on a blocked card.
- **Files.** `apps/server/src/screen/browserView.ts` (the `privateField` early return at lines 31-36 and the target listing), `browserComputer.ts` (`privatePage` handling at 61 and 176), and `screenTools.test.ts` and `browserComputer.e2e.ts` for the new rule.
- **Evidence.** Claude's behavior [O]. That these pages cause stuck runs [I]: from the code path, not from production logs.

### 3. Let the bot nominate sign-in fields; Chitti validates and fills

- **Copy.** Codex's `browserAuth.request`. The bot passes the refs of the username, password or code field and the submit control from `look`. Chitti checks each:
  - It is a visible, enabled `input` of a credential type (`password`, `email`, `tel`, `text`).
  - It is unique in its form.
  - Its frame's origin matches a URL on the chosen 1Password item. This allows `accounts.` subdomains and same-site login frames.
  - The submit stays on that origin, as Claude's `form_not_plain` check requires.

  Then Chitti fills, as it does now. Keep the heuristic `signInTarget` as the default when the bot passes nothing.
- **Fixes.** `loginTools.ts:493` "no form Chitti can fill safely" on pages where `signInTarget` returns null: login forms in an iframe (`window !== window.top`), a host that differs from the grant host (`location.hostname !== host` in `inspectLogin`), and username fields without `user|email|login` in their name or id.
- **Files.** `apps/server/src/logins/loginPage.logic.ts` (`signInTarget`), `loginTools.ts` (`inspectLogin`, the tool's arguments), `vault.ts` (`loginWorld` picks the frame), the `sign_in` tool schema, and the login tests.
- **Evidence.** Codex's field-by-index contract and service checks [O, earlier `auth.md` plus extension wire types]. The Chitti failure modes [O: source]. How often each one happens [U].

### 4. Gate on what the control commits, not on its first word

- **Copy.** Neither agent gates clicks by button text. Codex leaves it to the model. Claude's only runtime risk lexicon (`stepNamesAnAct`) reads the form and page around the control for an act: a payment amount, a currency, "delete account", "grant access", "link a device". It does not read the button's first word. Chitti should keep a runtime gate, because his rules require approval for pays, submits, sends, posts and deletes. Key it on effect: the click submits a form or dialog that holds data, starts an upload, or the surrounding form or dialog names an act per that lexicon. A button that opens a sub-dialog, such as a time picker or a "Next" with no data in its dialog, falls outside the gate. The LinkedIn `scheduleTime` exception then has no reason to exist.
- **Fixes.** The `final` regex at `browserView.ts:90-91` and its LinkedIn-only `scheduleTime` exception at `92-102`. The regex gates "Save", "Upload" and "Schedule" buttons that only open a step, and needs a new site exception each time.
- **Files.** `apps/server/src/screen/browserView.ts` (`final`, `scheduleTime`, `review`), `screenApproval.ts` (to match), and `scheduledPosts.e2e.ts` and `screenApproval.e2e.ts`.
- **Evidence.** That neither agent has a label gate [O, bounded searches]. That the effect rule catches every pay, submit and send the regex catches today [I]. Prove it with the existing e2e pages before switching. Rebase on #269 first, because both edit the review.

### 5. One card for a batch of concrete actions, for any bot and site

- **Copy.** Claude's plan approval (one decision for a listed plan) and Codex's "group multiple imminent, well-defined risky actions into one confirmation". Make the batch generic: a card listing N actions of one kind on one origin, each with its control, values and digest. He approves once. Each execution still checks its own tab, page and expiry, as the LinkedIn skills batch does today (`architecture.html`, profile-skills paragraph).
- **Fixes.** LinkedIn-only batch approvals. `approvalGroupKey` (`approvalGroup.logic.ts:25-37`) groups only the `jobs` bot, LinkedIn origin, `Save` or image select. The profile-skills and scheduled-posts batches (#266) are LinkedIn code paths.
- **Files.** `packages/core/src/approvalGroup.logic.ts`, `protocol.ts` (the card's batch shape), the batch claim in `apps/server/src/screen/screenApproval.ts`, and the approval card in `apps/web/src/features/` and `apps/android/`.
- **Evidence.** Both agents group [O for Claude's plan tool and Codex's docs]. That the existing per-item digest check carries over unchanged [I].

### 6. Per-site standing approval with once, session and always

- **Copy.** Claude's netloc grants and Codex's origin and upload grants with lifetimes. A per-bot, per-origin "Allow" for one action kind, for example "jobs may Save on linkedin.com", sits between Ask and Forms Allow.
- **Fixes.** Card fatigue on repetitive sites, a cause of runs that wait for hours. It fixes none of the four named failures directly.
- **Files.** `packages/core/src/screenAccess.logic.ts` (next to `formsUnasked`), `rules.logic.ts`, and the settings UI.
- **Evidence.** [O] for both agents. That only he can set it matches his current rule for Forms Allow [I].

### 7. A captcha attempt budget per site, if he wants bots to try captchas

- **Copy.** Codex's `captchaGuidance`: a small automatic allowance per site per 24 hours, then a one-time approval card per attempt. The bot reports the outcome.
- **Fixes.** Blocked cards on simple checkbox captchas during sign-in and forms. This is a policy choice for him. The default stays as today, a blocked card with Take over.
- **Files.** `apps/server/src/logins/loginTools.ts`, a new capability in `apps/server/src/screen/`, and `screenAccess.logic.ts`.
- **Evidence.** [O] for Codex. The allowance size is server-side [U].

Not worth copying: Claude's server site-category check (Chitti has one user and no org policy), and Codex's foreign-extension frame blanking (Chitti's Chrome profile has no other extensions) [I].

## What I could not check

- Claude in Chrome's model instructions. They are not in the bundle, and are likely server-supplied [U]. So whether it tells the model to confirm purchases or stop at captchas is unknown.
- Whether Claude in Chrome's sign-in fill turns on in other builds or for other accounts. In this build the entry points are stubs [O].
- Codex captcha allowance size, automated reviewer decisions and the server's `dot_rule` values [U].
- Runtime behavior of either extension. No live run was made, so prompts, timing and stale-ref recovery are read from code, not watched.
- How often each Chitti failure occurs. The links between recommendations and stuck runs come from code paths and the failures named in the task, not from production logs.
- PR #269 is not merged. Recommendations 1 and 4 touch the same review code and should land after it.

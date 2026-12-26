# Evidence ledger for browser-extensions-2026-12.md

Every [O] claim in [the note](../browser-extensions-2026-12.md) points at an anchor string below. An offset is the first match of that string in the original, unformatted file, counted in UTF-16 code units from zero. To re-check one, find the string in a file with the same SHA-256. The note gives no line numbers for extension code, because they depend on the formatter. I read the code in copies formatted with `bun x prettier@3 --write`.

The extensions came from `%LOCALAPPDATA%\Google\Chrome\User Data\Profile 2\Extensions\`. They were copied to a scratch folder and never run. No profile data was opened: no cookies, history, Login Data or Local Storage.

## Artifact identity

| File | SHA-256 |
|---|---|
| Claude `manifest.json` (1.0.121) | `bc929292e648abbfe2b83c2a2fcfeed9b642b91c8a99874f665a5916d54777fe` |
| Claude `assets/ShortcutExecutionService-BTEbyNk1.js` (tool definitions) | `8bafde36b3cbe812e08da6f953811b9aa19e60431cbd22a59b1be77c794958cc` |
| Claude `assets/modelAccess-BVA5mCay.js` (permission manager, site categories) | `c59078de18c88b874d319d5012bf2ff75dfbec88e3cdfd3ef65a07345866a83c` |
| Claude `assets/sidePanelContexts-DN7_GTs4.js` (permission kinds, modes) | `d141be3f385f489bcf0be10b68c1a7ad4122f99b8bf1ec13bf286b22a50ee80a` |
| Claude `assets/service-worker.ts-BYT8gQtS.js` | `8b240051ce9ad840af9e56bcae287e49c5a2f4c8c8a343ad25bb9ec16f962b9d` |
| Claude `assets/accessibility-tree.js-D__ZoX1g.js` (content script, all frames) | `ba637e45b792ea3d4ee3fd2625c9b91bb9782dead5aee35a102ee538a7b6ab6c` |
| Codex (ChatGPT) `manifest.json` (1.26.1217.11231) | `660a8a823a44bbb953848866c26530b865fc3e6de15e2dbf4f32e978fa0c5463` |
| Codex `background.js` | `a49d483545390464e14979eb6e1b1d03258dfbcb30215507d67fe4c4d0e6fb28` |
| Codex `chunks/js-kernel-host-n_MIl2mM.js` (authority gates, Playwright-style handlers, capability docs) | `c5cd8b5eb77e9b3df3665c8972e7628472be8e9900e3e344ffb12f093271a04e` |
| Codex `chunks/browser-accessibility-DEXi81Vt.js` (WASM wrapper) | `19a20a4f08529ef37fa52b11e22f9e4333cb56401c84f84ef53b73d5a5b6528d` |
| Codex `content-scripts/foreign-frame-monitor.js` | `9c2b2b6a48ad87ec3d95f2fd112458517765e3aaf41ff6d6cb827edd4e86105a` |

## REA records

REA `analyze_javascript_application` parsed the selected files without executing them. The REA references are session-local. The hashes and offsets above are the portable record.

- Claude in Chrome: parent `ev_70ba7a19cf718e4252ee3c4187341c51da06c2358ba1f7ebf6faa36256b305e0`, summary `ev_3722885b30b237678c2094fbb09c480b71575055b6172da8c47e68aba5afbacd`. Directory SHA-256 `10f83213200f86b17c57b5b1c1e39dccdc291ca23ec8dacdc785e00e3992fcff`. Selected `manifest.json`, the service worker, the accessibility-tree script, the visual indicator and `managed_schema.json`. 3 JS files parsed, 0 parse failures. The semantic graph is partial, and 421 other files are outside the selection.
- Codex extension: parent `ev_f16eb3679783dbed17c72c9a096656899be1967675c06848982097b119b3e073`, summary `ev_278d54532aeb6435bcf8fba29d88bd2badfb92cb87b4845b578ee3b96a390237`. Directory SHA-256 `204d02ce87f53bdc4d0a182672b67c1e98550d39ddcecd6ea8cacddcc55c7974`. Selected `manifest.json` and `background.js`. 1 JS file parsed, 101 modules recovered, 0 parse failures. The semantic graph is partial.
- The REA graph confirmed the files parse and gave the module inventory. The behavior claims come from reading the code at the anchors below. REA's semantic relations did not cover these paths.
- The Codex desktop service evidence (P, D, R) is in [codex-browser-2026-12/evidence.md](../codex-browser-2026-12/evidence.md) and was not repeated.

## Anchors

### Claude in Chrome

| Claim in the note | File | Anchor string | Offset |
|---|---|---|---|
| `read_page` tool, its options, 50,000-character cap | ShortcutExecutionService | `name:"read_page"` | 200,483 |
| Each tool returns `permission_required` without a grant | ShortcutExecutionService | `permission_required",tool:` | 202,379 |
| Page-moved refusal while reading | ShortcutExecutionService | `this tab moved to a different page as Claude began to read it` | 203,716 |
| Click prompt quotes an open JS dialog | ShortcutExecutionService | `answer a pop-up from` | 269,676 |
| `computer` actions, `ref` or `coordinate` | ShortcutExecutionService | `name:"computer"` | 288,326 |
| `find` by natural language, 20 results | ShortcutExecutionService | `name:"find"` | 323,532 |
| `form_input` | ShortcutExecutionService | `name:"form_input"` | 330,579 |
| Plan-mode system reminder | ShortcutExecutionService | `You are in planning mode` | 380,974 |
| `update_plan` with domains and approach | ShortcutExecutionService | `name:"update_plan"` | 382,065 |
| `file_upload` takes bytes and a ref | ShortcutExecutionService | `name:"file_upload"` | 400,546 |
| "Do not click on file upload buttons" | ShortcutExecutionService | `Do not click on file upload buttons` | 400,644 |
| Refuses a non-file-input ref | ShortcutExecutionService | `Element is not a file input` | 404,624 |
| Read-only site refusal | modelAccess | `site_read_only` | 32,795 |
| Sign-in-only site category | modelAccess | `category_sign_in` | 32,950 |
| Server site-category lookup | modelAccess | `url_hash_check/browser_extension` | 37,610 |
| Anthropic's own hCaptcha isolated by DNR rules | modelAccess | `excludedInitiatorDomains:["claude.ai","hcaptcha.com"]` | 400,654 |
| Turn-approved plan domains | modelAccess | `setTurnApprovedDomains(` | 470,129 |
| `checkPermission`: blocks, plan scope, skip mode, grants | modelAccess | `async checkPermission(` | 471,386 |
| Once grants bound to a tool use, deny wins | modelAccess | `findApplicablePermission(` | 472,381 |
| Grant scope, action, duration, surface | modelAccess | `async grantPermission(` | 473,684 |
| Permission modes | sidePanelContexts | `"follow_a_plan","skip_all_permission_checks"` | 86,950 |
| Permission kinds | sidePanelContexts | `READ_PAGE_CONTENT="read_page_content"` | 102,114 |
| Risk lexicon ("names an act") | service-worker | `function stepNamesAnAct` | 187,674 |
| Plain sign-in form classifier | service-worker | `function signInForm` | 222,785 |
| Sign-in verdicts | service-worker | `not_a_sign_in_form` | 226,598 |
| Fill pipeline stubbed in this build | service-worker | `missed:"not_opened"` | 1,262,282 |
| Sensitive-field autocomplete list | accessibility-tree | `"one-time-code"` | 2,169 |
| Values redacted, page still read | accessibility-tree | `"[value redacted]"` | 7,485 |
| File inputs listed as `file-input` | accessibility-tree | `"file-input"` | 14,722 |
| `ref_N` kept as a `WeakRef` | accessibility-tree | `new WeakRef(` | 16,645 |

### Codex extension

| Claim in the note | File | Anchor string | Offset |
|---|---|---|---|
| CDP AX tree and input methods | background.js | `Accessibility.getFullAXTree` | 24,939 |
| Handoff reasons | background.js | `"authentication","captcha","user_requested","other"` | 385,458 |
| Credential result `user_took_over` | background.js | `"user_took_over"` | 427,805 |
| Fields named by AX index | background.js | `tab_browser_auth_request_credentials` | 428,153 |
| Captcha check command | js-kernel-host | `tab_captcha_guidance_check` | 99,961 |
| Origin approval gate in the extension | js-kernel-host | `gate:"originApproval"` | 422,369 |
| Upload prompt per origin | js-kernel-host | `Allow upload to ` | 426,362 |
| Authority decisions logged | js-kernel-host | `codex.browser_use.authority_acquisition` | 437,499 |
| 24-hour captcha allowance, one-time approval | js-kernel-host | `The 24-hour allowance spans conversations` | 629,007 |
| `setFiles` binds to the chooser's `backendNodeId` | js-kernel-host | `playwright_file_chooser_set_files` | 931,211 |
| Chooser intercepted and stored with an ID | js-kernel-host | `playwright_wait_for_file_chooser` | 1,233,269 |
| Raw CDP refuses `DOM.setFileInputFiles` | js-kernel-host | `"DOM.setFileInputFiles","Input.dispatchKeyEvent"` | 1,281,318 |
| Server flag for captcha solving | js-kernel-host | `dot_rule_allows_solving_captchas` | 1,329,404 |
| Element identity per AX revision | browser-accessibility | `computer_use_browser_wasm_revision_identity_length` | 967 |
| Other extensions' frames blanked | foreign-frame-monitor | `__codexForeignExtensionFrameMonitor` | 43 |

The plugin docs cited are `confirmations.md`, `browser-safety.md`, `file-uploads.md`, `chrome-file-upload-troubleshooting.md`, `siwc.md` and `accessibility.md` in `~/.codex/plugins/cache/openai-bundled/chrome/26.1215.41732/docs/`. They are model instructions, not enforcement.

## Bounded negative searches

"Not found" claims cover only these searches.

- A runtime click classifier in Claude in Chrome. I read the `computer` dispatcher (`Qy`, after `name:"computer"`) and `form_input`, and searched the tool bundle, service worker and modelAccess for `irreversib`, `purchas` and `captcha`. The risk lexicon appears only in the sign-in fill code.
- Claude in Chrome's model safety prompt. I searched all assets for `prompt injection`, `confirm with the user`, `financial transaction` and `irreversible actions`, with no prompt text found. The `update_plan` description is replaceable through `setPromptsConfig`.
- A runtime click classifier in the Codex extension. The `playwright_locator_click` path checks `actInFrame` authority only. This agrees with the earlier desktop-service finding.
- A third-party captcha gate in Claude in Chrome. The hCaptcha matches are about Anthropic's own captcha keys and DNR isolation.

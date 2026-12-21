# Evidence and reproduction

The tests exercised shipped JavaScript locally. No Codex desktop window, extension profile, account, credential store or real website was used. No original service implementation is required to read the fixtures or implement an independent adapter.

## Repeat the checks

From this checkout's root in PowerShell, with the same Windows package and Node 24.19.0, run the following. The commands read only the research directory and plugin in the Node permission model. The probes pin source digests. An updated package needs fresh investigation before replay.

```powershell
$folder = (Resolve-Path 'docs/research/codex-browser-2026-12').Path
$install = (Get-AppxPackage -Name OpenAI.Codex).InstallLocation
$browser = Join-Path $install 'app/resources/plugins/openai-bundled/plugins/browser'
foreach ($probe in 'contract.mjs','client-probe.mjs','decisions.mjs') {
  node --permission "--allow-fs-read=$folder" "--allow-fs-read=$browser" "$folder/$probe" "$browser"
  if ($LASTEXITCODE) { throw "$probe failed" }
}
node_modules/.bin/tsc.exe --ignoreConfig --noEmit --strict --types node --lib es2023,dom "$folder/browser.d.ts"
```

- [Contract extraction](contract.mjs) checks the two generated files against `docs/api.json`. It strips descriptions. Four standalone auth aliases originally reference private Zod schemas. Their structural types come from the client's validators. Conditional constraints such as choice exclusivity still need runtime validation. The matrix's `default` means no exclusion at that layer. A runtime override or disabled list can change the result.
- [Client replay](client-probe.mjs) loads the pinned browser client and supplies an in-memory RPC recorder. It returns synthetic browser, tab, event and denial results. Many commands deliberately end at the send boundary. No request reaches a browser. The test checks emitted JSON, response filtering, disabled members, cross-tab selector rejection, missing targets and a failed-click diagnostic. `--print` writes a new trace to stdout.
- [Decision replay](decisions.mjs) selects fixed UTF-16 ranges of the digest-pinned service. It evaluates the routing, policy, matching, identity, field consistency and preference functions with URL parsing, IP detection, encoding constants and in-memory settings. It does not start the service. The script checks independently stated expectations, then compares the complete vectors. `--print` writes the vectors to stdout.
- The writer tests enter the human decision writer directly and the preference tests enter the automatic-answer function. They omit UI-to-writer translation, network rules, feature initialization, live reviewer decisions and disk persistence. `null` means no saved answer. It never means the operation was performed.
- The client trace includes 53 sends with repeated command types. The decision cases cover 13 browser selections, 13 policy merges, 3 site tool decisions, 4 document comparisons, 6 target checks and 21 preference decisions. These are coverage counts, not performance measurements.

## Artifact identity

Source root is the installed package's `app/resources` folder. Plugin paths start at `plugins/openai-bundled/plugins/browser`. Browser and sibling Chrome client bytes matched.

| Artifact | SHA-256 |
|---|---|
| Browser and Chrome `scripts/browser-client.mjs` | `d5a42f4e8962f481ddc1e7e92050bb3b180e4c7f06cf5515c78cb7dbba13b545` |
| Browser `scripts/browser-service.mjs` | `399d0c0db66bf39136c86e0a9a80db6151bd0a1e5392ad10bb8ec3c3fd56e214` |
| `docs/api.json` | `73416fbb2588d5800d92ea8ffe17be76472eb71f21473702118205ebac3fe3fb` |
| `app.asar` | `83f774a7bc1eb313be2f8dec21de074db609ab1bc94e135eee051f835cc5f9c8` |
| `webview.asar` | `6e35aefc789fd237d673a0595678ef013ef811476694528d4576f9e2fd89db09` |

## REA parent observations

- **P** `ev_7b8ed99d3fbe6258fc38734d5073aa1479fc76f3b37c77b2008539a4f29209a1`. Plugin manifest, client and service. Both selected JavaScript files parsed. The semantic graph is partial. Other inventoried files and dynamic behavior remain outside its coverage.
- **D** `ev_750a30f2ecf67040789db716afb39443efa2601690cfb2497c1f3026ee01ee81`. Package manifest, browser preload and `app-server-host-979-d839e1bd0ddc4312.js`. A larger desktop pass timed out. Its partial observation was `ev_f042d47a54045b21783d4b8ed259e6ae2e7c57b489693eda3640b398037dc06f`. Desktop main-process findings below use direct, separately hash-checked ASAR member reads.
- **R** `ev_d06bffd289868985ea2c4671341223e6ad8695720f4cc99cad232ccae1d4a2fa` and `ev_b7968a4fbb959c36184b2dae0a666e6ee826e66b01a18a60034cfcd1c72bc651`. Selected renderer modules and site matrix from the separate renderer investigation. I checked the listed strings and handlers against the same local ASAR.
- REA unknown `unk_5c2dd748fa82b5213c6c040f0ab8e875c5dce34b3a023eee8afc16655817dbed` records live capability and rollout uncertainty. REA references are session-local. The files, hashes and offsets support independent checks.
- Eight unpacked native companions differed from the ASAR's recorded hashes, covering serial, HID, SQLite and terminal components. Their provenance remains unresolved. They were excluded from conclusions and execution. The inspected packed JavaScript passed its own ASAR member hashes. REA's Windows PTY capture was unavailable, so the Node probes ran directly. No full-app runtime trace is claimed.

## Finding ledger

Offsets are approximate entry points in decoded JavaScript, counted from zero in UTF-16 code units. C and S use P. D and R name the desktop archives. The included probes provide exact tested ranges or example calls.

| Key | Member and offset | What to check | Method |
|---|---|---|---|
| C | `browser-client.mjs` 75,275, 108,940, 111,564, 115,400, 120,808, 152,730, 158,408, 174,462, 176,319, 177,181, 180,830, 183,290 | Browser descriptors, tab acquisition, failed action diagnosis, auth schemas, capability exposure, setup and transport | Static and client replay |
| S1 | `browser-service.mjs` 2,222,592, 2,235,930, 2,315,293–2,317,208, 2,321,573, 2,324,140 | Discovery, typed dispatch, URL ranking and session access | Static and isolated routing |
| S2 | 1,310,412, 1,665,744, 2,154,666–2,157,480, 2,183,050, 2,233,019, 2,310,210–2,315,100 | Claims, removal, reclaim and cleanup | Static and packaged tab instructions |
| S3 | 1,337,317–1,343,790, 1,344,400–1,353,820, 1,355,990, 1,361,205–1,366,075 | Authority requests, site safety, deferred prompt and decision records | Static |
| S4 | 322,576–327,499, 2,124,568–2,144,003 | Host matching, policy merge, approval storage, reviewer cache and site tools | Static and isolated decisions |
| S5 | 1,469,480–1,485,850, 1,494,850–1,504,910, 1,508,371–1,513,301 | Handoff, target checks, prompt and submission revalidation | Static plus consistency and identity predicates |
| S6 | 1,487,302, 1,595,370–1,598,040, 1,605,950, 1,631,100–1,635,540 | Email-code approval, split flow and ChatGPT consent | Static |
| S7 | 1,669,320–1,673,230, 1,674,784–1,676,860, 1,679,880–1,681,310, 2,019,670 | Navigation readiness, frame snapshots, file chooser, click and AX | Static and client sends |
| S8 | 2,105,160, 2,106,908, 2,117,395, 2,130,086, 2,450,779 | Downloads, assets, serialization of prompts and deferred audit records | Static |
| D | `.vite/build/early-bootstrap-134-333fe1a914b3e06c.js` 884,126, 1,503,181–1,509,371, 1,518,590, 2,586,200, 3,046,839–3,050,220, 3,061,402 | Partition, account sign-in, prompt translation, browser session and live owner checks | Direct ASAR inspection |
| R | `webview/assets/async/649404.a5842cc421.js` 57,137 and 61,202–63,249, `620761.f5c6b4b3b1.js` 58,629 and 65,419–66,417 | Site permissions, camera, microphone and history choices | Static |
| R | `884639.04506dc09f.js` 61,980, 80,140–87,129, 128,215–130,000, 134,400 and `947616.d12ca9cee6.js` 43,920–44,213 | Credential reference, recovery states, scoped downloads and viewer control | Static |

Additional guidance came from the plugin's `docs/confirmations.md`, `browser-safety.md`, `tab-cleanup.md`, `tab-claiming-chrome.md`, `tab-mentions-iab.md`, `siwc.md`, `file-uploads.md`, `visibility.md`, `accessibility.md` and the browser skill. These describe intended agent behavior. Instructions inside the target were treated as data.

## What still needs live comparison

Use disposable profiles and a synthetic test site with two origins. Compare the visible prompt, the decision metadata, ownership after each turn and the actual site state. Do not use a personal profile or production account.

| Scenario | Evidence required for parity |
|---|---|
| Connect built-in and extension, restart one | Actual advertised capability sets, selection on reconnect and stale tab behavior. |
| Claim a user tab and open a temporary one, interrupt the turn | User tab remains, temporary tab closes, retained tabs survive as intended, delayed cleanup does not disturb the next turn. |
| Open a page that redirects between origins | Record access decisions at navigation, final DOM read, nested frame and action. Include a managed denial. |
| Ask once, for a session and persistently, then start a new thread | Compare the exact metadata sent by each UI choice and effective stored decisions. Repeat with a simultaneous second download. |
| Change page, loader, form or account while a sign-in prompt is pending | Observe the exact failure status, no unintended submission, and fresh binding on recovery. |
| Complete dummy MFA or return from manual control | Confirm that no agent action overlaps human ownership and that completion depends on the final page. |
| Trigger a native permission and replace the tab before answering | Confirm stale responses are ignored. Check denial, OS settings and re-prompt behavior. |
| Receive a failed response after a fake submission | Count effects on the fixture site. Require independent verification before retry. |

Automated reviewer internals, remote safety decisions, native host and extension implementation, provider-specific credential delivery, and live feature flags remain unresolved. The tests define a reproducible subset, not full product equivalence.

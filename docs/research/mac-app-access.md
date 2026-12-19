# Why Calculator stayed closed

A real Opus worker could list running apps but could not open Calculator. The installed plugin asked Chitti to approve control of the app. Chitti had handlers for browser origins and file transfers. Neither worker had a path to put a Mac app request in front of the user.

## What the installed client does

I inspected the Mac build of ChatGPT that ships with [the computer use launcher in this comparison](codex-runtime-parity.md). The package was `@oai/cua-repl` 0.1.3. REA retained the selected CUA modules as `ev_d78490147e11ab11246f0799c8057e5ca7de13d22c91438f5145b6ef343ee47e`. Its property trace for `get_app_state` found two candidates and could not resolve the dynamic dispatch. I checked the following call sites directly in the installed JavaScript and tested the resulting protocol over standard input and output.

- In `tinysky_alt/create_tinysky_alt.js`, selecting a Mac app by name, path or bundle ID first requests full app state. The returned app identity binds the handle. In `bind_mac_app.js`, the handle can read the accessibility tree or a screenshot, then act on the app.
- In `targets/mac/computer-use-policy.js`, the desktop service checks the app first. A forbidden or blocked app fails there. For an allowed app, the provider requests permission via MCP. A direct read-only probe asked for Calculator and received an elicitation with the connector, operation, display name, bundle ID and risk level. Declining it reproduced the same refusal.
- A separate Codex request authorizes JavaScript execution. Treating every elicitation as an app prompt broke that request. Chitti now handles only the computer-use connector in the Mac path. Other requests follow their original host rules.

## What Chitti does

[The screen wrapper](../../apps/server/src/harness/screenMcp.ts) forwards only the structured fields of a recognized app request during a leased call. [The guard](../../apps/server/src/screen/screenTools.ts) checks the lease, shows the provider details and remembers the decision for that app and turn. It checks control again after the answer. The decision does not persist in the plugin or authorize a payment, submission or send.

In an isolated Chitti workspace I approved the low-risk Calculator card for a test bot. Real Opus and Sol workers independently reported 256 from 207 + 49 and closed the Calculator window they opened. The test used no connected account. A separate local browser form recorded the exact stored headline, blank optional GPA and no submission. The profile Save tests used disposable pages, so the current LinkedIn editor remains unverified.

A local replay of the installed Codex app-server with two synthetic requests also confirmed that an idle worker gained the Chrome tool on the same thread. The second request contained the first message and both browser and computer tool markers. The [Codex notes](codex-runtime-parity.md) describe the fixture.

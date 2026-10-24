# Connections

## Sub-features

- Tiles: connected accounts, tool calls today, approvals asked this week, accounts needing a reconnect.
- Accounts: the eight apps from the brief plus anything else in Executor, with status read live from Executor (`/api/connections` on the server, cached 20 s). Expanding a row shows Allow/Ask/Never per kind of action (read, write, send, delete) and which bots may use it. Connect and Reconnect open Executor's console, where the OAuth click happens.
- Logins: `LOGIN` items in the 1Password `agent` vault (title and host only), marked Passkey when Chitti holds a passkey for the site.
- Recent activity: every `use_account` and `fill_login` call, with its outcome.

## How to get to it (user POV)

The plug icon at the bottom of the sidebar, or the plug in the phone's nav pill.

## Driving it with Playwright

`page.goto(base + "/connections")`, `page.getByRole("button", { name: /^Gmail/ }).first().click()` expands it; rules are `getByRole("button", { name: "Ask: Send, post and pay on Gmail" })`. For logins, run `bun run e2e:logins`: it starts a local test site and headless Chitti Chrome, fills a dummy login (never one of the real 45), checks the site got it and the tool's answer has no password, then registers a passkey and signs in with it from a new tab.

## Gotchas

- Executor runs as `box.executor` on 127.0.0.1:4788; its key is in `~/.chitti/secrets/executor.env`. No accounts are connected until Kausthubh signs in to each one, so every row says "Not connected yet" before that.
- Bots never see Executor's own admin tools (`executor.*`).

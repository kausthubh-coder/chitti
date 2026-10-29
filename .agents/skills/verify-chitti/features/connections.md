# Connections

## Sub-features

- Tiles: connected accounts, tool calls today, approvals asked this week, accounts needing a reconnect.
- Accounts: the eight apps from the brief plus anything else in Executor, with status read live from Executor (`/api/connections` on the server, cached 20 s). An app can have several accounts (Executor connections, each named by him: `gmail/kausthubh`, `gmail/school`). Expanding a row shows Allow/Ask/Never per kind of action (read, write, send, delete; rules are per app), each account with the bots allowed on only that account, the bots allowed on all accounts, and Add account: a name, then Sign in opens the provider's consent page (`POST /api/connections/accounts`). A bot's `apps` holds `gmail` (every Gmail account) or `gmail/school` (one).
- Passwords (its own page, `/passwords` on web, `chitti://passwords` on Android, reached from Settings): `LOGIN` items in the 1Password `agent` vault (title and host only), marked Passkey when Chitti holds a passkey for the site.
- Recent activity: every `use_account` and `sign_in` call, with its outcome.

## How to get to it (user POV)

Settings (the gear at the bottom of the sidebar), then Connections. On the phone, Settings then Connections.

## Driving it with Playwright

`page.goto(base + "/connections")`, `page.getByRole("button", { name: /^Gmail/ }).first().click()` expands it; rules are `getByRole("button", { name: "Ask: Send, post and pay on Gmail" })`; Add account is `getByRole("button", { name: "Add account" })`, then `getByLabel("Name for the new Gmail account")`. For logins, run `bun run e2e:logins`: it starts a local test site and headless Chitti Chrome, fills a dummy login (never one of the real 45), checks the site got it and the tool's answer has no password, then registers a passkey and signs in with it from a new tab.

## Gotchas

- Executor runs as `box.executor` on 127.0.0.1:4788; its key is in `~/.chitti/secrets/executor.env`. No accounts are connected until Kausthubh signs in to each one, so every row says "Not connected yet" before that.
- Bots never see Executor's own admin tools (`executor.*`).
- Real tool addresses are `tools.<integration>.<owner>.<account>.<method>`, e.g. `tools.gmail.org.kausthubh.gmail.users.getProfile`. Test the gateway with that shape; `gmail.users.messages.list` is not a real address.
- Executor's slugs can differ from Chitti's app keys (`calendar` is `cal`, `github-mcp` is `github`); `appKeyFor` in `catalog.logic.ts` maps them.
- Prove the gateway without a model: build `gatewayTools` with `executorFromSecrets(~/.chitti/secrets)` and a throwaway event log, give a bot one account, and call `users.getProfile` (read-only).

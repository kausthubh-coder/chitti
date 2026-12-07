# Connections

## Sub-features

- Tiles: accounts, tool calls today, approvals asked this week, and Needs you (accounts that need a sign-in or are failing, plus Kriyan when it is off).
- Accounts: one row per account, not per app, sorted Needs sign-in, then Failing, then Working (`accountRows` in `packages/core/src/connections.logic.ts`). The view comes from `GET /api/connections` (`apps/server/src/connections/view.ts`). Health is the newer of Executor's verdict and Chitti's own `account.health` event, which `use_account` records. A bot's `apps` holds `gmail` (every Gmail account) or `gmail/school` (one).
- Reconnect sits on every row that is not Working. OAuth apps open the app's consent page in a new tab under the same account name (`POST /api/connections/accounts` with `reconnect: true`, back to `/api/connections/callback`). Token apps (Cloudflare, GitHub) open a token field on the row and replace the token after it validates.
- Expanding a row shows "Signed in as X · checked N min ago" with Check now (`POST /api/connections/accounts/:app/:name/check`), the bots allowed on it, Allow/Ask/Never per kind of action (rules are per app), Replace token for token apps, and Remove account with an inline confirm (`DELETE /api/connections/accounts/:app/:name`). Removing an app's last account also takes the app from every bot and drops a custom MCP server nothing uses.
- Add a connection (the last row) opens one sheet: search apps or paste an `https://` server address. Groups are Popular, Add another account and More apps. A token app asks for an account name and the token in Chitti's own field ("Kept on the Mac. Bots never see it."). A pasted server is probed first (`POST /api/connections/probe`) and then added with sign-in or a token (`POST /api/connections/servers`). The sheet ends on "Which bots can use it?".
- Kriyan's row: Connect runs Chitti's own Kriyan sign-in (`POST /api/kriyan/connect`, back to `/api/kriyan/callback`); the planner tools use it. No rules: planner tools are gated by the school bot's tools, not app rules.
- Passwords (its own page, `/passwords` on web, `chitti://passwords` on Android, reached from Settings): `LOGIN` items in the 1Password `agent` vault (title and host only), marked Passkey when Chitti holds a passkey for the site.
- Recent activity: every `use_account` and `sign_in` call, with its outcome, under the bot's name.
- Android has the same model: `apps/android/src/app/(tabs)/connections.tsx` and the `add-connection` sheet route.

## How to get to it (user POV)

Settings (the gear at the bottom of the sidebar), then Connections. On the phone, Settings then Connections.

## Driving it with Playwright

`node scripts/e2e/connections.mjs <webUrl> [shots|journeys]` needs a fresh lab seed (`rm -rf .chitti-dev && CHITTI_SEED=lab bun run dev`) and writes to `.agents/reports/connections/`. Shots: Chromium and Firefox at 390 and 1440, light and dark, of the list, a failing account, the add sheet, Cloudflare's token form and a pasted server; each fails on sideways scroll or a page error. Journeys: a refused token saves nothing, Cloudflare connects with a token and is given to research, Gmail school reconnects in one tap, PostHog stays Failing after Check now, removing Cloudflare takes it from every bot, and `rg` finds the token nowhere in `.chitti-dev/` or the evidence.

By hand: an account row is `page.locator(".acct").filter({ hasText: "Gmail · school" })`; its Reconnect is `getByRole("button", { name: "Reconnect" })` and opens a new tab (`context.waitForEvent("page")`). The add sheet is `.addsheet`, its search `getByLabel("Search apps or paste an MCP server address")`, the token field `getByLabel("Cloudflare token", { exact: true })`. Rules are `getByRole("radiogroup", { name: "Send, post and pay on Gmail" }).getByRole("radio", { name: "Ask" })`. For logins, run `bun run e2e:logins`: it starts a local test site and headless Chitti Chrome, fills a dummy login (never one of the real 45), checks the site got it and the tool's answer has no password, then registers a passkey and signs in with it from a new tab.

## Gotchas

- With `CHITTI_SEED=lab`, Connections uses an in-memory stand-in for Executor. A token containing `bad` is refused, and OAuth sign-in completes immediately in the new tab.
- The real Executor runs as `box.executor` on 127.0.0.1:4788. Its key is in `~/.chitti/secrets/executor.env`.
- `bun run dev` reads secrets from `<CHITTI_HOME>/secrets` (`.chitti-dev/secrets`), never production's `~/.chitti/secrets`; the doctor fails if `CHITTI_SECRETS` points there. To click Connect outside lab mode, run your own Executor with its own data folder and port (`EXECUTOR_DATA_DIR`, `PORT` in `apps/host-selfhost` of the Executor checkout at `~/box/jobs/executor/src/executor`, a bootstrap admin from `EXECUTOR_BOOTSTRAP_ADMIN_*`), sign in to it for a key, write `EXECUTOR_LOCAL_URL`, `EXECUTOR_URL` and `EXECUTOR_API_KEY` to `.chitti-dev/secrets/executor.env`, and start dev as usual.
- Some sign-in servers accept only https or `localhost` return addresses (Convex refuses `127.0.0.1`), so drive the dev web app at `http://localhost:<PORT_WEB>`. Production uses `https://chitti.taile36082.ts.net`.
- `CHITTI_SEED=lab` turns Kriyan off, so its row only shows without the seed.
- Bots never see Executor's own admin tools (`executor.*`).
- Real tool addresses are `tools.<integration>.<owner>.<account>.<method>`, e.g. `tools.gmail.org.kausthubh.gmail.users.getProfile`. Test the gateway with that shape; `gmail.users.messages.list` is not a real address.
- Executor's slugs can differ from Chitti's app keys (`calendar` is `cal`, `github-mcp` is `github`); `appKeyFor` in `catalog.logic.ts` maps them.
- Prove the gateway without a model: build `gatewayTools` with `executorFromSecrets(~/.chitti/secrets)` and a throwaway event log, give a bot one account, and call `users.getProfile` (read-only).

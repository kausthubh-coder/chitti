# Connections

## Sub-features

- Tiles: connected accounts, tool calls today, approvals asked this week, accounts needing a reconnect.
- Accounts: the featured apps in `CATALOG` (`apps/server/src/connections/catalog.logic.ts`: Google's three, GitHub, Vercel, Cloudflare, Stripe, PostHog, Convex, Clerk, Notion, Linear, Supabase, Sentry), every other app Executor already has, then Kriyan. Status is read live from Executor (`/api/connections` on the server, cached 20 s; Kriyan's state is read fresh). An app can have several accounts (Executor connections, each named by him: `gmail/kausthubh`, `gmail/school`). A bot's `apps` holds `gmail` (every Gmail account) or `gmail/school` (one).
- Connect on a row (`POST /api/connections/accounts`, account `main`, or the expired account's name for Reconnect): when Executor doesn't have the app yet, Chitti adds its MCP server, then registers itself with the app's sign-in server through Executor (`/api/oauth/clients/register-dynamic`, which reuses a client registered for the same return address and makes a new one when the address changed) and opens the app's own consent page in a new tab. The page returns to `/api/connections/callback`. GitHub has no self-registration, so its Connect opens a name and token field instead; a token GitHub refuses is removed again and reported.
- Expanding a row shows its accounts, the bots allowed on each, Add account (a name, plus a token for GitHub) and Allow/Ask/Never per kind of action (read, write, send, delete; rules are per app).
- Kriyan's row: Connect runs Chitti's own Kriyan sign-in (`POST /api/kriyan/connect`, back to `/api/kriyan/callback`); the planner tools use it. No rules: planner tools are gated by the school bot's tools, not app rules.
- Connect an account: one-click chips for the rest of `CATALOG` (Neon, Netlify, Figma and so on), a box for any MCP server URL (`POST /api/connections/servers`; refused with a pointer to Executor when the server doesn't allow self-registration), and a link to Executor for Google, Microsoft, API keys and OpenAPI specs.
- Passwords (its own page, `/passwords` on web, `chitti://passwords` on Android, reached from Settings): `LOGIN` items in the 1Password `agent` vault (title and host only), marked Passkey when Chitti holds a passkey for the site.
- Recent activity: every `use_account` and `sign_in` call, with its outcome.

## How to get to it (user POV)

Settings (the gear at the bottom of the sidebar), then Connections. On the phone, Settings then Connections.

## Driving it with Playwright

`page.goto(base + "/connections")`, `page.getByRole("button", { name: /^Gmail/ }).first().click()` expands it; rules are `getByRole("radiogroup", { name: "Send, post and pay on Gmail" }).getByRole("radio", { name: "Ask" })`; Connect is `page.locator(".acct").filter({ has: page.getByText("Vercel", { exact: true }) }).getByRole("button", { name: "Connect", exact: true })`; it opens a new tab, so wait with `context.waitForEvent("page")` and read the tab's URL (the provider's authorize page, `redirect_uri` back to `/api/connections/callback`). Add account is `getByRole("button", { name: "Add another account" })` (or `Connect <App>` on an app with no accounts), then `getByLabel("Name for the new Gmail account")`; GitHub's token box is `getByLabel("GitHub token")`. The paste box is `getByLabel("MCP server address")`. For logins, run `bun run e2e:logins`: it starts a local test site and headless Chitti Chrome, fills a dummy login (never one of the real 45), checks the site got it and the tool's answer has no password, then registers a passkey and signs in with it from a new tab.

## Gotchas

- With `CHITTI_SEED=lab`, Connections uses an in-memory stand-in for Executor. A token containing `bad` is refused, and OAuth sign-in completes immediately in the new tab.
- The real Executor runs as `box.executor` on 127.0.0.1:4788. Its key is in `~/.chitti/secrets/executor.env`.
- Outside lab mode, `bun run dev` reads Executor's key from `~/.chitti/secrets` unless `CHITTI_SECRETS` is set. Before clicking Connect in that mode, run your own Executor with its own data folder and port (`EXECUTOR_DATA_DIR`, `PORT` in `apps/host-selfhost` of the Executor checkout at `~/box/jobs/executor/src/executor`, a bootstrap admin from `EXECUTOR_BOOTSTRAP_ADMIN_*`), sign in to it for a key, write `EXECUTOR_LOCAL_URL`, `EXECUTOR_URL` and `EXECUTOR_API_KEY` to `.chitti-dev/secrets/executor.env`, and start dev with `CHITTI_SECRETS=$PWD/.chitti-dev/secrets`.
- Some sign-in servers accept only https or `localhost` return addresses (Convex refuses `127.0.0.1`), so drive the dev web app at `http://localhost:<PORT_WEB>`. Production uses `https://chitti.taile36082.ts.net`.
- `CHITTI_SEED=lab` turns Kriyan off, so its row only shows without the seed.
- Bots never see Executor's own admin tools (`executor.*`).
- Real tool addresses are `tools.<integration>.<owner>.<account>.<method>`, e.g. `tools.gmail.org.kausthubh.gmail.users.getProfile`. Test the gateway with that shape; `gmail.users.messages.list` is not a real address.
- Executor's slugs can differ from Chitti's app keys (`calendar` is `cal`, `github-mcp` is `github`); `appKeyFor` in `catalog.logic.ts` maps them.
- Prove the gateway without a model: build `gatewayTools` with `executorFromSecrets(~/.chitti/secrets)` and a throwaway event log, give a bot one account, and call `users.getProfile` (read-only).

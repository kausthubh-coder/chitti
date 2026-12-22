# Accounts

## What to check

- Settings lists one row per account under Accounts, ordered Needs sign-in, Failing, Working. A broken account shows one line and one button. `/connections` opens Settings. Its view comes from `GET /api/connections`. Composio reports account status and `use_account` records call outcomes in `account.health`.
- Expand a row to check status, manage bot access and shared rules, or remove the account. Removing the last account takes the app away from bots with an app-wide grant. The catalog still offers the app for connection.
- Add a connection opens the app picker. Pick an app, name the account, and open the Composio sign-in link. Composio collects any provider token. Chitti polls until the connection is active and then offers to assign bots.
- Reconnect opens a new sign-in for the same account name. Chitti removes the old connection after the replacement is active.
- Settings → Tool activity shows account calls and outcomes. Kriyan has its own sign-in row outside lab mode. Passwords is under Settings and uses the 1Password vault.
- On Android, the same list is in Settings. The Add a connection row opens the app picker and hands the sign-in link to the browser.

## Drive with Playwright

Run `CHITTI_SEED=lab bun run dev` from the worktree, then `node scripts/e2e/connections.mjs <webUrl> [shots|journeys]`. Start with the original lab accounts. The script saves screenshots under `.agents/reports/connections/`.
- Screenshots cover Chromium and Firefox at 390 and 1440 in light and dark. The script checks the list, a failing account, the app picker and Cloudflare's form, and rejects horizontal scrolling and page errors.
- The journey opens Cloudflare's fake hosted link, grants it to research, reconnects Gmail school, checks PostHog, and removes Cloudflare and its grants.
- In a lab chat, the script uses `account_tools` to discover Gmail, runs a fake read, opens an email approval preview, and declines it. The lab seed uses fake accounts and fake harnesses.

## Read-only live proof

Run with `CHITTI_HARNESS=fake` and the lab seed off. The server reads `composio.env` from the worktree's `<CHITTI_HOME>/secrets`. Use an authorized copy of the consumer key. Give a throwaway bot access to the Gmail alias or account ID returned by `account_tools`. Then call `account_tools` with `app` and `what`, use its `schema` option for `GMAIL_GET_PROFILE`, and run that read through `use_account`. Record only the successful outcome. Never put the consumer key in a prompt, log or screenshot.

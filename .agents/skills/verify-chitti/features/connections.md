# Settings and accounts

## What to check

- Settings on the web has nine rows: Notifications, Mac and devices, Accounts and plugins, Passwords, Rules, Usage, History, Calls and Look. On desktop the list stays on the left and the page opens beside it. An account that stopped working is a card above the rows with one button.
- Accounts and plugins (`/accounts`) lists accounts, custom MCPs, what runs on this Mac (T3 Code, handoffs and the rest) and his phone. Accounts and servers that need him come first. Its view comes from `GET /api/connections`. Composio reports account status and `use_account` records call outcomes in `account.health`.
- Open an account to choose which bots can use it, see and add the rules for it and remove it. Removing the last account takes the app away from bots with an app-wide grant. Name changes what he and the bots call the account.
- Rules (`/rules`) lists every rule as a sentence, grouped by bot, with when it was last used. Add a rule takes his own words (`POST /api/rules/read`) and shows the rule before Save. Save stays off while a stricter rule would win, and the sheet names that rule. A rule about paying or merging is refused.
- Add an app searches every Composio app (`GET /api/connections/apps?q=`). Pick one and sign in on Composio's page. Chitti polls until the account is active, then offers a name and the bots that may use it. "Add another Gmail" opens the same sheet. It sits under an app with two or more accounts, and on every account's page.
- Add a custom MCP takes a link or a command. Check a server with OAuth, one with a key in a header, one that needs a client ID, a command, and one that is down and says why with Try again. A saved key never comes back in `GET /api/connections`. The tools under "Changes things" are the ones that ask when a bot calls them.
- In a chat, a bot's `connect_app` card opens the same sheets. When the account or server connects, the card folds to "Todoist is connected", that bot gets access and it carries on. Closing the sheet early leaves "didn't finish connecting" and Try again.
- A bot with two accounts of one app has "Gmail it uses first" in What it can use.
- Sign in on a broken account opens a new sign-in for the same account name. Chitti removes the old connection after the replacement is active.
- History shows every answer he gave and every account call, newest first, split by who decided. Open an answer to see what he approved, with the email text. Kriyan has its own sign-in row outside lab mode. Passwords uses the 1Password vault.
- On Android, the same list is in Settings. A command server can only be added on the computer.

## Drive with Playwright

`bun run build`, then `bun scripts/e2e/connections.ts` for apps, accounts, servers and the chat cards (it reads the real public app list), and `bun scripts/e2e/settings.ts [firefox]` for the rest. Each starts its own lab server with fake accounts, a made-up 1Password and saved sign-ins, and drives its pages at 390 and 1440 in light and dark. Screenshots land in `.agents/reports/grok-runtime/<name>/`. `bun scripts/e2e/rules.ts` covers Rules. `bun run e2e:devices` covers Mac and devices.

## Read-only live proof

Run with `CHITTI_HARNESS=fake` and the lab seed off. The server reads `composio.env` from the worktree's `<CHITTI_HOME>/secrets`. Use an authorized copy of the consumer key. Give a throwaway bot access to the Gmail alias or account ID returned by `account_tools`. Then call `account_tools` with `app` and `what`, use its `schema` option for `GMAIL_GET_PROFILE`, and run that read through `use_account`. Record only the successful outcome. Never put the consumer key in a prompt, log or screenshot.

---

name: bot-access
description: Seeing and changing which accounts, plugins and phone features each of Kausthubh's bots can use, with bot_access. Use when he asks who can use what, when a bot or a thread needs access it doesn't have, and when access should be taken away.
---

# Bot access

`bot_access` with no arguments lists every bot and its app keys. Keys look like:
- an account app: `gmail`, `supabase` (every account of that app)
- one account: `gmail/me@ncsu.edu`
- a Chitti plugin: `plugin.handoff`, `plugin.t3`
- a phone feature: `phone.calendar`, `phone.sms`

## Rules

1. Give the least that does the job: one account over the whole app.
2. Taking access away happens at once. Do it when he asks, or when a bot has access its job doesn't use, and tell him.
3. Giving access asks him first with a card, unless he allowed it. Say in one line why the bot needs it.
4. Only one bot is the CTO. `plugin.cto` can't go to a second bot.
5. Coding threads never get access of their own. They ask you, and you do it.

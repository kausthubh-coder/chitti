# Grok Bot and Chitti: what each bot can do

Written 2026-12-21 against Grok Bot desktop 1.14.0 and Chitti `origin/main` at `25970f9f`, plus open PRs [#285](https://github.com/kausthubh-coder/chitti/pull/285) and [#283](https://github.com/kausthubh-coder/chitti/pull/283).

This note covers what a bot can do, how it decides, what it is told and when it asks. A separate note by the "UI and UX parity" thread covers screens and looks.

## The short answer

Grok Bot asks less, runs at more kinds of moments, and looks for work by itself. Chitti has the better place to work: his own Mac, home connection and logins, with secrets the bot never sees.

Three differences explain most of the "it doesn't just do it" feeling:

1. **His request doesn't count as permission in Chitti.** If he says "email Priya that I'm in", the connected Gmail still puts up a card, and no setting changes that. Grok Bot treats his own words as the go-ahead and has a second model check the action.
2. **Chitti's routines run at a clock time, on some emails and phone notifications, or on a webhook.** They can't run once, every hour, before a meeting, or when a price or page changes.
3. **Chitti bots never start.** Grok Bot's main bot checks in, reads his connected apps, and stays quiet unless it has something to offer.

The [ranked gap list](#ranked-gap-list) is near the end, followed by [what I couldn't find out](#what-i-couldnt-find-out).

## How to read the marks

| Mark | Meaning |
| --- | --- |
| **code** | I read it in the shipped app (`app.asar` 1.14.0) or in Chitti's source. |
| **live** | Someone saw it in the running app. Nothing here has this mark, because Grok Bot was signed out. |
| **code, UI thread** | The UI thread read it in the same app file. "Off in the build" means the app ships with it off, and their servers may turn it on for an account. |
| **online** | It comes from xAI's docs, release notes or a staff answer. The link is next to it. |
| **server** | It happens on their servers. The app shows only the messages going in and out. |

Three warnings about the evidence:

- The app contains names, message shapes, wording and some prompts. It doesn't contain the bot's main prompt, the memory store, the approval checker or the routine runner. A tool's name in the app proves the feature exists in the code. It doesn't prove that the feature is on for his account.
- "online" is what xAI says. I tested none of it.
- `grok-build` is a different product (their coding command line). I use it once, labelled as a hint.

App file: `~/box/tmp/grok-ref/app-1.14.0/app.asar`, SHA-256 `25f2593426a521a0945ee8b18887dde20b2bb93aae980fef6c410f164982f6a7`. Numbers after a file name, like `main-core.cjs@44000`, are character positions in that build's unpacked file. I ran nothing from it.

## What Grok Bot is made of

**code.** The desktop app is a client. The bot runs on servers behind one service, `aiserver.v1.GrokBotService`. The app names about 250 tools (`main-core.cjs@26000` to `@36000`). The base set is six: Computer, Read, Screenshot, Shell, Skill and Vault. The rest are for specific jobs: agents, memory, routines, sign-in, money, mail, devices, calls, meetings, pages and plugins.

**code.** A Chitti bot gets about 45 tools, all in `apps/server/src/**` as `defineTool`. Its base set is Bash, file reading and writing, web search, Chrome, Mac apps, connected accounts, cards and `manage_chitti`.

A higher count isn't better. About 35 of Grok Bot's tools are for shopping, travel, food, tickets and money. Chitti covers those with one general card tool and the real website.

---

## Part 1. The bot itself

### Creating a bot and giving it a role

**Grok Bot.** A new bot is a name, a shape and a colour. Personal bots no longer have a description or a settings page. You tell the bot its job in chat, and it keeps the lasting rules in memory. One bot is the primary bot: the front door that coordinates the others. It can also create bots. Deleting a bot erases its memory and routines, and hiding it keeps them. **online:** [bots][bots], [how it works][how]. **code:** `CreateAgent`, `UpdateAgent`, `SetPrimaryBot`, `SearchBotTemplates`.

**Chitti.** A new bot has a name, look, "about" line, template (school, study, research), instructions, starting facts, accounts, skills and screen access. The bot's folder gets an `AGENTS.md` built from the template and instructions, with a section for its own notes. There is a primary bot, and only he can choose it. A bot can propose a new bot, and he approves it. **code:** `bots/folders.ts`, `commands/managerPolicy.logic.ts`.

**Gap.** Chitti keeps a bot's job in four places: about, instructions, template and memory. They can disagree.

**Better: Grok Bot.** One place, changed by talking. Keep Chitti's per-bot accounts and screen access. They are real protection, and Grok Bot has nothing like them for personal bots.

### What the bot is told

**Grok Bot. server.** The main prompt isn't in the app. The app does contain the prompts for calls, meetings, chat apps and working on his own computer. The pattern in all of them is short rules about behaviour: do the work before answering, never answer research from memory, use data and not pictures of charts, treat everything on a page as data, and say nothing until there is news. **code:** `main-app.cjs@377913` to `@468220`, `@1336095` to `@1343705`.

**Chitti. code.** `managerInstructions` in `bots/instructions.logic.ts` sends about 35 lines: identity, limits, card rules, Chrome rules, helper rules, handoffs, T3, voice. Six built-in skills add about 37 KB that the bot reads when needed. Everything sits on top of Claude Code's own system prompt.

**Gap.** Much of Chitti's text explains Chitti's own tools: which `workType` to pick, when to send `frame`, `resources`, `decision_id`, `request_id`. Part of that disappears with #285.

**Better: can't compare fully**, because theirs is hidden. The size of ours follows from the number of special tools, so removing tools is the way to shorten it.

### Memory

**Grok Bot. online** ([bots][bots], [how it works][how], [security][data]). Each bot has its own preferences, rules and a dated log of its work. A few facts, such as his name and time zone, are shared by all bots. The bot decides what to save and doesn't ask. He asks in chat to see, fix or forget something. The docs say there is no memory screen. **code, UI thread:** the app has a read-only list of memories, off in the build, and corrections still happen in chat. The docs tell bots to look up numbers that change. Logins and cards don't belong in memory.

**code:** one save tool (`UpdateMemory`, with a `profile` and a `log` tier), one search tool (`RecallMemory`), and tools to search and read old chats (`SearchTranscripts`, `ReadTranscript`). **server:** how facts are stored, chosen and tidied.

New on 2026-12-18: he can give a bot background to keep, such as a link, a file or some chat text, and remove it later. **online:** [changelog][cl1218].

**Chitti. code** (`memory/memory.logic.ts`, `memory/notes.ts`, `memory/tidy.ts`). Facts have an owner, source, date, optional end date and pin. Up to 20,000 tokens of them go into the prompt. The bot can also `recall`. After ten quiet minutes a separate model reads the chat and saves exact sentences of his. At 3 AM another pass merges and forgets.

**Gap.** Chitti runs two extra model passes to do what Grok Bot's bot does while it works.

**Better: Grok Bot's shape, with Chitti's source and date on each fact.** The memory thread is building this, so I plan nothing here. His latest words, "same as Grok Bot, short facts it saves itself", match what I found.

### Long chats and starting over

**Grok Bot. online,** from staff on the forum. Every turn re-reads the whole chat. When a chat gets large, it is summarised automatically, so the cost of a reply levels off ([staff, 176849][f176849]). There is no manual "shorten" or "start over" for the same bot. That is one of the most requested things: [55 posts and 3,335 views][f168333]. Heavy users blame it for their usage: one reported 99% of a week's Ultra allowance gone in three days ([171221][f171221]).

**code:** the app does contain a Reset, `startFreshConversation`. It says the bot "won't see earlier messages; its memory, files, routines, and settings are kept". It appears when a safety filter blocks a chat. I found no evidence that it is offered at other times.

**Hint from grok-build, a different product:** when it shortens a chat, it keeps a summary and a folder of clean text files of the old parts that the model can open.

**Chitti. code.** The session is shortened by the harness, and also after 55 idle minutes when it holds more than 50,000 tokens (`bots/session.logic.ts`). `chat_history` searches every old message. If a login runs out, another login gets a full record of the chat.

**Better: Chitti, once the new system lands.** It plans a higher limit and a "Start over" that keeps memory. Grok Bot's users have asked for that since September.

### What each message carries

**Grok Bot. code** (`SendGrokBotUserMessageRequest`). A message carries the text, attachments, the message it replies to, the time it was written and sent, the language, the device, and where it came from (chat, notification, shortcut, card tap, recording). The server answers accepted, duplicate or refused, so a flaky phone never sends twice.

**Chitti. code.** A message carries its id, the text, reactions, the quoted message and file paths. Each turn adds matching memory plus only what changed since the bot's last turn (`catchUp` in `session.logic.ts`). Commands carry ids, so they are safe to repeat.

**Gap.** Chitti doesn't tell the bot when he wrote or whether he is on his phone. "This morning" and "I'm in the car" would be easier with both. The bot has no clock line in chat turns.

**Better: about even.** Chitti's "only what changed" is good. Add the time and the device.

### Changing direction and stopping

**Grok Bot. online** ([chat][chat]). A new message takes priority and can redirect the running turn. "Stop now" ends the work, and nothing already done is undone. **code:** `interruptAgentRun`, `rollBackConversation` (go back to a message), and a record of the instructions or routines that a turn changed, so he can undo them.

**Chitti. code** (`runner.ts` `send`). His message goes into the running turn between tool calls. If the session can't take it, it waits and runs next. Stop ends the turn and tells the bot what was cut off. He can also stop a single helper.

**Gap.** Chitti can't undo what a turn changed in its own settings, and he can't take back or edit a message.

**Better: even on steering.** Undo is small and only matters once bots change more by themselves.

---

## Part 2. Bots working together

### Bots messaging each other

**Grok Bot. online** ([bots][bots], [chat][chat]). Bots send each other messages, and the message wakes the other bot. A correction continues the same job. No switch turns this off. Since 2026-12-20, `@Bot` can read his other bots' work for context and hand a task to the best one ([changelog][cl1220]). **code:** `SendToAgent`, `ReadAgentActivity`.

**Chitti. code** (`handoff/handoffTools.ts`). `ask_bot` sends a task or a note, `reply_bot` answers, and a follow-up can point at an earlier exchange. He sets who may contact whom. Three questions can be open at once. Text that looks like a password is refused.

**Gap.** Chitti's primary bot can't see what the others are doing. Its instructions say a teammate's chat and memory "remain its own", so it has to ask and wait. "What's everyone working on?" costs one turn per bot.

**Better: Grok Bot for reading, Chitti for limits.** Let the primary bot read the other bots' one-line status and latest results. That needs no private chat.

### Groups

**Grok Bot.** The docs describe groups of two to six bots, where one bot should own each step. **online:** [chat][chat]. **code:** the same build says "Group chats are going away" and holds the date 2027-01-01. Settings on their servers decide when groups close to new messages. **code, UI thread:** starting a new group needs a switch that is off in the build.

**Chitti.** None.

**Not worth building.** The primary bot does this job with one voice, and xAI is preparing to close groups.

### Helpers

**Grok Bot. code.** A bot starts helpers, checks them, messages them and stops them (`CheckSubagent`, `MessageSubagent`, `StopSubagent`, `WakeParent`), and starts cloud agents for coding. **online:** since 2026-12-10 it sends a short progress note while a helper runs, and a helper wraps up when it reaches its time limit ([changelog][cl1210], [changelog][cl1211]). The user never picks a model ([FAQ][faq]).

**Chitti. code** (`bots/botTools.ts`, `workers.logic.ts`, `crew.logic.ts`). The bot does the work itself and uses `work` only for parts that can run alongside. It names a kind of work, and Chitti picks Sol, Opus or Astra from that and from live usage. `work` takes eight inputs. Coding goes to T3 Code threads.

**Gap.** The behaviour is right. The tool is heavier than it needs to be.

**Better: Chitti for coding** (real threads and reviewed PRs). **Grok Bot for simplicity.** A brief and an optional "continue with this helper" would do.

### Team bots, Slack, Teams and X

**Grok Bot. online** ([team bots][team], [X][x]). Shared bots, Slack and Microsoft Teams, replies when someone tags `@bot` on X, a marketplace of templates, and admin rules.

**Chitti.** None.

**Not worth building** for one person. The one useful idea is that a bot answers where it was asked, in that thread. That matters only if he wants a chat app besides Chitti, and he has Chitti on his phone.

---

## Part 3. Doing the work

### Browser

**Grok Bot. online** ([computer][computer]). A cloud Debian computer in the US, one per person, shared by all his bots. Each bot has its own screen and does one computer job at a time. If a site has a connected app, the bot uses that before the browser. It types one character at a time and moves the mouse like a person. It works past notices aimed at automated visitors. When a job is cut off, it checks whether the last action went through, so it doesn't pay twice. Many sites block cloud addresses, so he can route the browser's traffic through his own desktop.

**code.** Computer use plans several steps in one call and stops when a step is refused, fails or changes nothing. It checks that the picture it acted on is still current. It never types a second time when it isn't sure the first try landed.

**Chitti. code.** Each bot has its own real Chrome profile on his Mac, on his home connection. #285 replaces Chitti's own browser steps with Codex's browser tools. I don't plan anything here.

**Gap.** After a site blocks a bot, Grok Bot's routine waits longer before each new try, then pauses and tells him ([changelog][cl1214]). Chitti's routine tries again on its normal schedule.

**Better: Chitti's place, Grok Bot's habits.** A home address and a real Chrome avoid a problem that Grok Bot had to build a workaround for. The habit of checking before repeating is already in Chitti's instructions, and #285 should keep it.

### Reading a public page

**Grok Bot. code.** `WebSearch` and `WebFetch`, no browser needed.

**Chitti. code.** In Claude sessions a bot has web search but no way to fetch a page (`claudeHarness.ts:227`). Scripts have no internet. To read one article it must open Chrome and take the screen.

**Gap.** Every price check, news read or docs lookup uses the slow tool.

**Better: Grok Bot.** This is a small, safe change: a fetch tool on the server for public pages, with no cookies and no private addresses.

### The computer and Mac apps

**Grok Bot. online and code.** The cloud computer is the normal place to work. With permission it can also use his Mac or Windows desktop, one run per approval, with Allow once, Always, Deny or Never. A denied action isn't tried again in that task (`main-core.cjs@331191` to `@332567`). On a Mac it can draft mail and add to Notes without the screen.

**Chitti. code.** The Mac mini is the computer. Bots use Mac apps through Codex's tools, and only one holds the screen at a time.

**Better: Chitti.** It has his real apps, always on, and no second machine to look after.

### Take over and hand back

**Grok Bot. online** ([sign-in][vault]). The bot hands him the computer for single sign-on, passkeys, captchas, QR codes, device prompts and bank checks. He finishes that step and taps "I'm done". **code:** closing the viewer also counts as handing back, and a stuck picture is detected and restarted.

**Chitti. code.** On `main`, Take over ends the running work. #285 changes this: the turn keeps running, only the screen changes hands, the next screen step waits for him, and it takes the screen back after ten minutes with nobody watching. In the manager's test on 2026-12-21, the bot finished the same job after a takeover, and before that 33 of 36 real takeovers had cut the work off.

**Better: even after #285.**

### Signing in

**Grok Bot. online** ([sign-in][vault]). It tries his saved logins, then 1Password (he approves each login there), then a Secure Form. He types into the form in the chat, and the value goes straight into the page. The bot never sees it. When a site emails a code or link, the bot reads it from his connected mail or its own inbox. For a new account, it makes and saves a password without seeing it.

**code.** It copies Chrome sign-ins, imports password files, warns about lookalike sites, and supports security keys.

**Chitti. code** (`logins/loginTools.ts`). `sign_in` types the saved 1Password login, including authenticator codes. He can allow a login once or always, per bot. A passkey store works for some sites. For everything else he takes over the tab. That includes a code sent by text or email, and a password that isn't saved.

**Gap.**

- **Codes.** Chitti sends him to the live screen for a code that is sitting in his own Gmail or on his own phone. Chitti already has both connections. The server can read the code and type it, so the model never sees it. That keeps the safety rule.
- **Typing one value.** On a phone, a masked box in the card is far easier than driving a remote browser to type six digits. `sign_in` already knows which field to fill.
- **New accounts.** Chitti can't make a password and save the login.

**Better: Grok Bot for finishing without him, Chitti for control.** In Grok Bot, a site one bot signs in to is open to every bot. In Chitti, each bot has its own Chrome and its own permission for each login.

### Passkeys

**Grok Bot. online.** Laptop passkeys can't be used on the cloud computer, so those sites need a handover. **code:** `ListPasskeyLogins`, plus passkeys to approve purchases.

**Chitti. code.** `logins/passkeys.ts` keeps passkeys for bots, and `sign_in` attaches them.

**Better: Chitti.**

### Paying

**Grok Bot. online** ([payments][vault], [approvals][approvals]). A saved card fills in at checkout **without asking**. The docs say that someone who wants to approve each payment shouldn't save the card. For a purchase it runs itself, the bot shows one order card with the store, items, address, card and total, and a Pay button that stays good for 24 hours. Saying "yes" in chat counts when only one card is open ([changelog][cl1214]). In its own app the bot **can see the saved card's number and security code** ([sign-in][vault]). There are wallets (Link, X Money, Shop Pay), one-time cards, and an auto-approve switch with limits per order and per day.

**code.** Auto-approve falls back to asking when it can't confirm the store, total, address or price. A routine can hold permission for one purchase, with a top price, a store and an end date. Editing the routine ends the permission.

**Chitti. code** (#285). `fill_card` asks him to pick a 1Password card each time and types it. The bot never sees the number. Paying then needs its own approval, and the server compares the price on the page with the price on the card.

**Gap.** Two cards for each purchase: pick the card, then approve the total. The manager's test on 2026-12-21 measured exactly two.

**Better: Chitti on safety**, clearly. **Grok Bot on effort.** One order card could do both: items, total, address, chosen card, Pay. That is still one real yes per payment, with the number still hidden.

### Shopping, travel and food cards

**Grok Bot. code.** About 35 tools for products, carts, flights, hotels, cars, tables, tickets and gifts.

**Chitti.** One card builder (`show_card`) with ranked choices, tables, date ranges and timelines, plus the real websites.

**Not worth copying.** These depend on store and airline deals that a single-person app can't get. The general card already covers comparing and picking.

### Code and scripts

**Grok Bot. online.** A shell on the shared cloud computer, with files that stay. Cloud agents do larger coding work.

**Chitti. code.** Scripts run in a sandbox: the bot's own folder, no internet, and no reading of his secrets. He can allow one more folder or the internet on a card (`bots/scriptAccess.ts`). Coding goes to T3 Code with a branch and a PR.

**Better: Chitti.** Grok Bot tells people to "treat anything on the computer as available to all your Bots".

### Files

**Grok Bot. online** ([files][files]). Up to 20 files per message, a searchable library per bot, images, and video clips up to 15 seconds.

**Chitti. code.** Each bot has a folder. Files open as cards in chat with previews. `make_pdf` prints HTML.

**Gap.** Chitti has no image or video making. **Better: even** for his work.

### Pages and apps it builds

**Grok Bot. online** ([pages][pages], [apps][apps]). A Page is a live report, dashboard or tracker. Its data refreshes, its buttons can start a routine or one action in an app, he can comment on a part, and it can be shared. Since 2026-12-14 a bot can also build and host a full web app with a database and sign-in. **code:** `WriteCanvasAsset`, `SetPageData`, `CallApp`.

**Chitti. code.** A bot can write an HTML file and he can open it from the chat. It is a snapshot, and nothing on it can act.

**Gap.** He can't keep a page that a bot updates, such as job applications with their status, and press a button on it.

**Better: Grok Bot.** A small version is enough: a page plus a data file that a routine updates, and buttons that send the bot a message. Skip hosting, since T3 and Vercel already do it.

### Email

**Grok Bot. online** ([computer][computer], [approvals][approvals]). An email he asks for in chat goes out once the checker allows it. Email from a routine or an incoming message waits as a draft with a Send button. Drafts-by-default can be turned off per bot. Mail is information, never instructions.

**Chitti. code** (`gatewayTools.ts`, `rules.logic.ts:140`). Every send through a connected account shows a card with the whole email. A draft that changed after he saw it isn't sent. This card is good.

**Gap.** `ruleFor` returns "ask" for the send group whatever he has set, so even "always let this bot reply to my professor" is impossible.

**A second gap, which I didn't expect.** That card holds the turn open and **expires after 25 minutes** (`cards.ts:11`, `gatewayTools.ts:357`). The bot is then told to stop and say what it needed. If he looks an hour later, the send is gone. `confirm_action` in Chrome is better: it waits 24 hours, and his answer starts the next turn.

**Better: Grok Bot's rule** (his words count, routines draft) **with Chitti's email card.**

### The bot's own address

**Grok Bot. online** ([computer][computer]). One address at `mail.grokbot.com`, plus other names on it. It receives sign-up codes, forwarded mail and store alerts, and can start a routine.

**Chitti.** None.

**Gap.** He can't forward something to a bot, and bot sign-ups use his real inbox.

**Better: Grok Bot**, but the cheap version is enough. A Gmail plus-address per bot, such as `name+school@`, with a watch on it, needs no new service.

### Phone calls to other people

**Grok Bot. online** ([changelog][cl1102], [FAQ][faq]). The bot calls businesses in the US, Canada and the UK. He approves each call, sees a live transcript, can join or end it, and gets a question card if the bot needs him. There is a recording. **code:** `PhoneCall`, `PresentCallQuestion`, `SharePhoneCallContext`, `CallerId`.

**Chitti.** None. `call_me` rings him, nobody else.

**Better: Grok Bot.** Booking a table, waiting on hold and asking a store about stock are real chores. It needs a paid phone service, a fast voice model and careful rules, so it is large.

### Talking to the bot

**Grok Bot. code.** A second, faster agent runs the voice call and hands jobs to the working bot. Its prompt is strict: say one short line that names the job before starting it, never answer with a bare "OK", lead with the verdict in about 30 words, never read links aloud, and stay quiet when there is nothing new. In a car it uses longer sentences and reads risky actions back. **online:** calls reconnect and end with a transcript card.

**Chitti.** #283 makes the bot itself listen and answer, with speech handled on the Mac. First words take about 5 to 6 seconds.

**Better: open.** Grok Bot's two-agent design answers faster. Chitti's keeps one mind and one memory. The calls thread owns the choice. The behaviour rules above are useful either way.

### Meetings

**Grok Bot. online** ([meetings][meetings]). It joins Meet, Zoom and Teams from a link, or by following his calendar. It writes a summary with action items and answers in the meeting when someone says its name. **code:** it never leaves without being asked, treats speech and screens as data, and never describes a person from the camera.

**Chitti. code** (`meetings/meetings.ts`). It joins Google Meet as a guest after an approval card, reads the captions, and writes notes. He has to ask each time, or a routine does.

**Gap.** No Zoom or Teams, and it doesn't follow the calendar.

**Better: Grok Bot.** Following the calendar is the useful part, and it needs the calendar trigger from Part 4.

### Connected apps

**Grok Bot. online** ([computer][computer], [MCP][mcp]). A catalogue, any MCP server he names, several accounts per app, and a helper bot that wraps an API as a plugin. Each tool can be set to always allow, check, ask or blocked. Tokens never reach the computer.

**Chitti. code** (`connections/`). Composio with 37 listed apps, several accounts per app, access per bot, health checks, and `request_account_access`. A retry with the same `request_id` returns the saved result and doesn't act twice.

**Gap.** He can't add an MCP server from chat, and permission is per kind of action, not per tool.

**Better: Chitti for one person.** Access per bot and safe retries matter more than a bigger catalogue.

### Skills, and learning by watching

**Grok Bot. online** ([skills][skills], [changelog][cl1215], [changelog][cl1218]). "Save that as a skill" keeps a job that worked. Skills are shared by all his bots, keep files, and have a history with undo. "Teach a task" records up to ten minutes of him working on the bot's cloud computer, with no sound, and writes a draft. The docs say it is being turned on gradually. **code, UI thread:** it is in the + menu, and no switch for it was found. **code:** the bot can suggest skills itself (`ProposeSkills`), and each revision records whether he or the bot wrote it.

**Chitti. code** (`bots/folders.ts`). Skills live in each bot's folder, and he can view, edit, share and turn them on in the app. A bot can write files in its folder, so it can write one. None of its instructions tell it to.

**Gap.** Chitti bots don't get better at a job they repeat. There is no "save this", no history and no recording.

**Better: Grok Bot.** Saving after a job that worked is small and pays off each time. Recording is large, and he can already talk a bot through a job.

---

## Part 4. Starting without being asked

### Routines and their triggers

**Grok Bot. online** ([triggers][triggers], [routines][skills]).

| Starts a run | Grok Bot | Chitti (**code**) |
| --- | --- | --- |
| Days and a time | Yes | Yes, weekly or monthly on days 1 to 28 |
| Once, at a set time | Yes, within seconds ([changelog][cl1210]) | No |
| Every few minutes or hours | Yes, 5 minutes at least | No |
| New Gmail | Yes | Yes, by sender and words |
| Phone notification | No. Android 1.18 stopped reading them | Yes |
| Mail to the bot's address | Yes | No |
| Pull requests | Opened, pushed, merged, reviewed, commented, assigned | Yes, pull request events and pushes |
| CI passes or fails | Yes | No |
| Slack, Teams, Linear, Sentry, PagerDuty | Yes | No |
| Calendar event | In the **code** | No |
| A web page or connected app changes | Yes, pages every 15 minutes, apps every 10 | No |
| A price drops or stock returns | Yes, up to 10 products (**code**) | No |
| Webhook | Yes | Yes |
| Several triggers on one routine | Up to 8 | One |

Chitti's schedule types are at `protocol.ts:1184` to `:1222`. This is the plainest gap in the whole comparison. A coworker who can't do "remind me at 3", "check every hour until it's posted" or "tell me when it's under $60" is missing the basics.

**code.** A page watch reads the page as text, lines or fields, and does a dry run before it is saved. The product watch steps down when a store blocks it: store catalogue, page check, store alert to the bot's own address, then a daily look.

**Better: Grok Bot.** Two Chitti ideas should stay. Phone notifications as a trigger cover apps with no connection at all, such as a bank or a delivery. And Chitti runs a schedule it missed as soon as it is back (`scheduler.ts`), while Grok Bot staff say "missed times aren't replayed" ([staff, 176847][f176847]).

### Filtering events

**Grok Bot. online.** Beyond sender and words, he can describe what counts, such as "a customer complaint". Each event is checked against that sentence before a run starts.

**Chitti. code.** Sender and up to eight words. Everything else starts a full turn, where the bot may answer `[quiet]`. A bot gets six such turns an hour (`signals.logic.ts:16`).

**Gap.** The judging costs a full Opus turn, and the cap can hold back a real event behind noise.

**Better: Grok Bot.** A small model that answers yes or no before the turn starts fixes both.

### What a run costs

**Grok Bot. online.** A routine run doesn't re-read the bot's chat unless it has to message him or another bot ([staff, 176849][f176849]). Since 2026-12-15 routines call tools from code, which uses fewer tokens ([changelog][cl1215]). One that runs again within 15 minutes continues from the last run ([changelog][cl1218]).

**Chitti. code.** A routine is a message in the bot's one chat session (`requests.logic.ts`, `runner.ts` `runManager`). It loads the whole chat, adds its own steps to it, and waits if the bot is busy.

**Gap.** An hourly check would re-read hundreds of thousands of tokens each time and push his own conversation out. That makes frequent routines unaffordable, so this has to come before check-ins and hourly schedules.

**Better: Grok Bot.** Run routines in a short separate session with the bot's memory, the routine's text and its last result. Put the outcome in the chat only when there is news.

### Run history and failures

**Grok Bot. online.** 20 runs kept per routine with a reason for each failure. Failed runs aren't retried. A run that needs a signed-out app is skipped and shows Reconnect. The bot checks for missing connections before it saves a routine. **code:** four results: done, nothing to do, failed, running. **code, UI thread:** the page shows only a time and one line per run, with no steps and no usage.

**Chitti. code.** Run history with causes and steps (`routines/history.ts`), failed-run alerts, and account health that shows on the Today view.

**Better: Chitti for the record,** because it keeps the steps. It should also check accounts when a routine is saved.

### Looking for work

**Grok Bot. online** ([initiative][initiative]). His main bot checks in from time to time. It reads his calendar, other connected apps, its chats, memory and routines, and **stays quiet when nothing is worth it**. It offers first. It never sets up a routine by itself, but it may move its own report-only routine from a clock to an event and tell him. It speaks up when an app signs him out. The docs say only support can turn check-ins off. **code, UI thread:** the app has a "Send me an update" setting with Daily, Weekly and Off, itself off in the build. In the first week it looks about every hour during working hours ([changelog][cl1214]). **server:** how it decides, and how often after that.

**code.** The app groups routines and tasks under an aim that is on track, needs you or paused, and can keep a list of tracked tasks.

**Chitti.** Nothing. A bot acts only on a message, a routine, a signal or a handoff. He would have to write a "look for work" routine himself.

**Better: Grok Bot.** This is what makes it feel like a coworker. Copy the limits as well: only the primary bot, reading only, offers and not actions, silence by default, and an off switch in Settings, which Grok Bot appears to be adding.

---

## Part 5. Asking and permission

### When it asks

**Grok Bot. online** ([approvals][approvals], [auto-review][autoreview]). A second model checks each command, app call, computer action, routine change and helper. Most go through. The rules, in order:

1. Only his own messages count as instructions. Text on a page or in an email never does.
2. His "Ask first" rules always stop a matching action.
3. His "Allow automatically" rules let a match through unless the check finds another problem.
4. Otherwise the checker decides.

Rules are plain sentences, 20 of each kind. **code, UI thread:** the modes are Auto-review, which is the default, Run Everything, and Read-only, which is off in the build. "Always allow" can also be set per tool. Allow once, Always allow and Deny are on the card. After Deny, the bot doesn't try again until he writes. A forwarded email, or an attachment it can't read, always waits for him.

They loosened it several times: fewer cards for things he asked for in his own words (2026-10-23), a second look before showing a card (2026-10-24), and fewer for ordinary file writes (2026-12-11).

It has failed too. For some days in late October, errors in the checker dropped actions ([staff, 176847][f176847]). "Always allow" didn't always match the next time ([172859][f172859]). **server:** the checker's model and prompt.

**Chitti. code.**

- In Chrome and Mac apps the bot itself must call `confirm_action` before it pays, submits, sends, posts or deletes. He can save an approval for that bot, site and kind of action. It counts only in work he started, and never for payments.
- For connected accounts, a list of verbs in the tool's name decides (`rules.logic.ts`). "Send" always asks. "Delete" is never allowed by default. Reading and editing run.
- Changes to Chitti's own settings show before and after, and are checked again after he answers.

**Gap.**

- His request isn't treated as permission (short answer, point 1).
- A word list decides for accounts. `GMAIL_TRASH_MESSAGE` and an irreversible delete get the same "never", and a harmless "share" asks.
- No plain-word rules, such as "you can always reply to my lab group".
- On `main`, nothing checks a Chrome action except the bot's own judgement. Grok Bot has a second look there.

**Better: neither as it is.** Chitti's exact preview and its check that nothing changed after the yes are stronger. Grok Bot's idea of who gave the order is better. See gap 1 for how to join them.

### How long a card waits

| | Grok Bot (**online**) | Chitti (**code**) |
| --- | --- | --- |
| Asked for in chat | No time limit | `confirm_action`: 24 hours. Account actions, sign-in and "needs you": 25 minutes |
| From a routine | 30 minutes | Same as above |
| He writes something else | Open cards close | A waiting question closes. Approvals stay |
| Saying "yes" in chat | Approves when one card is open | Doesn't approve, except on a call |

**Better: mixed.** 24 hours for a routine's card suits him better than 30 minutes. 25 minutes for an email approval is worse than anything Grok Bot does.

### Notifications

**Grok Bot. online** ([notifications][settings]). It tries the desktop first. The phone gets it after about three minutes, and only if it needs him. Notifications can be turned off per bot.

**Chitti. code** (`push/push.ts`). It doesn't notify him about a chat he is looking at. Cards have action buttons on the phone, such as Send, Not now and Always. Reminders repeat, and an urgent one always shows.

**Better: Chitti.** Answering from the notification saves opening the app.

---

## Part 6. On the phone and around it

**Grok Bot. online** ([mobile][mobile]). Calendar, contacts, location, alarms, iPhone reminders and Home, and health data, only while the app is open. Widgets, a Watch app, Siri, a share sheet, and an Android assistant. **code:** voice in CarPlay and Tesla.

**Chitti. code** (`phone/phoneTools.ts`, `apps/android`). Alarms, calendars, contacts, texts from his number, location, notifications, Do Not Disturb, battery, and opening something on the phone. Assistant, share target and live progress. Codes in texts and notifications are hidden from the bot.

**Better: Chitti on Android.** Texts and other apps' notifications are things Grok Bot can't use there. It lacks a widget, a car mode and health data. None of them matters much for chores.

---

## Part 7. Running it

### Usage

**Grok Bot. online** ([settings][settings]). A weekly pool, then credits. Usage shows by bot, by routine and by source. **code, UI thread:** this split is off in the build. A bot can say what uses the most and suggest cuts. When a model is busy, it uses another.

**Chitti. code.** Any number of his Claude and Codex logins (#288). When one runs out, the next takes over with a record of the work. Usage is split per bot and estimates what his friend used.

**Gap.** No split by routine, and a bot can't answer "what is using the most?" beyond totals.

**Better: Chitti.** Subscriptions he already pays for, and no single pool to run dry.

### Recovering from errors

**Grok Bot. code and online.** It retries when a model is busy, resumes a stalled reply from a saved point, and switches models when a safety filter stops a computer job. It refuses a turn when the chat is too large. Messages waiting on usage send themselves later. **server:** the details.

**Chitti. code.** Every change is an event, so a restart replays it. It resumes turns, rebuilds a lost session from the record, recovers helper reports, and falls back between logins. It tells the bot not to repeat what may have landed.

**Gap.** I found no check in Chitti for a model that goes silent in the middle of a turn. A search of `harness/` and `runner.ts` for a stall or silence timer found none.

**Better: Chitti on restarts, Grok Bot on stalls.** Add a timer that notices a silent turn and retries it.

### Privacy

**Grok Bot. online** ([data][data], [bot computers][computers]). His data and computer are on their servers in the US. All bots share one computer, and the docs say not to use separate bots as a security boundary. A connected app's tokens stay off the computer.

**Chitti.** Everything is on his Mac. Each bot has its own folder, Chrome, accounts and script limits. Text goes to Anthropic and OpenAI, and connected apps go through Composio.

**Better: Chitti.**

### Admin and enterprise

Grok Bot has roles, audit logs, network rules, private networks, single sign-on and managed bots. **online.** I skimmed only the titles of these pages. **Not worth building** for one person.

---

## Ranked gap list

Size: **small** is a day or less of agent work in one area, **medium** touches two or three areas, **large** needs a new service or a new design. Risk is what could go wrong for him if it is built badly.

Not listed, because other threads are building them: browser and Mac tools (#285), calls (#283), the Messages design, memory and context, many logins (#288).

### Missing from Chitti

| Rank | Gap | The real job | Size | Risk | Owner in Chitti |
| --- | --- | --- | --- | --- | --- |
| 2 | Schedules that run once, or every few minutes or hours | "Remind me at 3", "check every hour until grades post" | Small | Low. Cap how often it runs, and end one-off routines after they run | `protocol.ts` `Schedule`, `schedule.logic.ts`, `scheduler/`, the routine screens |
| 4 | Watch a web page, a price or stock | "Tell me when it's under $60", "when registration opens" | Medium | Low. Read-only. Check without a model, and start the bot only on a change | `signals/`, `routines/` |
| 5 | Type a code for him: from Gmail, from a text, or from one masked box in the card | Every site that sends a code. Today he has to take over the screen | Medium | Medium. The server reads and types it, and the model never sees it. Use only a code that arrived after the sign-in started, from that site | `logins/loginTools.ts`, `phone/`, `connections/`, the sign-in card |
| 6 | The primary bot looks for work and offers it | "Your Friday deadline has no draft. Want me to start?" | Medium | Medium. It becomes noise if it talks too much. Quiet by default, primary bot only, read-only, with an off switch. Needs gap 3 first | `scheduler/`, `bots/`, Settings |
| 8 | Save a job that worked as a skill, with history and undo | Weekly coursework, applications, renewals | Small | Low. A bad skill repeats a mistake, so keep the last versions | `bots/folders.ts`, `bots/skills/`, the skills screen |
| 10 | Read a public page without opening Chrome | Prices, news, docs, anything he asks to look up | Small | Low. Public addresses only, no cookies, page text treated as data | `tools/`, a new server tool |
| 11 | Calendar as a trigger: before an event, or when one is added | Meeting notes that start themselves, "leave now" | Medium | Low | `signals/`, `phone/`, `connections/` |
| 12 | A quick yes or no check in plain words before an event starts a turn | "Only mail that needs a reply from me" | Small | Low. A wrong no hides an email, so list what it skipped | `signals/`, `signals.logic.ts` |
| 14 | The primary bot sees what other bots are doing and finished | "What's everyone up to?" answered at once | Small | Low. Share the status line and results, not chats | `handoff/`, `bots/` |
| 15 | A living page: a bot updates it, and its buttons message the bot | Job applications tracker, trip plan, bills | Medium | Medium. A page must never act by itself. A button only sends the bot a message | `pages/`, both apps |
| 16 | An address per bot, using Gmail plus-addresses | Forward a receipt or a form to a bot | Small | Low. Mail is data, never orders | `signals/`, `connections/` |
| 17 | More events: CI results, reviews, comments, Linear, Sentry | "Tell me when CI fails" | Medium | Low | `routines/githubHooks.ts`, `connections/` |
| 18 | Back off, then pause, when a site keeps blocking a routine | Avoids his own home address getting blocked | Small | Low | `routines/`, `scheduler/` |
| 19 | Notice a model that went silent and retry the turn | A bot that says "working" for an hour | Small | Medium. Must check first whether the last action landed | `harness/`, `runner.ts` |
| 20 | Tell the bot the time and which device he wrote from | "This morning", "I'm driving" | Small | Low | `chat/`, `runner.ts` |
| 21 | Create an account: make a password and save it in 1Password | Sign-ups | Medium | Medium. Needs write access to a vault, which bots don't have today | `logins/vault.ts` |
| 22 | Usage by routine, and a bot that can explain it | "What's eating my Claude limit?" | Small | Low | `usage/` |
| 23 | Phone calls to businesses | Bookings, hold queues, store questions | Large | High. Real people, money, and rules on recorded and automated calls | New, next to `calls/` |
| 24 | Zoom and Teams meetings | Notes for calls that aren't on Meet | Medium | Medium | `meetings/` |
| 25 | Teach a job by recording the screen | Odd tools with no words for the steps | Large | Medium. It films everything on the bot's screen | `screen/`, `bots/skills` |

### Done differently, and worse

| Rank | Gap | The real job | Size | Risk | Owner in Chitti |
| --- | --- | --- | --- | --- | --- |
| 1 | His own request doesn't count as permission, and he can't write a rule in plain words | "Email Priya I'm in" should send the email | Medium | **High.** It changes a safety rule, so he decides. See below | `rules.logic.ts`, `connections/gatewayTools.ts`, `approvals/` |
| 3 | A routine runs inside the bot's whole chat | Makes frequent checks affordable, and keeps his chat clean | Medium | Medium. The run must still know recent facts. The memory thread owns the session code | `bots/runner.ts`, `scheduler/requests.logic.ts` |
| 7 | A yes on an email or account action is lost after 25 minutes | He sees the card at lunch and taps Send | Small | Low. Copy how `confirm_action` waits: 24 hours, and check again before it acts | `cards/cards.ts`, `connections/gatewayTools.ts` |
| 9 | Two cards for one purchase | Buying anything | Medium | Medium. One card must show the final total and the card used. #285 owns this code, so do it after that lands | `logins/`, `approvals/`, both apps |
| 13 | A word list decides what is risky in a connected app | Fewer pointless cards, and none missed | Medium | High. Comes with gap 1 | `rules.logic.ts` |
| 26 | A bot's job is written in four places | One answer to "what is this bot for?" | Medium | Low | `bots/folders.ts`, `instructions.logic.ts`, New bot |

#### Gap 1 in more detail

`AGENTS.md` says a bot asks before it pays, submits, sends, posts or deletes. Grok Bot shows a middle way that keeps the protection:

- **Always ask, with no exception:** pay, submit coursework or an application, delete for good, and post in public.
- **Go ahead without a card** when all of these are true: he asked for this exact action in his own chat message, the recipient is the one he named, and nothing in the text came from a page or an email. Leave a card in the chat that shows what was sent.
- **Ask** when any of those is false. A routine, an email, a handoff or a page never counts as him asking.
- **His own sentences** win over all of this: "always ask before writing to a professor", "you can always reply to my lab group".

A second model answers one question: did he ask for this action, with these values, in his own words? If the check fails or can't run, it asks him. Grok Bot dropped actions silently when its checker broke, so an error must always become a card.

Until he decides, gap 7 removes much of the pain with no change to the rule.

### Done differently, and better

Keep these. Grok Bot either can't do them or does them less safely.

| Chitti | Why it is better |
| --- | --- |
| Bots work on his Mac with his home connection, real Chrome and Mac apps | Grok Bot's cloud address gets blocked, and it had to add routing through his own computer |
| The bot never sees a saved card number (#285) | Grok Bot's docs say the bot can see the number and security code in its app |
| Every payment needs a yes | In Grok Bot a saved card fills in without asking |
| Each bot has its own Chrome, accounts and login permissions | In Grok Bot, one bot's sign-in is open to all of them |
| A yes is tied to the exact values, and checked again before acting | A changed email draft or price stops the action |
| Retrying an account action can't do it twice (`request_id`) | I found nothing like it in their app for connected apps |
| Facts show who said it and when | Grok Bot has no place to see where a memory came from |
| Texts and notifications from any phone app can start a routine | Grok Bot on Android stopped reading notifications |
| A missed schedule runs when the Mac is back | Grok Bot doesn't replay missed runs |
| He can answer a card from the notification | It saves opening the app |
| Work moves between his logins when one runs out | Grok Bot has one weekly pool, and heavy users run dry |
| Coding goes to real threads with reviewed PRs | Grok Bot has cloud agents, away from his setup |

### Delete from Chitti

Grok Bot gets by without these. Items marked with a thread are already going.

| Delete | Why it isn't needed | Size | Risk | Owner |
| --- | --- | --- | --- | --- |
| `browser_computer`, `mac_app`, `screen_steps` | Codex's tools do it. **#285 is doing this** | | | `screen/` |
| Memory screens, pins, scopes to edit, the after-chat note taker and the nightly tidy | The bot saves short facts itself, and he asks in chat. **Memory thread** | | | `memory/` |
| Most of `work`'s eight inputs: `workType`, `model`, `resources`, `independent` | A brief and "continue with this helper" are enough. Chitti already picks the model and can hold the screen itself | Medium | Medium. Two helpers must not share a form | `botTools.ts`, `crew.logic.ts`, `workers.logic.ts` |
| Either `need_you` or `sign_in`'s `askHim` | Both say "only he can do this step, here is the screen". Keep one | Small | Low | `cards/`, `loginTools.ts` |
| `about`, template text and instructions as separate boxes | One job description that he changes by talking | Medium | Low. Move old text over | `bots/`, New bot, profile |
| The research note added to every research bot | It repeats the template, and a good model already does this | Small | Low | `instructions.logic.ts` |
| Instructions that explain tools instead of the job | Each goes away with its tool. Aim for one page | Small, after the others | Low | `instructions.logic.ts`, `bots/skills/` |
| The verb list in `rules.logic.ts` | Replaced by gap 1 | With gap 1 | High | `packages/core` |

### Not worth building

Team bots, Slack and Teams bots, X replies, a template marketplace, group chats, app hosting, shopping and travel catalogue cards, gift and stock-portfolio cards, wallets, the 3D viewer, admin controls, health data and image avatars. Each one serves a company, a store partnership or a public audience.

### The order I would build them

1. **Quick and safe:** 7 (cards that wait), 2 (once and hourly), 10 (read a page), 20 (time and device).
2. **Make frequent runs cheap:** 3. After the memory thread finishes, because both change the same code.
3. **Then the coworker part:** 4 (watch a page), 12 (plain-word check), 6 (looks for work).
4. **With his decision:** 1 and 13 together.
5. **After #285:** 9 (one purchase card) and 5 (codes).
6. **When he does a job twice:** 8 (save as a skill).

---

## Older notes that are now wrong

| Note | It says | Now |
| --- | --- | --- |
| `research-grok-bot-dec.md` | Covers releases to 1.7.0 | 1.14.0 adds routines that call tools from code (Dec 15), skill files with undo (Dec 15 and 18), web apps (Dec 14), "yes" in chat (Dec 14) and bots reading each other's work (Dec 20) |
| `research-grok-bot-dec.md` | Chitti lacks an event source for routines, run history, memory import and an Android assistant | It has all four |
| Forum advice from September | Start a new chat per task with + | Staff now say there is no reset for the same bot |

## What I couldn't find out

**It happens on their servers:**

- The bots' main prompt, and which model does which job.
- How a fact is chosen, stored, updated and picked for a turn, and how big the memory is.
- The size at which a chat is summarised, and what the summary keeps.
- The approval checker's model, prompt and error rate.
- How check-ins decide what is worth saying, and how often they run after the first week.
- What "Code Mode" does inside a routine run, and what it saves in numbers.
- How it proves that a payment didn't go through twice.

**It needs a signed-in app.** Grok Bot on his laptop was signed out, so the UI thread answered from the code and nothing here was seen live. The code can't say what is on for his account:

- Teach a task, new group chats, Read-only mode, the memory list, the "Send me an update" setting and the usage split.

**I didn't test it.** No purchase, phone call, meeting, sign-in or email was run in Grok Bot. Speeds, success rates and how often it asks are unknown. Forum complaints come from people with problems, so they don't show how common a problem is.

**I didn't read** the admin pages in full (deployment, identity, proxies, logging, single tenant) or the 47 guides beyond their index.

**The docs disagree with themselves** on payments. One page says a saved card fills in without asking. Others show an order card with a Pay button. I read it as: the browser checkout doesn't ask, and the bot's own order card does.

[how]: https://docs.grok.com/grok-bot/how-grok-bot-works
[bots]: https://docs.grok.com/grok-bot/bots
[chat]: https://docs.grok.com/grok-bot/chat-and-collaboration
[team]: https://docs.grok.com/grok-bot/team-bots
[x]: https://docs.grok.com/grok-bot/tag-on-x
[faq]: https://docs.grok.com/grok-bot/faq
[computer]: https://docs.grok.com/grok-bot/computer-and-apps
[vault]: https://docs.grok.com/grok-bot/vault
[approvals]: https://docs.grok.com/grok-bot/approvals-security-and-privacy
[autoreview]: https://docs.grok.com/grok-bot/security/approvals-and-auto-review
[computers]: https://docs.grok.com/grok-bot/security/bot-computers
[data]: https://docs.grok.com/grok-bot/security/data-and-privacy
[files]: https://docs.grok.com/grok-bot/files-and-results
[pages]: https://docs.grok.com/grok-bot/pages
[apps]: https://docs.grok.com/grok-bot/apps
[meetings]: https://docs.grok.com/grok-bot/meetings
[mcp]: https://docs.grok.com/grok-bot/mcp
[skills]: https://docs.grok.com/grok-bot/skills-routines-and-automations
[triggers]: https://docs.grok.com/grok-bot/routine-triggers
[initiative]: https://docs.grok.com/grok-bot/initiative
[settings]: https://docs.grok.com/grok-bot/settings-and-notifications
[mobile]: https://docs.grok.com/grok-bot/mobile
[cl1102]: https://grok.com/product/bot/changelog#2026-11-02
[cl1210]: https://grok.com/product/bot/changelog#2026-12-10
[cl1211]: https://grok.com/product/bot/changelog#2026-12-11
[cl1214]: https://grok.com/product/bot/changelog#2026-12-14
[cl1215]: https://grok.com/product/bot/changelog#2026-12-15
[cl1218]: https://grok.com/product/bot/changelog#2026-12-18
[cl1220]: https://grok.com/product/bot/changelog#2026-12-20
[f168333]: https://forum.cursor.com/t/grok-bot-prune-compact-an-agent-s-context-without-creating-a-new-bot/168333
[f171221]: https://forum.cursor.com/t/grok-bot-ultra-users-how-do-you-make-the-weekly-allowance-last-mine-reached-99-in-three-days/171221
[f172859]: https://forum.cursor.com/t/auto-review-still-prompts-after-always-allowed-standing-approval/172859
[f176847]: https://forum.cursor.com/t/grok-bot-status-on-auto-review-errors-and-related-platform-issues-oct-29-31/176847
[f176849]: https://forum.cursor.com/t/grok-bot-safe-way-to-reset-long-running-bots-weekly-without-breaking-routines-webhooks-and-memory/176849

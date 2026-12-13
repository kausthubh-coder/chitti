# What an engineer bot needs on a call

Keep one conversation with the engineer. Give the server bot its own accounts. Let each explain what it did, what it checked and where it stopped.

## A call to try

> Start a task. In Atlas, check why the staging build failed. Read the latest T3 thread first. Keep production untouched and tell me if you need access.

The opening phrase sends the final transcript to the manager. Explicit requests to have a worker do something or start a T3 thread also go directly to the manager. Other requests use Live’s delegation decision. Keep talking or hang up. The manager’s messages stay in chat. The call can announce a result and leave the details there.

A disposable Atlas project exercised this path with a read-only question. The manager started one Astra thread, the thread read the README, and the call named the correct mascot, an otter. A separate call delegated a file count and spoke the result. These exercises used synthesized speech through Chrome. An earlier conversational request received an acknowledgment without dispatch. The explicit phrase covers that failure when transcribed correctly. Audio quality in a moving car and long calls interrupted by mobile network changes remain untested.

The implementation follows the installed Codex app-server’s realtime v3 schema. The temporary thread has a single Chitti function, `coordinate`. Chat and voice share the manager, its queue and approval rules. The [T3 orchestration tools](https://github.com/pingdotgg/t3code/blob/main/apps/server/src/mcp/toolkits/orchestrator/tools.ts) informed the separation of a self-contained brief, a worker identity, steering and later delivery. Chitti uses its own runner for bot work and the T3 CLI for actual project threads.

## Where the bot settings should go next

| Decision | How it would work in Chitti | What informed it |
| --- | --- | --- |
| What does this bot do? | Start its settings with its job, sources, and actions that need a decision. Show the last change and who made it. | [Grok Bot’s onboarding](https://docs.grok.com/grok-bot/bots) gives a bot its job and boundaries in the first conversation. |
| What can it access? | Show the effective rule beside each account, login and plugin. Explain which setting caused a refusal and link directly to it. Preview the effect of removing access on pending work. | [DuskBot](https://github.com/DuskBotAI/duskbot) puts permissions and sending choices on the individual bot. |
| What does it remember? | Keep private facts local to a bot. Show the source, date and edit history. Make promotion to Everyone explicit, with undo. Display which facts entered the current request. | [OpenMausBot’s memory design](https://github.com/milind-soni/OpenMausBot/blob/main/docs/memory.md) describes topic recall and an undo journal. |
| How does a bot learn a routine? | Let it propose a skill after a successful run. Review the instructions, required tools, stops and example result together. Assigning a skill should grant no new account access. | [OpenBot’s skill workflow](https://github.com/CopilotKit/OpenBot/blob/main/docs/how-openbot-works.md) lets a person teach and review reusable procedures. |

Web and Android now group accounts, plugins, logins and phone tools in the bot’s settings. They show shared restrictions and what removing access will affect. Memory shows sources, dates and readers. Both clients let the user change the source list with confirmation. A change history, memory attribution per answer and automatic skill proposals remain ideas for later.

## Engineer and server bot

Give the engineer T3 and Handoffs. Give the server bot Handoffs, Service health and just the accounts needed for its projects. A coding thread can use the existing `ask_cto` bridge when configured. The engineer can use `ask_bot` to reach the server bot. A useful handoff names the project, environment, requested change, verification and rollback. Neither bot needs to copy a credential into a thread.

For example, the server bot could check the staging callback URL, report a mismatch, request any required approval and repeat the same check after a change. Send back the verification result. If a new credential is needed, leave it in a private sign-in or provider flow. General secret provisioning would need a separate protected destination. A read-only health routine could report transitions from healthy to failing and back. No live monitors or account grants were created for this work.

## Keep Executor upstream

[Executor](https://github.com/UsefulSoftwareCo/executor) already shares a tool catalog and supports allow, approve and block policies. Chitti knows which bot is asking, which account it can use, what was approved and whether a write already ran. Those checks belong where Chitti calls Executor. A fork would add another installation to update without solving stale Chitti grants. Reconsider if a provider cannot bind an approval to the exact operation or return a stable receipt.

For diagnosis, start with the bot’s tool history. Match the time to the Chrome recovery log, which shows the bot, stage and outcome. A timeout after a write calls for checking the original tab before retrying anything. A useful next addition would connect a call, work assignment, T3 thread and receipt by their existing IDs in one local view, without storing request bodies.

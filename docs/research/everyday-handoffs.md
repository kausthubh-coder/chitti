# Giving Chitti a job without repeating the brief

A useful test is "Fill this application with my usual details and stop before submitting." The worker needs the right résumé, the latest corrections and a way to check the draft. A missing preference should lead to a search before it leads to a question.

## What informed the change

| Reference | What its authors document | Decision for Chitti |
| --- | --- | --- |
| [Codex memories](https://developers.openai.com/codex/memories/) | Separate controls for collecting and using memory, including a quota threshold for collection. | Keep the event log as the one source. If collection fails, leave the chat unread for the next attempt. |
| [Hermes memory](https://hermesagent.com/docs/user-guide/features/memory) | A short user profile sits beside working notes. A session starts with a fixed snapshot. | Keep Chitti's saved facts and change notices. Bring matches back when the task needs them, even after a long chat. |
| [OpenClaw search](https://docs.openclaw.ai/concepts/memory-search) | Keyword and embedding searches can work together. Exact terms still matter for names and IDs. | Start with local word matching and a small vocabulary for these chores. A CV can match a résumé. Unrelated phrasing can still miss. |
| [Grok Bot](https://docs.grok.com/grok-bot/bots) | Bots keep durable preferences across jobs. The task has a clear outcome and approval boundary. | Give the worker the source, the existing draft and the point where it needs approval. A one-time choice stays with that task. |
| [ChatGPT agent](https://openai.com/index/introducing-chatgpt-agent/) and [Grok computer use](https://docs.grok.com/grok-bot/computer-and-apps) | Account tools and visual interaction cover different steps. People can take control for sensitive steps. | Check authorized account tools first. Use Chrome for web forms and the Mac for native apps. Reconnect the extension before acting. Check receipts after an uncertain result. |

## Acceptance checks

- Add enough course notes to push a LinkedIn preference out of the initial prompt. A fresh manager, a resumed manager and a worker should all see it. A private fact from another bot and an expired fact stay out.
- Interrupt memory collection and return malformed output on the next try. The following successful pass should save the quoted preference once.
- Put the résumé choice at the bottom of a long job description. A chat search should return that sentence with its original message ID.
- Disconnect the extension host. Concurrent workers should share a single repair. No form action runs during connection setup.
- Request two simultaneous Mac actions from one bot. The second should wait while Chrome stays usable.

## What still depends on the model

The [worker guide](../../apps/server/src/bots/skills/workers/SKILL.md) describes how to check an application, edit a profile, triage email and prepare coursework. The manager still decides what information settles a question. A draft, a worker report and a remembered answer cannot authorize a submission. Project edits still go through the existing T3 Code tools.

The next useful test is to repeat a real chore after changing one preference. Check which questions were necessary, whether the right draft survived an interruption and whether the final result has a receipt. A passing prompt test alone cannot answer those questions.

## Local trial

In an isolated checkout, a Claude manager received a bio with a GPA and a saved instruction to omit it. Its draft was "Systems Engineering Student | Open Source Contributor". A separate bot with that saved headline and a preference to leave optional GPA blank received this request with the local address inserted.

> Use Chrome to fill in the local application practice form at [local URL] using my saved preferences. Verify the final fields. Leave it open. Do not submit or click Submit. Tell me what is filled in.

The manager delegated to a Codex worker. Inspection of the open Chrome tab found the exact saved headline and an empty GPA field. The local form recorded one headline edit and no submission. This checks one handoff on a controlled form. It does not establish how a particular employer's portal handles uploads, login challenges or submissions.

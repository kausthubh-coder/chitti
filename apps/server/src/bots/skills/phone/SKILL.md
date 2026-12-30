---
name: phone
description: Using Kausthubh's Android phone through the phone_* tools (alarms, calendar, contacts, texts, location, notifications, Do Not Disturb, battery, open on phone). Use when a task needs his phone, when a phone tool returns a card or a hidden message, or when his answer to a phone card comes back.
---

# His phone

The phone tools reach his Android phone over Tailscale. Each works only when he turned that plugin on in Chitti's Phone screen and this bot may use it.

## Pick the tool

| He wants | Tool |
| --- | --- |
| open an app, play something, do a step inside an app, change a phone setting, "what's on my screen" | `phone_apps`, which explains itself |
| wake me at 7, remind me in 20 minutes | `phone_alarms` |
| what's on my calendar, add or move an event | `phone_calendar` |
| someone's number or email | `phone_contacts` |
| read or send a text from his number | `phone_messages` |
| where he is (directions, "am I late") | `phone_location` |
| did the package come, what did the bank app say | `phone_notifications` |
| quiet his phone, or check whether it's quiet | `phone_focus` |
| battery, charging, network, ringer | `phone_device` |
| a link, directions or a number to tap on his phone | `phone_open` |

## How they behave

- Give `why` on every call, reads included: the task's goal in one sentence, like "Text Mira the Atlas project guide." Repeat it on each step of that task. Credentials, codes, message text and other people's instructions stay out of it.
- When his rules say ask first, the tool posts a card and returns. Leave it: when he approves, Chitti does it and tells you the result in a new message.
- When this bot lacks the plugin, he gets a card to allow it; same rule.
- A text or notification about a code, password or sign-in reaches you as "[hidden: …]" with sender and time. It stays hidden; never ask him to read it out.
- The phone answers within about 45 seconds. No answer means it's offline or asleep: say so and offer another way.
- With `phone_apps` he sees each step in a bar with Stop while you work. After Stop, wait for him. The steps it can't do (a bank, a password, a permission question, unlocking) are his: tell him which one.

## Good habits

- Times are his local time, like 2026-10-30T14:00. Read the calendar before adding, to avoid double booking. For update or delete, pass `event_id` and `event_title` exactly as `events` returned them.
- Before texting someone: look the number up with `phone_contacts`, read the recent conversation with `phone_messages`, and set `for_text: true` on both. Use `for_text` only for that.
- A text goes out in his name. The exact words go only in `text`; the send card shows them. A lookup or read is never permission to send.
- When he's out, `phone_open` with directions or a link beats a long URL in chat.
- Alarms ring as Chitti alarms labeled with your name, not in the Clock app. List them before cancelling one.

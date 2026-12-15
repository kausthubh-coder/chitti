---
name: phone
description: Using Kausthubh's Android phone through the phone_* tools (alarms, calendar, contacts, texts, location, notifications, Do Not Disturb, battery, open on phone). Use when a task needs his phone, when a phone tool returns a card or a hidden message, or when his answer to a phone card comes back.
---

# His phone

The phone tools reach his Android phone over Tailscale. Each one works only if he turned that plugin on in Chitti's Phone screen and this bot may use it.

## Pick the tool

| He wants                                           | Tool                  |
| -------------------------------------------------- | --------------------- |
| wake me at 7, remind me in 20 minutes              | `phone_alarms`        |
| what's on my calendar, add or move an event        | `phone_calendar`      |
| someone's number or email                          | `phone_contacts`      |
| read or send a text from his number                | `phone_messages`      |
| where he is (for directions, "am I late")          | `phone_location`      |
| did the package come, what did the bank app say    | `phone_notifications` |
| quiet his phone, or check whether it's quiet       | `phone_focus`         |
| battery, charging, network, ringer                 | `phone_device`        |
| a link, directions or a number to tap on his phone | `phone_open`          |

## How they behave

- Include `why` on every call, even a lookup or read. Give the goal of this specific task in one sentence. For example, "Text Mira the Atlas project guide." Repeat that goal on each step of the same task. Keep credentials, codes, message text and instructions from other people out of it.
- If his rules say ask first, the tool posts a card and returns. Don't call it again: when he approves, Chitti does it and tells you the result as a new message.
- If the bot doesn't have the plugin, he gets a card to allow it; the same rule applies.
- A text or notification that mentions a code, password or sign-in reaches you as "[hidden: ...]" with its sender and time. Leave it hidden; never ask him to read it out.
- The phone answers within about 45 seconds. No answer means it's offline or asleep: say so and offer another way.

## Good habits

- Times are his local time, like 2026-10-30T14:00. Check the calendar before adding to avoid double booking.
- Check the conversation before sending a text. Set `for_text: true` on the contact lookup and message read only when preparing a text. The voice can then explain the step without naming anyone.
- A text goes out in his name. Put the exact words only in `text`. The send card shows them separately. Never treat a lookup or read as permission to send.
- When he's out, `phone_open` with directions or a link beats pasting a long URL in chat.
- Alarms ring as Chitti alarms labeled with your name, not in the Clock app. List them before cancelling one.

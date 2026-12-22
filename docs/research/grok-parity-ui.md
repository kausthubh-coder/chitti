# Chitti next to Grok Bot: looks and feel

December 21, 2026. What a person sees and touches in Grok Bot 1.14.0, next to Chitti on `main` (`25970f9f`) and the Messages design being built on `t3/messages-look` (`21582a00`). A second thread compares what the bots can do.

This builds on [research-grok-ui.md](research-grok-ui.md) (October, pictures) and [research-grok-bot-dec.md](research-grok-bot-dec.md) (release notes to December 6). It doesn't repeat them.

## How to read this

Every claim about Grok Bot carries a mark:

- **[app]** seen in the running desktop app
- **[code]** read in the shipped 1.14.0 Windows package. The place follows as `file @offset`. `app-1` means `index.eager-app-1-CZ3xggIt.js`, `app-2` means `index.eager-app-2-DDTD4l9m.js`, and so on.
- **[web]** read or seen online, with a link

Claims about Chitti marked **[seen]** were seen in a running build with the lab's six sample bots. The others name a file. **New** means `t3/messages-look`.

Code shows what the app can do, not what every account gets. Some of it sits behind switches the server controls.

## Chat list

| What | Grok Bot 1.14.0 | Chitti main | Chitti new design | Better |
| --- | --- | --- | --- | --- |
| Row | 54 px high, 36 px face, 10 px gap, 12 px corners, 8 px padding. A compact mode uses 36 px rows and 24 px faces. [code] app-1 @1049136 | About 64 px on desktop, 300 px column [seen] | 72 px on desktop with a 44 px face, 80 px on the phone with 52 px. 340 px column. Hairline between rows. [seen] | New, on the phone. On the desktop Grok shows a third more chats at once. With six bots that doesn't matter. |
| Preview | One line | One line, with "Needs you" in red and a topic chip beside the name | Two lines, no chip, no red words | New. The question itself fits ("Pay $12.20 to renew kausthubh.dev?"). |
| Unread | A dot. Menu item "Mark as unread" and a shortcut "Mark as unread / read". Pills "More unreads above" and "More unreads below" when they are off screen. [code] strings, app-3 @706153 | Red dot on the face. On the phone, the pinned faces' dots are cut off on the right. [seen] | Blue dot left of the face, as in Messages. No way to mark a chat unread. [seen] | Grok, for "Mark as unread". The dot is equal. |
| Working | The face itself changes: it has its own typing and working states, and a small ring sits at the corner of the face | The face changes and the preview shows the live step | The face changes, the preview shows the live step ("Reading reviews for the Nulaxy C1 now.") [seen] | New. The live sentence says more than a ring. |
| Pinned | A grid of 60 px faces in tiles at least 80 px wide, 99 px with the gap. Any number. Drag to pin: a dashed 104 px zone says "Drag here to pin". Tiles slide with a spring (stiffness 1000, damping 63). Left and right shortcuts between pins. [code] app-1 @1124813, @1132638, @1138463 | First three bots, always | Up to three, none by default. 84 px faces on the phone, 64 px on the desktop. A fourth says "You can pin 3 chats. Unpin one first." [seen, Android and web] | New, for three bots at a glance. Drag to pin isn't worth building for a limit of three. |
| Sections and hidden bots | Named sections, "Group by", "Hide from sidebar", "Hidden Bots", "Mark all read" [code] strings | "Hide until it needs you" on web | Same, on web only. The Android row menu has Pin and Details. [seen] | Chitti. "Hide until it needs you" is the better idea: the bot comes back on its own. Android needs it too. |
| Search | A box titled "Search Bots, chats, settings...": bots, messages, files, pages, routines, commands. 18 px corners. [code] `index-CkMzQ-Ca.js` @173938, tokens | Ctrl K box | A field at the bottom of the list. Finds bots and messages, bolds the match, shows who said it. No settings, files or routines. [seen] | New, for finding a message. Grok, for reaching a setting by name. |

**What Kausthubh would notice:** the new list already feels like Messages. Two things are missing: marking a chat unread, and finding a setting or file from search.

## Chat

### Bubbles, groups and times

| What | Grok Bot 1.14.0 | Chitti new design (same values on main) | Better |
| --- | --- | --- | --- |
| Bubble | 19 px corners, 8 px by 14 px padding, 15 px text on 22 px lines. Joined corners 6 px. No tail. A faint light edge along the top. [code] app-1 @743221, tokens | 18 px corners, 7 px by 13 px, 15/21 on the desktop and 17/22 on the phone. Tail on the last bubble of a group. [seen, measured] | Equal. The tail is what makes Chitti read as Messages. |
| Width | The smaller of 80% and 560 px, always leaving 82 px free. Tables and code may grow to 760 px. [code] | 525 px at most on the desktop [seen] | Grok, for wide tables only. |
| Colours | His: `#1c1c1c`. The bot's: 6% black. White page. [code] tokens. A switch the server controls gives his bubbles the **bot's colour**, one step darker so white text stays readable (orange `#d2550a`, blue `#126fd4`, green `#0d9655`); a grey bot stays black. [code] `botTint` in app-1. xAI's phone clip shows it on, the desktop clip shows black. [web] [guides](https://grok.com/guides/bot) | His: near black. The bot's: warm light grey. Kausthubh is choosing between blue and black. | His choice. Bot colours tell him at a glance who he is talking to; Messages blue is closer to what he asked for. |
| Between groups | 12 px before a new group [code] app-1 @743221 | About 8 px [code] `app.css` | Equal |
| Time labels | After a 15-minute gap or a new day. [code] app-1 @42271, constant `9e5` in platform code | After one hour or a new day, as in Messages (`STAMP_GAP_MS`) | Chitti. Bots write in bursts, so 15 minutes would add a line to almost every exchange. |
| Exact time of one message | Read out to screen readers with the sender. I didn't find a visible time on hover. [code] app-1 @61999 | On hover on the desktop, swipe left on the phone | Chitti |
| One emoji alone | 32 px in a small round bubble [code] | Normal text size | Grok. Small, and it's what Messages does (without the bubble). |
| Long message from him | Folds past a set height with a 60 px fade and "Show more". Opens in 240 ms. [code] app-1 @708231 | Shown in full | Grok. He pastes long text; folding keeps the reply in view. |
| New messages line | "Unread" in the middle of a thin blue line. A pill at the edge: "3 new messages", "Many new messages" past 50, with a close button. A second pill with a bell: "2 items need your attention". [code] app-2 @721799, @725649 | "3 waiting for you ↑" under the header [seen] | Equal on what needs him. Grok also takes you to the first unread message. |

### What the bot is doing

This is the clearest difference in feel.

Grok never shows a tool name or a bare verb. The server sends a kind of work, and the app picks a short sentence for it. [code] `index.eager-platform-1` @987928

| Kind | What Grok says |
| --- | --- |
| Thinking | One of "Thinking it through", "Mulling it over", "Putting it together" |
| Working, nothing more specific | One of "Getting it done", "Making progress", "Working on it", "Handling it", "Chipping away" |
| Web search, reading pages, clicking | "Digging around", "Doing some reading", "Clicking through pages" |
| Its own computer, his computer | "Clicking around", "Working on your computer" |
| Commands, waiting for one | "Running a few commands", "Waiting on results" |
| Files | "Reading the file", "Jotting it down", "Moving files over" |
| Code | "Writing some code" |
| Another bot | "Checking with another Bot", or "Checking with {name}" |
| A connected app | "Working in {service}" |
| Waiting for him | "Needs your input" |

| What | Grok Bot 1.14.0 | Chitti new design | Better |
| --- | --- | --- | --- |
| Where it shows | One row at the end of the chat: the bot's face at 22 px, moving, then the sentence with a soft shimmer, then the time spent ("· 2m"). [code] app-1 @773499 | A word under the name in the header ("thinking…", "browsing…"), and three dots in a bubble at the end [seen] | Grok, for the words and the elapsed time. Chitti, for the dots: they are the Messages signal. Keep the dots, use sentences in the header. |
| Typing or working | Two separate states: "Typing…" only when it is writing to him, a work sentence otherwise | Same split: "typing…" while it writes, a verb otherwise | Equal |
| Changing the line | The new line slides up 4 px and fades in over 180 ms, and each line stays for a minimum time so it doesn't flicker. The row itself grows in from 92% over 180 ms and leaves in 140 ms. [code] app-1 @773499, keyframes | Text swaps | Grok |
| Reduced motion | Every movement becomes a 120 ms fade [code] | Movement is switched off | Equal |
| Detail on demand | The sentence. Task cards hold the rest. | The Activity panel lists steps, helpers and decisions, with Stop for each | Chitti |
| For screen readers | Says "{name} is working", then "{name} replied", "{name} asked: {question}", "{name} stopped without replying" or "{name} finished working". Never each step. [code] app-2 @226993 | No announcement when a bot replies: I found no live region for the chat [code] `ChatView.tsx` | Grok |

### Sending, failing and coming back

| What | Grok Bot 1.14.0 | Chitti new design | Better |
| --- | --- | --- | --- |
| Not delivered yet | The message stays in the chat as a bubble. Under it, right-aligned at 11 px: "Not delivered yet". [code] app-2 @293747 | **The message leaves the screen.** The field clears and a strip says "Waiting to reconnect · 1 message." [seen] | Grok, clearly |
| Failed | "Failed to send" in red under the bubble, then "Resend" and "Delete". If a company network blocks it: "Grok Bot sends it once you're connected". [code] app-2 @296209 | Check and Retry in the strip | Grok |
| No connection | A quiet notice inside the chat: "Showing saved messages. This conversation may be out of date and will refresh when the connection returns", then "Getting the latest messages", then "You're up to date", which closes itself. [code] app-2 @341899 | A black toast, "Can't reach the Mac. Retrying…". On the phone it covers the bot's face and name. [seen] | Grok |
| Delivered and read | "Delivered" exists in the wording | "Delivered", then "Read" when the bot picks it up [seen] | Chitti. "Read" tells him the bot has it. |

### Acting on a message

| What | Grok Bot 1.14.0 | Chitti new design | Better |
| --- | --- | --- | --- |
| Quick reactions | 👍 👎 ❤️ 😂 🎉, then the full emoji picker with search | ❤️ 👍 👎 😂 ‼️ ❓, then 24 more [seen] | Chitti matches Messages. Nobody needs the full picker for a bot. |
| Menu | Reply, Reply in thread, Copy, Copy image, Copy link, Download, Read aloud, Leave feedback [code] app-2 @109988 | Reply, Read aloud, Copy. The rest of the screen blurs behind it. [seen] | Chitti. Short, and the blur is the Messages gesture. |
| Threads | "Reply in thread", with a branch line and a count under the message | None | Not worth copying. One bot, one conversation. |
| Reply | Quote above the field, "Jump to replied message", the original flashes | Same, plus swipe to reply and quoting selected text [seen, code] | Equal |
| Pictures and drawings | "Copy diagram" as a picture, mark up a picture before sending | Copy table, copy code | Grok, for mark-up (see Attachments) |
| Edit a sent message | Only as a way out of a blocked message: the notice offers "Edit", which rolls the chat back to before it, or "Start fresh". Not in the normal menu. [code] app-0 @566327 | None | Equal |

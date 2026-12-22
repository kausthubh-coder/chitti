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

<!-- gaps:start -->
## Ranked gaps

"You" is Kausthubh, as the person using Chitti. Small: one place in the code. Medium: several files, or web and Android both. Large: a new part of the system. Sizes are guesses from reading the code. The same list with pictures is in `C:\Users\kaust\.t3\reference\grok-bot\ui-parity.html` on the laptop.

### The ten that matter most

| # | Gap | What you'd notice | Kind | Size | Screen |
| --- | --- | --- | --- | --- | --- |
| 1 | Your laptop never tells you | A bot waits for you and the laptop stays silent. Only the tab title changes, to "(3) Chitti". Grok Bot sends "{bot} is waiting for you" with a sound, and stays silent when a bot just finishes. | Missing | medium | Web app, notifications |
| 2 | A message sent offline disappears | You press Send with no connection and your words leave the chat. All that's left is "Waiting to reconnect · 1 message". Grok Bot keeps the bubble with "Not delivered yet" under it, then Resend and Delete. | Different and worse | small | Chat |
| 3 | A card never says if it happened | An answered card vanishes and leaves "You approved $12.20". Whether it was paid or sent comes only if the bot writes it. Grok Bot folds the card to one line with the result, opens it again on a click, and says "Nothing was charged" or "May have been sent. Check before sending it again." | Different and worse | medium | Cards |
| 4 | "Needs you" and "unread" look the same | The new list gives both the same blue dot, and the total that main shows as a red number is gone. Grok Bot marks "Needs attention" apart from "Unread activity". Its users still build their own list of what's waiting, so one row at the top, "5 waiting for you", would beat it. Chitti's shared code already counts them. | Different and worse | small | Chat list |
| 5 | You can't fix a draft yourself | One wrong word in an email means a message to the bot and a new card. In Grok Bot you click the text, change it and send. What the bot changed is highlighted. | Missing | medium | Cards |
| 6 | Three approvals fill the whole screen | "Allow all 3" sits at the bottom, away from the emails it covers. Grok Bot shows one at a time, "‹ 1 of 3 ›", and moves on as you answer. | Different and worse | medium | Cards |
| 7 | The Routines page looks unfinished | It's an empty page with a drop-down. The data behind it is better than Grok Bot's: what started each run, every step and why it stopped. | Different and worse | medium | Settings, Routines |
| 8 | "browsing…" says very little | Grok Bot uses a short sentence for each kind of work ("Clicking through pages", "Reading the file", "Waiting on results") and shows how long it has taken. | Different and worse | small | Chat header, chat list |
| 9 | No dictation in Zen | Chitti borrows the browser's speech recognition. Firefox's engine has none, so the mic isn't there at all. Grok Bot has its own, with hold Ctrl+D to talk. | Missing | medium | Composer |
| 10 | Making a bot asks for too much | Plugins, accounts, Chrome, Mac apps and downloads come before the bot exists. Grok Bot asks for a name, a shape and a colour, and has about 40 ready jobs to start from. | Different and worse | small | New bot |

### Also missing

| Gap | What you'd notice | Size | Screen |
| --- | --- | --- | --- |
| A home-screen widget | Three bots with a few words over each: "Finding flights", then "JFK 3:40, on time". One look tells you what everyone is doing. | medium | Android |
| Hold to talk, swipe up to send | Your words stay on screen, swipe down cancels, and you can change your mind before letting go. Android's message box has no mic of its own. | medium | Android composer |
| A long reply opens at its first line | Chitti jumps to the end, so you scroll up to start reading. Grok Bot does this too, and its users complain about it. | small | Chat |
| A call as a small bar | Push the call card up and read the chat while you talk. | small | Calls |
| Double-tap for a heart | Messages does it as well. | small | Android chat |
| A list of files a bot made | Finding last week's PDF means scrolling the chat. | medium | Bot profile |
| Mark as unread | No way to keep a chat for later. | small | Chat list |
| Mute one bot | Android's own notification settings are the only way. | small | Bot profile |
| A way back to a call | From another chat you see "On a call" in the list, with no chip in the header. No tones for "needs a decision" or "ended". | small | Calls |
| Replies read out by screen readers | Nothing is announced when a bot answers or asks. | small | Chat |
| Teach by doing | Do a chore once on the bot's screen while it watches and learns. Take over is already half of it. | large | Computer view |
| Pause routines when you've been away | "Keep my routines running?" protects the weekly limit. | medium | Routines |
| What is using the limit | Subscriptions shows how much is left. It doesn't say which bot or routine used it. | medium | Settings, Subscriptions |
| Folded long messages | A long paste fills the chat. Grok Bot folds yours with "Show more". | small | Chat |
| Shortcuts | No keys for the next bot, bot 1 to 9, mark unread or dictate, and no list of keys. | small | Web app |
| Settings in search | Typing "dark" or "passwords" finds nothing. | small | Chat list |

### Also different and worse

| Gap | What you'd notice | Size | Screen |
| --- | --- | --- | --- |
| Questions ignore the letter you press | The rows say A to E, but pressing B types a "b" in the message box. Nothing says you can answer in your own words. Grok Bot takes the letter, and its last row is "Something else". | small | Cards |
| The phone buzzes while you're at the desk | Chitti stays quiet only for the chat you have open. Grok Bot keeps finished work off the phone while you use the desktop, and tells the phone after about 3 minutes if a bot needs you. | medium | Notifications |
| The offline notice covers the bot's name | On the phone, "Can't reach the Mac. Retrying…" sits on the header. | small | Chat |
| The live screen box is empty | Before there's a picture, a card spends 200 px on a grey box and "The browser opens when this bot needs it." | small | Computer view |
| Always allow doesn't show its rule | Grok Bot shows the exact rule in words before you agree, and lets you edit it after. | medium | Cards |
| Watching doesn't answer a click | Grok Bot says "Take control to click and type" and the button pulses. Chitti has one fixed hint line. | small | Computer view |
| Tool activity shows code names | "gmail.users.messages.send" instead of "Sent an email". | small | Settings, Tool activity |
| "Calls are off" lists three reasons | Say one reason and the one button that fixes it. | small | Calls |
| "How it's running" in the call card | Limits and service names belong in Settings. | small | Calls |

### Different and better in Chitti: keep these

| What | Why | Screen |
| --- | --- | --- |
| The list tells you what's asked | Two-line previews show the question itself: "Pay $12.20 to renew kausthubh.dev?" | Chat list |
| Hide until it needs you | A hidden bot comes back by itself. Grok Bot's hidden bots stay hidden. | Chat list |
| The profile is a contact page | Face, name, job, four buttons. Grok Bot has a tabbed panel. | Bot profile |
| "Read" | You know the bot has your message. | Chat |
| Press and hold | The Messages gesture, with the rest of the screen blurred and three short actions. | Chat |
| Paying | Amount, site, card and a fingerprint, and never an "always allow". | Cards |
| Logins | The card says why the bot wants it and that it never sees the password. | Cards |
| "I'm stuck" | When you hand the screen back, you can say it didn't work. | Computer view |
| Activity | Who is working, what waits for you, and a Stop for each. | Bot profile |
| Approvals history | What you approved, denied, and when. | Settings, Approvals |
| Routines you can edit | Grok Bot makes you ask in chat, even to move a time. | Routines |
| An empty chat | The bot's face, its job, "Set a goal" and "Set a rule". | Chat |
| Faces with moods | Fewer shapes, but the eyes say more. | Everywhere |

### Not worth copying

| What | Why |
| --- | --- |
| Group chats | Grok Bot is closing its own. The build carries 1 January 2027 as the date. |
| Shopping, flight and hotel cards | A browser and one payment card do the same job for one person. |
| Teams, sharing and roles | There is one of you. |
| Reply threads | One bot, one conversation. |
| Changing a routine only by chat | Moving a time by an hour shouldn't need a message. |
| The opening tour and surveys | Four screens before the first message. |
| A time label every 15 minutes | Messages waits an hour, and bots write in bursts. |
<!-- gaps:end -->

## Chat list

| What | Grok Bot 1.14.0 | Chitti main | Chitti new design | Better |
| --- | --- | --- | --- | --- |
| Row | 54 px high, 36 px face, 10 px gap, 12 px corners, 8 px padding. A compact mode uses 36 px rows and 24 px faces. [code] app-1 @1049136 | About 64 px on desktop, 300 px column [seen] | 72 px on desktop with a 44 px face, 80 px on the phone with 52 px. 340 px column. Hairline between rows. [seen] | New, on the phone. On the desktop Grok shows a third more chats at once. With six bots that doesn't matter. |
| Preview | One line | One line, with "Needs you" in red and a topic chip beside the name | Two lines, no chip, no red words | New. The question itself fits ("Pay $12.20 to renew kausthubh.dev?"). |
| Unread and needs you | Two marks: "Needs attention" and "Unread activity". "Mark as unread" in the menu and by shortcut. Pills "More unreads above" and "below". [code] app-3 @706153, @1045735 | Red dot for needs you, and a red total on the first tab. On the phone, the pinned faces' dots are cut off. [seen] | **One blue dot for both.** Only the darker preview tells them apart. No total anywhere, though `today.logic.ts` still counts it. No way to mark a chat unread. [seen, code] | Grok |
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
| Colours | Desktop: his bubble is `#1c1c1c` unless he sets Accent to Bot color. [code] Phone: his bubble **takes the bot's colour** in every picture: orange, green, black for a black bot. [web] [clip](https://media.x.ai/v1/website/mobile-voice-call-f9bc93b6.mp4), [post](https://x.com/bot/status/2128928386970255681). The colour is one step darker so white text stays readable. The bot's bubble is 6% black. | His: near black. The bot's: warm light grey. Kausthubh is choosing between blue and black. | His choice. Bot colours show at a glance who he is talking to; Messages blue is closer to what he asked for. |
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
| Quick reactions | 👍 👎 ❤️ 😂 🎉 on the desktop, 😮 as well on the phone, then the full picker. Double-tap gives a heart on the phone. [code, web] | ❤️ 👍 👎 😂 ‼️ ❓, then 24 more [seen] | Chitti matches Messages. Add the double-tap. |
| Menu | Reply, Reply in thread, Copy, Copy image, Copy link, Download, Read aloud, Leave feedback [code] app-2 @109988 | Reply, Read aloud, Copy. The rest of the screen blurs behind it. [seen] | Chitti. Short, and the blur is the Messages gesture. |
| Threads | "Reply in thread", with a branch line and a count under the message | None | Not worth copying. One bot, one conversation. |
| Reply | Quote above the field, "Jump to replied message", the original flashes | Same, plus swipe to reply and quoting selected text [seen, code] | Equal |
| Pictures and drawings | "Copy diagram" as a picture, mark up a picture before sending | Copy table, copy code | Grok, for mark-up (see Attachments) |
| Edit a sent message | Only as a way out of a blocked message: the notice offers "Edit", which rolls the chat back to before it, or "Start fresh". Not in the normal menu. [code] app-0 @566327 | None | Equal |

## Settings

Full field-by-field notes with offsets: `C:\Users\kaust\.t3\reference\grok-bot\ui\notes\settings-profile-routines-shortcuts.md` on the laptop. Everything here is **[code]** unless marked.

"Off in the build" means the package ships with that switch off. The server can turn it on for some accounts, so read it as "not proven to be live".

| What | Grok Bot 1.14.0 | Chitti new design | Better |
| --- | --- | --- | --- |
| Shape | A dialog with a list on the left: General, Account, Usage, Bot, Permissions, Vault | One page: six rows (Passwords, Approvals, Routines, Subscriptions, Devices, Tool activity), then every account, then appearance and the Mac [seen] | Equal. Chitti's fits a phone better. |
| Finding one setting | Every setting is in search, by its own name | Not in search [seen] | Grok |
| Saving fails | One line under the row, everywhere: "Couldn't save. Try again." | Errors sit in different places per page | Grok |
| Theme | Follow system, Light, Dark. Accent: Black (default) or Bot color, "Color 1:1 Bot messages and cards with the Bot's color, or keep them black" | Theme and Bubble glass | Equal. The accent choice is worth a look, see Colours above. |
| How much to ask | Three modes: Auto-review (default), Read-only (off in the build), Run Everything. Then two lists of plain sentences: "Ask first" ("Purchases over $50") and "Never ask" ("Emails to my team at acme.com"). Ask first always wins. | Rules are made one card at a time with Always allow, then listed under Approvals | Grok, for writing a rule in plain words. Chitti's list of what really happened (approved, denied, by whom, when) is better than anything I found in Grok. |
| Usage | Split by source, by bot and by routine, as an area chart by day. The split is off in the build. | Subscriptions with their limits, reset times and an even-pace mark [seen] | Chitti for "how much is left". Grok for "what is eating it". |
| Tool log | None found | Tool activity, with raw names: `gmail.users.messages.send` [seen] | Chitti has it and Grok doesn't. The names need to be words: "Sent an email". |

## Bot profile

| What | Grok Bot 1.14.0 | Chitti new design | Better |
| --- | --- | --- | --- |
| Shape | Panel beside the chat, with tabs: Details, Routines, Library, Computer, Meetings, Settings | A contact page: big face, name, one line about it, four buttons (Call, Screen, Search, Activity), then six rows [seen] | Chitti. It reads as a contact. |
| On Android | Same tabs in a sheet [web] | Call and Screen only. No Search or Activity. [seen] | Web version of Chitti |
| A new bot's empty panel | One line for everything: "As {name} works, tasks, pages, files, and apps show up here" | Each page has its own empty state. "Instructions" is a blank box, "Skills" explains itself. [seen] | Grok |
| Faces | 25 shapes and 11 colours on the desktop, 13 shapes in the phone's store picture, or a picture it draws or you upload | 3 shapes, 7 colours, and eyes with real moods [seen] | Chitti for character. More shapes would help once there are more than about eight bots. |
| Notifications for one bot | On or off per bot. "Get notified when this Bot finishes or is waiting for you" | I found no way to mute one bot | Grok |
| Check-ins | "Send me an update": Daily, Weekly or Off, as an ordinary routine. Off in the build. | None | Grok's idea, if Chitti's bots start checking in by themselves |
| Start over | "Reset this conversation? The conversation history starts over. The Bot's memory, files, routines, and settings are kept." | Being built | Copy the sentence's shape: it says what goes and what stays. |
| Memory | Read-only list, off in the build. "Something look wrong? Ask {name} why in chat, like you would a colleague." | No memory screen, decided | Equal. Grok came to the same answer. |

## New bot

| What | Grok Bot 1.14.0 | Chitti new design | Better |
| --- | --- | --- | --- |
| Steps | Name, shape, colour, Create. Then you tell it its job in chat. [web] [App Store](https://apps.apple.com/us/app/grok-bot/id6794501026) | Name, colour, shape, "What it's for", a first request, then Plugins, Accounts, Chrome, Mac apps and Downloads, all in one sheet [seen] | Grok. A new coworker needs a name and a job. The access rows can wait until the bot asks for something. |
| First message | The first message waits while the bot is being made | "Add a first request" opens a second box | Equal |

## Routines

| What | Grok Bot 1.14.0 | Chitti new design | Better |
| --- | --- | --- | --- |
| Making and changing | Only by asking in chat. "Edit" writes the start for you: 'Change the routine "{name}": ' | A form in the bot's profile, or ask in chat | Chitti. Moving a time by an hour shouldn't need a message. |
| List for one bot | Icon for the trigger, name, schedule in words, "Paused", "Last run failed" | Name, "Every day at 7:00 AM", Run, Pause, Edit [seen] | Equal. Chitti's row doesn't say when the last run failed. |
| List for all bots | Across bots, from release notes [web] | **An empty page with a drop-down, "Choose a routine", then plain links, no styling** [seen] | Grok. This is the weakest screen in Chitti today. |
| One run | A time and one line: "Ran" or "Failed: {reason}" | What started it, each step, the outcome and why. Behind "Load runs". [code] `RoutinesPage.tsx` | Chitti has far better data on the worse page. |
| Next run | Shown | Not shown | Grok |
| After being away | "You've been away for a bit. Keep my routines running?" and later "Want me to start them back up?" | None | Grok. It protects a weekly limit without a budget screen. |

## Plugins, files, tasks

| What | Grok Bot 1.14.0 | Chitti new design | Better |
| --- | --- | --- | --- |
| Plugins | A shop: search, categories, detail pages, reviews of what each tool may do | A list in Settings, and per bot in its profile [seen] | Chitti, for one person |
| Tool permissions | Tools split into Reads and Writes, one choice per group (Always allow, Auto-review, Needs approval, Blocked), opening to one per tool | Rules per group of tools | Equal. "Reads" and "Writes" are the right two words. |
| Broken account | "Needs reconnect", and "Fix with Bot" hands it to the bot | One line saying what's wrong and one Reconnect button [seen] | Chitti |
| Files | A library per bot: Today, This week, Older. Filters by type. Strong viewers for PDF, sheets, code and Word. | Files show as cards in the chat and open in a viewer. No list of everything a bot made. | Grok. "Where's that PDF?" has no answer in Chitti except scrolling. |
| Commenting on a file | Click or drag on a page, type, and it goes to the bot with the place attached. Off in the build. | "Point and chat" from the + menu picks part of a window [seen] | Equal in idea |
| Background work | A Tasks page and a one-line peek above the composer. Off in the build. | Activity: who is working, what needs him, reports, Stop for each | Chitti |
| Group chats | Closing. People report theirs became read-only on November 30. [web] [forum](https://forum.cursor.com/t/179593) The build carries 1 January 2027 as the date, and warns that every bot reads each message. | None. Bots hand work to each other, shown as a line in the chat. | Chitti. Don't build group chats. |
| Teach a task | In the + menu: a red frame around the bot's computer while you do the job once. "{name} is watching and learning". | None | Grok. Chitti already has Take over, so half of it exists. |

## Notifications

| What | Grok Bot 1.14.0 desktop | Chitti | Better |
| --- | --- | --- | --- |
| On the laptop | Yes. "{name} is waiting for you" with sound, or the bot's name and the first 140 characters, silent | **None.** The web app only changes the tab title to "(3) Chitti" and sets a badge. [code] `read.ts` | Grok, clearly. He works on the laptop. |
| On the phone | [web] see the phone section | Three kinds: Needs you, Messages, Live status. Answer from the notification. A reminder if a card waits. | Chitti |
| When it stays quiet | You're looking at that chat, you read it elsewhere, the bot is muted, or it's the same bot and kind within 5 seconds. Finished work stays off the phone while you use the desktop, and the phone hears after about 3 minutes if a bot needs you. [web] [docs](https://docs.grok.com/grok-bot/settings-and-notifications) | He has that chat open on some screen (`presence.ts`) | Grok. At his desk in another chat, his phone still buzzes. |
| Closes elsewhere | When read or answered on another device | Yes, with delivery checked | Equal |
| Sounds | Five, choosable. Staff accounts only. | The phone's own | Equal. Sound is not a gap. |

## Keyboard shortcuts

Grok has about 28 and a help screen (Ctrl+/). Chitti has Ctrl+K, Ctrl+F in a chat, arrows in the list, Esc, and M to mute in a call.

Worth adding on the web, in this order: Ctrl+1 to 9 for the first nine bots, Alt+Up and Alt+Down for the previous and next bot, Ctrl+N for a new bot, Ctrl+Shift+U for mark unread, Ctrl+D held to dictate, Ctrl+/ for the list of shortcuts. The browser may keep Ctrl+N and Ctrl+1 to 9 for itself in a normal tab. They work in an installed app window.

## Accessibility

| What | Grok Bot 1.14.0 | Chitti new design | Better |
| --- | --- | --- | --- |
| New replies | The chat is silent. A separate line says "{name} replied" or "{name} asked: {question}". | Nothing is announced | Grok |
| A message | Read as an article with the sender and time | An article without a name | Grok |
| A bot in the list | Name, then "Waiting for you: {reason}" or the last message | Name, line and time, with the dot labelled [code] `ChatList.tsx` | Equal |
| List by keyboard | One Tab stop, arrows inside | Arrows, Home and End inside; every row is also a Tab stop | Grok, slightly |
| Less motion | Fades instead of movement | Respected in CSS, faces and calls | Equal |
| High contrast | Borders added in Windows' contrast mode | None found | Grok |
| Languages | 38, with right-to-left | English | Not needed |
| Text size | Zoom only, 50% to 300% | Browser zoom; Android's text size not checked here | Not checked |

## Point and Chat

A small window over any app: point at something, click, ask. Alt+Space, up to 440 px wide, Tab switches bot. Off in the build. Chitti has "Point and chat: pick part of a window" in the + menu. A global shortcut needs a desktop app, which Chitti doesn't have, so this isn't worth chasing now.

## Cards

Offsets for every line: `C:\Users\kaust\.t3\reference\grok-bot\ui\notes\cards-computer-calls-onboarding.md`. Grok claims here are **[code]** unless marked.

### All cards

| What | Grok Bot 1.14.0 | Chitti new design | Better |
| --- | --- | --- | --- |
| Look | White card, 24 px corners, a hairline and a soft shadow. A small icon and the source at the top ("Terminal", "Mail", the app's name). Buttons at the bottom right. | Grey card in the bubble colour, 18 px corners, 14 px padding, buttons at the bottom left. White panels inside. [seen] | Equal. Chitti's sits in the chat like a message. |
| After you answer | The card folds to one line: icon, source, result ("Terminal · Allowed once"). A click opens the whole card again. | The card disappears. A small centred line stays ("You approved $12.20"), or his choice becomes his bubble ("A. Medium Daily Digest"). [seen] | Grok, for approvals: he can check what he agreed to, in place. Chitti, for questions: a bubble reads like a reply. |
| The answer didn't arrive | "Your answer didn't go through. Check your connection and try again." The buttons come back. | An error line under the card | Equal |
| Too late | "Expired. No answer in time, so {bot} didn't do this", and still offers "Always allow next time". In a chat a card waits with no limit; from a routine it expires after 30 minutes. [web] [docs](https://docs.grok.com/grok-bot/approvals-security-and-privacy) | An expired approval is marked | Grok, for the second half |
| Did it happen? | Every failure says so: "nothing was sent", "Nothing was charged", "May have been sent. Check Messages before sending it again." | The server tells the **bot** when it can't confirm an action (`execution.ts`). The card itself only says "You approved $12.20". He learns the result if the bot writes it. [seen, code] | Grok. It matters most for bots that act for him. |

### Approvals

| What | Grok Bot 1.14.0 | Chitti new design | Better |
| --- | --- | --- | --- |
| Buttons | Two: Deny and Allow once. "Always allow" sits in a small menu on the Allow button. | Allow once, Always allow, Deny, sometimes Take over. The new design may show two and fold the rest. | Grok. Two choices, one of them quiet. |
| Always allow | Shows the rule that will be saved before you agree, with "Edit rule" after | Saves for that bot, site and kind of action, listed under Approvals | Grok, for showing the rule in words first |
| Several at once | One card with a pager, "‹ 1 of 3 ›". Answering moves to the next. "Allow all" exists but is off in the build. | One tall card listing all, each with its own buttons, then "Allow all 3" and "Deny all" [seen] | Split. Chitti's "Allow all 3" is safer than it sounds, because a changed one drops out. But three emails fill more than a phone screen, so the choice at the bottom is off screen from the text it covers. A pager fixes that. |
| Risk | One line: "This can't be undone", "This shares your data outside this chat" | A row with an icon: "Shares outside this chat", "Payment" [seen] | Equal |
| Commands | "Details" opens the exact command, shortened in the middle | The review shows the exact text | Equal |

### Questions

| What | Grok Bot 1.14.0 | Chitti new design | Better |
| --- | --- | --- | --- |
| Rows | Letters A to E. Click a row to answer. | Same look, same behaviour [seen] | Equal |
| Keys | **Press the letter** | Letters are drawn, but pressing one types it into the composer. Arrows move, Enter picks. [seen] | Grok |
| None of these | The last row is a text field: "Something else". Meanwhile the composer says "Type your answer, or talk about something else". | Type in the composer. Nothing says you can. | Grok |
| Several questions | Steps in one card that keeps its height, with dots, Back, Skip, Next. Picking moves on by itself. | A form card with all fields | Equal for one person |

### Drafts

| What | Grok Bot 1.14.0 | Chitti new design | Better |
| --- | --- | --- | --- |
| Email | Looks like the email. Subject, To, Cc, Bcc and text are edited in place. Discard, Save draft, Send, and Ctrl+Enter sends. | The email inside an approval card with Send and Not now. The text can't be changed there. [seen, code] | Grok. Fixing one word shouldn't take a message to the bot. |
| What the bot changed | Highlighted, "Changed in this revision" | None | Grok |
| Not sure it went | "The send was interrupted. Check your mailbox to see whether it went out." | None | Grok |

### Payments

| What | Grok Bot 1.14.0 | Chitti new design | Better |
| --- | --- | --- | --- |
| The button | "Pay {total}", next to Cancel, equal widths | "Pay $12.20" and Not now, moving to a bottom sheet that shows amount, site and card, with a warning when the amount is wrong [decided] | Chitti. The sheet, the fingerprint and "never always allow a payment" are stronger. |
| Afterwards | A receipt with total, card and confirmation code | "You approved $12.20" [seen] | Grok. A payment deserves a receipt in the chat. |
| Price changed | "The total changed from {a} to {b} since you asked, so I need your OK" | The approval no longer matches and asks again | Grok, for the sentence |
| Shopping, flights, hotels | Dozens of cards | None | Not worth copying. A browser and one payment card do the job. |

### Sign-in and accounts

| What | Grok Bot 1.14.0 | Chitti new design | Better |
| --- | --- | --- | --- |
| Saved login | "Saved login · {username}", Deny and Allow once, then "Filling…", "Filled" | "Let "cto" use your Vercel login?", why, and "Neither the bot nor the thread sees the password" [seen] | Chitti. It says why and what the bot can't see. |
| A lookalike site | "Also use {login} on {domain}? A lookalike site could take your password." | Exact host only | Equal |
| Reconnect | "Reconnect" with the reason. Still waiting: "Still signing in? Click to reopen." | "Sign in to Google Calendar again", what stopped, which bots are affected [seen] | Chitti for the text, Grok for the nudge when it takes long |

## Computer view and Take over

| What | Grok Bot 1.14.0 | Chitti new design | Better |
| --- | --- | --- | --- |
| In the chat | The live screen fills the card, with Skip, I'm done, Take over. "I'm done" is on the card, so a step done on your phone needs no viewer. | The live screen with Open or Watch, then Take over and "I approved it" [seen] | Equal. Same idea. "I'm done" fits more cases than "I approved it". |
| Who has control | Always shown: an eye and "Watching", or a pointer and "You're in control" | "school has the screen" with a green dot, then "You have it" [seen, code] | Equal |
| Clicking while only watching | "Take control to click and type", and the button pulses twice | One hint line: "Pinch to zoom · Take over to tap and type" | Grok. It answers the click. |
| Leaving | Esc goes to the remote computer while you're in control, so leaving is a double-tap of Alt, with a hint if you press Esc | Esc minimises | Grok, on the desktop |
| Waiting for a picture | The last frame at 40%, then words: "Waking up…", "Computer is asleep", "Can't reach the screen" with Try again | An empty grey box with a monitor icon and "The browser opens when this bot needs it." [seen] | Grok. Chitti's box takes 200 px to say nothing yet. Show a face or fold it to one line until there is a picture. |
| The bot's cursor | Drawn on top and glides for 500 ms, so you can follow it | None found | Grok |
| Several screens | Thumbnails, a yellow dot on the one that needs you | One browser per bot, and the Mac | Equal |
| Handing back | "Stop", or "I'm done" when the bot asked | "Give back", plus "I finished this step" and "I'm stuck" | Chitti. "I'm stuck" is useful and Grok lacks it. |

## Calls

The call card is being rebuilt now, so this compares Grok with those pictures (`C:\Users\kaust\.t3\reference\chitti-calls`).

| What | Grok Bot 1.14.0 | Chitti, being built | Better |
| --- | --- | --- | --- |
| Phone | A white card drops under the header, the chat dims. Face, sound bars, settings, mute, red X in one row. A thin bar while connecting. His words grey on the right, the bot's black on the left. [web] frames in `grok-bot\calls` | The same layout, in the bot's colour, with a green timer in the header [seen in pictures] | Equal. The face with a moving mouth is better than Grok's. |
| Desktop | The bot's name pill grows into the call in 300 ms, 34 px corners | A 320 px floating card, 28 px corners | Equal |
| Elsewhere in the app | A capsule in other chats' headers, a green chip in the chat list with the time | "On a call" in the list row [seen in pictures] | Grok, for getting back to the call from another chat |
| Sounds | Short tones: connected, ended, sent, result, **needs a decision**, error | None in the web app | Grok. "Needs a decision" and "ended" are the two he'd miss with the phone at his ear. |
| Settings card | Voice, speed, language | The same, plus "How it's running": which service speaks, limits, where the sound goes | Grok. That last block is for a developer. Fold it into Settings. |
| Afterwards | A pill with a summary and length, opens to the transcript | "Voice call 0:05", the summary, Transcript [seen in pictures] | Equal |
| When it can't | One plain line with the fix: "No microphone found. Connect a microphone and try again." | "Calls are off. Codex is at its limit until Dec 26. Claude voice isn't available yet. ElevenLabs is out of credits." | Grok. One reason and one button. |
| Screen sharing | Not found in the code | None | Equal |

## Voice memos and dictation

| What | Grok Bot 1.14.0 | Chitti new design | Better |
| --- | --- | --- | --- |
| Dictating | Tap the mic or hold Ctrl+D. The button widens to a stop square, a timer and moving bars. Words appear as you speak. Send works straight away. Stops at 5 minutes. | Tap the mic; words appear | Grok |
| Where it works | Everywhere in its own app | **Not in Zen or Firefox.** Chitti uses the browser's speech recognition, and in Firefox's engine the mic isn't shown at all. [seen, in Firefox] Android has no mic in the message box either; the keyboard's own mic does the job. [seen] | Grok. The browser open on his laptop is Zen. |
| Voice memos | Recording is switched off in this build. It plays the bot's replies with a waveform, speed and lit-up words. | Reads replies aloud from the message menu | Equal |

## First run and empty screens

| What | Grok Bot 1.14.0 | Chitti new design | Better |
| --- | --- | --- | --- |
| Sign-in | "Your team of always-on Bots that you can give real work to". Then "Continue in your browser", "Reopen link · Copy link · Cancel", and "Wrong browser? Copy the link…" **[app]** | Tailscale or a passkey | Chitti for one person. The "Wrong browser?" line is good. |
| Tour | Four screens and two surveys | None: "No bots yet. Make your first one: it gets its own chat, folder and memory." | Chitti |
| First bots | Made for you from your job, out of about 40 ready ones with a one-line job each | Empty form | Grok, for the ready-made jobs. "Inbox Manager: triages email, surfaces urgent threads, drafts replies for your approval" is easier than a blank box. |
| An empty chat | A greeting exists in the wording, "Hi, I'm {name}". I didn't see where it shows. | The bot's face, its name, its job, and two buttons: "Set a goal" and "Set a rule" [seen] | Chitti |
| Updating | "Update ready. Restart to finish. It takes a few seconds." One button, the whole window. **[app]** | A quiet banner on Android | Chitti. Grok's blocks everything, for months-old versions at least. |

## Phone

Pictures and links: `C:\Users\kaust\.t3\reference\grok-bot\ui\notes\phone-and-internet.md`. Everything here about Grok Bot is **[web]**. Two of xAI's clips are called explorations, so their timing may differ from the shipped app.

| What | Grok Bot | Chitti Android, new design | Better |
| --- | --- | --- | --- |
| Home | Photo, search and + at the top. Three big pinned bots, then one-line rows. [store](https://play.google.com/store/apps/details?id=ai.x.grok.bot) | Large title, two-line rows, one bar at the bottom: Settings, search, New bot [seen] | Chitti. Everything he taps is under his thumb. |
| Chat header | Three floating pieces: back, a pill with face and name, a round "…" | Face above the name, back with a count, call button [seen] | Equal. Chitti's is Messages. |
| Finished steps | Small grey lines in the middle: "Created routine", "Updated 5 routines". Repeats are counted. [forum](https://forum.cursor.com/t/179520) | Same idea: "Asked you for a Duo check" [seen] | Equal |
| Hold to talk | Hold the mic: your words, a waveform, "Swipe down to dismiss". Drag up and it says "Swipe up to send". Dragging back undoes it. [clip](https://media.x.ai/v1/website/mobile-voice-note-drag-3fbd2cb7.mp4) | No mic in the message box [seen] | Grok |
| Likely answers | In the iPhone keyboard's own row: "Mashed potatoes", "Stuffing". [post](https://x.com/Baconbrix/status/2130744465354883106) | None | Not needed yet. Question cards already do this. |
| Email drafts | Subject, From, To, the whole text, "Manage Rules", "Save Draft", "Send" | In an approval card [seen] | Grok |
| Widget | Three bots, each with a few words above it. [clip](https://x.com/bot/status/2128928391202222475) iPhone only, as far as I can find. | None | Grok |
| Notifications | No public picture of a real one | Needs you, Messages and Live status, with answers on the notification | Chitti, from what can be checked |
| Swipes | None shown for rows or replies | Swipe a row, swipe to reply with a tick, swipe left for times [code] | Chitti |
| Haptics | One switch in Settings | A light tap when a swipe arms and when a hold opens [code] `haptics.ts` | Equal |

### What people complain about

These are single reports, not a survey. The first three are warnings for Chitti too.

| Date | Report | What Chitti should do |
| --- | --- | --- |
| Dec 6 | An approval card stayed open after the bot had moved on, then said "Couldn't send your answer… stale, expired, or not authorized". [forum](https://forum.cursor.com/t/178440) | Chitti already closes cards in one place. Say why it closed. |
| Dec 13 | "Two forwards went out with no review step", while the card said "Nothing has been sent yet". [forum](https://forum.cursor.com/t/179520) | Draw what a card says from the real result. This is gap 3. |
| Nov 25 | "My Grok Bot kept asking me things in chat, and I kept losing them." They built their own board. [Reddit](https://www.reddit.com/r/GrokBot/comments/1y5e1kg/i_built_a_selfhosted_board_for_everything_my_grok/) | One list of everything waiting. This is gap 4. |
| Nov 15 | "The view jumps to the bottom of the reply, so I have to scroll up to read it." [forum](https://forum.cursor.com/t/178427) | Chitti also sticks to the end [code] `ChatView.tsx`. Stop at the first line of a long reply. |
| Nov 10 | "I often don't get push notifications when a Bot finishes work or needs input." [forum](https://forum.cursor.com/t/177888) | An open app doesn't mean he's there. Use recent typing or mouse movement. |
| Dec 19 | "Finish quietly on normal runs and only message me when something fails." [Reddit](https://www.reddit.com/r/GrokBot/comments/1yot89b/what_kept_my_headless_mac_mini_grok_bot_setup/) | Make quiet the way a routine starts. |
| Oct 5 | "There are no messages, no history, and no loading indicator." [forum](https://forum.cursor.com/t/173776) | An empty chat says whether it is empty, loading or broken. |
| Dec 2 | Praise: "simple and clean: no clutter, no lags" (Google Play) | Keep the new list as plain as it is. |

## Coverage

How each item was compared. "Code" means Grok's shipped 1.14.0 package. **I never saw a signed-in Grok Bot screen.** The app on the laptop updated to 1.14.0 at 9:08 PM on December 21, after someone clicked its button, and came back signed out.

| Item | Grok Bot | Chitti |
| --- | --- | --- |
| Sign-in and update screens | Seen in the app | Not compared in detail |
| Chat list, pinning, search | Code, pictures | Seen: web and Android |
| Bubbles, grouping, times | Code, pictures | Seen and measured |
| Activity lines, typing | Code, pictures | Seen |
| Streaming | Not reached: no video or clear code found | Seen on the web |
| Reactions, replies, menus | Code, one picture | Seen |
| Edit and resend | Code | Seen offline; a real failed send not reproduced |
| Attachments, photo mark-up | Code, pictures | The + menu seen; sending a file not tested |
| Voice memos, dictation | Code, clips | Mic seen in Chrome and missing in Firefox; no speech recorded |
| Approval, question, draft cards | Code, pictures | Seen |
| Payment cards | Code, docs | Seen before and after; the new bottom sheet isn't built |
| Computer view and Take over | Code, one iPad picture | Before the picture only: bot browsers need the Mac |
| Calls | Code, clips | Pictures from the calls thread |
| Bot profile, routines, settings, plugins | Code, October pictures | Seen |
| Files and Pages | Code | Seen in the chat only |
| Groups and team bots | Code, docs, forum | Not applicable |
| Notifications | Code, docs | Read in code. None sent: push is off in the lab. |
| Offline and errors | Code, docs, two pictures | Seen |
| Empty and loading states | Code, one picture | Empty seen. Loading not caught on a local server. |
| Shortcuts | Code | Read, and letters tested |
| Motion, sound, haptics | Code | Web timings read. Haptics not felt. |
| Dark mode | Two pictures. The dark colour values were not found in the package. | Seen |
| Accessibility | Code | Read. TalkBack and large text not tested. |

### Not reached, and why

- **Every signed-in Grok Bot screen**, the "Parity test" bot and a voice call: the app is signed out. I didn't sign in or restart it.
- **Which of Grok's switches are on for his account:** the server decides.
- **Real timing on screen:** Grok's numbers come from code, not from a recording.
- **Grok on a phone:** unread rows, a real notification, the Pay card, the attach menu, search, library, settings and the offline message. Nothing public shows them.
- **Chitti's live screen, real push and Android gestures:** they need the Mac. Android pictures come from the design thread, taken at `21582a00` or just before.
- **Chitti `main` after `25970f9f`:** #285 changed the approval and Take over cards after my screenshots. I checked the card gaps again in its code (`9ed22b4c`) and they still hold, but I didn't run it.

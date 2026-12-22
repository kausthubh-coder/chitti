# Chat list

## Sub-features

- The list is the home on both clients and works like Messages: a "Chats" title (only for screen readers on desktop), then one row per bot with its face, name, last message and time (`chatList()` in `packages/core/src/bots.logic.ts`).
- When a bot waits for him, the one that has waited longest stands at the top with its question and the card's answers (`askOf()` in `ask.logic.ts`, `Spot.tsx`). The next ones wait right below in bold, then pinned bots with a pin mark, then the rest, newest first. When nobody waits, the pinned bots stand at the top as big faces.
- Skip moves the bot in front back to the bold rows until he opens its chat or it asks something new. It changes nothing on the Mac, so reminders go on. Skips and hidden bots are kept on each device.
- A question that doesn't fit, a file, a pull request and a card he can only answer in the chat show one button that opens the chat at the card. A payment asks for his fingerprint on Android, as in the chat.
- Rows never move while he presses or has scrolled down (`useSettledOrder.ts`). The answer buttons ignore taps for 0.6 s after a new bot steps in front. Scrolled down, the waiting bot looks in at the top (beside the title on a phone, left of Search on desktop) with its question for 5 s; a tap goes to the top.
- Times follow Messages: "8:44 PM" today, then "Yesterday", the weekday, then the date (`timeLabel()` in `chat.logic.ts`).
- A blue dot marks an unread chat. An error turns the row's line red. Screen readers get the state in words (`rowWords()`). A chat's menu (right-click, or hold on a phone) has Mark as unread, or Mark as read when it is unread.
- Nothing is pinned by default. He can pin up to three chats. The server refuses a fourth with "You can pin 3 chats. Unpin one first." and never unpins on its own.
- On a phone, Settings, Search and New bot sit in one bar at the bottom. On desktop, Search (`Search chats`) and New bot are round buttons at the top right and Settings is alone at the bottom. Search replaces the list in place with bots, messages and settings pages.
- A long press on Android, or a right-click or long press on the web, opens the row menu: Pin or Unpin, Mark as unread, Hide until it needs you, and Stop while the bot works. Details open from the chat's name.
- On a phone, swipe a row right to mark it read or unread and left for Pin and Hide. A long swipe does it at once. After hiding, Undo shows for 5 s.
- With the Mac out of reach, Android opens with the last list it saw (`apps/android/src/lib/savedList.ts`) and shows messages he hasn't sent yet as "Not sent yet: …". The answer buttons wait for the Mac.
- `/`, `/today` and other unknown paths open the list. On desktop, home also opens the first chat beside it.

## How to get to it (user POV)

Open Chitti. In a chat on a phone, go Back. On desktop the list is always on the left.

## Driving it

`node scripts/e2e/roster.mjs [firefox]` on a lab seed. Run `bun test packages/core/src/bots.logic.test.ts packages/core/src/chat.logic.test.ts apps/server/src/commands` for order, times and the pin limit.

On Android, open `chitti://` (`apps/android/src/app/index.tsx`). Long-press a row for the menu. Start swipes 100 px or more from the screen's edge, or Android takes them as Back. For the saved list, wait 10 s, run `adb reverse --remove tcp:<PORT>` and reopen the app.

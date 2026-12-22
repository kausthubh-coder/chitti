# Chat list

## Sub-features

- The list is the home on both clients and works like Messages: a large "Chats" title, pinned bots as big faces, then one row per bot with its face, name, last message and time. The newest activity comes first (`chatList()` in `packages/core/src/bots.logic.ts`).
- Times follow Messages: "8:44 PM" today, then "Yesterday", the weekday, then the date (`timeLabel()` in `chat.logic.ts`).
- A blue dot marks an unread chat and a red dot an error (`chatSignal()`). A small hand at the end of the row marks a chat that needs him; a chat can have both. "3 waiting for you" above the list counts those chats and opens the first one at its card. It goes away at zero. A chat's menu (right-click, or hold on a phone) has Mark as unread, or Mark as read when it is unread.
- Nothing is pinned by default. He can pin up to three chats. The server refuses a fourth with "You can pin 3 chats. Unpin one first." and never unpins on its own.
- Settings, Search and New bot sit in one bar at the bottom. Search replaces the list in place with bots, messages and settings pages.
- A long press on Android, or a right-click or long press on the web, opens the row menu: Pin or Unpin, Details, Stop while the bot works, and on the web Hide until it needs you.
- `/`, `/today` and other unknown paths open the list. On desktop, home also opens the first chat beside it.

## How to get to it (user POV)

Open Chitti. In a chat on a phone, go Back. On desktop the list is always on the left.

## Driving it

`node scripts/e2e/roster.mjs [firefox]` on a lab seed. Run `bun test packages/core/src/bots.logic.test.ts packages/core/src/chat.logic.test.ts apps/server/src/commands` for order, times and the pin limit.

On Android, open `chitti://` (`apps/android/src/app/index.tsx`). Long-press a row for the menu.

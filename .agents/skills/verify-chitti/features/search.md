# Search

## Sub-features

The search box sits under the chat list. Typing replaces the list with bots, matching messages from every chat (`GET /api/search?q=`, from two letters) and settings pages. Bots match by word starts. A message result opens its chat at that message and highlights it.

Search inside one chat is in the bot's profile on the web (Search).

## How to get to it (user POV)

Ctrl K on desktop, or tap Search at the bottom of the list. On Android, tap Search on the list.

## Driving it with Playwright

`page.keyboard.press("Control+k")`, `page.getByRole("textbox", { name: "Search bots and messages" }).fill("dentist")`, wait for `.hit`, Enter, `waitForURL(/\/b\/errands$/)`.

## Gotchas

Arrow down moves into the results; Escape clears the box and brings the list back. Desktop keeps the results open after you pick one.

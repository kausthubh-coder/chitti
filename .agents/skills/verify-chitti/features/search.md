# Search

## Sub-features

Ctrl K (or the Search pill) opens the palette: open cards first ("Approve: …", "Answer: …"), then bots, then "New bot". Matching is by word starts.

## How to get to it (user POV)

Ctrl K anywhere, or the Search pill.

## Driving it with Playwright

`page.keyboard.press("Control+k")`, `page.getByRole("textbox", { name: "Search" }).fill("dentist")`, Enter, `waitForURL(/\/b\/errands$/)`.

## Gotchas

Arrow keys move the selection; Escape closes.

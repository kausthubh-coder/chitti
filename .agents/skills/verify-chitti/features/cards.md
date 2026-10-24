# Cards

## Sub-features

- Question: lettered options A to E; picking one echoes "B. <label>" as his message and the bot continues.
- Approval: flag "Approve to pay/submit/send", rows, confirm and decline; approving adds the quiet line "You approved $12.20".
- Blocked: "Needs you", a live screen panel, "I approved it" (Take over arrives with Stage 3).
- A bot with an open card sorts to the top with an orange dot and an orange time.

## How to get to it (user POV)

Open the bot that needs you; the card is the last thing in its chat.

## Driving it with Playwright

`page.locator(".opt", { hasText: "LinkedIn Job Alerts" }).click()`; `page.getByRole("button", { name: "Pay $12.20", exact: true }).click()`. With the fake harness, `ask: Question? | A, B, C` and `approve: Pay $5?` make it post real cards through the MCP tools.

## Gotchas

- A card the bot is still waiting on (its tool call is open) resolves that call; an older card starts a new turn with the answer.

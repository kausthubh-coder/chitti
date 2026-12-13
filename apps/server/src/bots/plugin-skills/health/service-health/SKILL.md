---

name: service-health
description: Check server health, schedule routine checks, respond to a teammate's outage report or verify a service configuration change.
---

# Service health

Call `service_health` with a configured name such as `{"service":"api"}`. Use `{}` to check every configured service. Report the name and HTTP status or connection failure. A successful check only confirms that the health endpoint responded. A timeout alone cannot identify the cause.

If the tool is missing or access is denied, tell Kausthubh what access is missing. If a service is missing, ask him to configure it. Only the operator edits the catalog. Never substitute a guessed URL, shell command or direct network request.

## Recurring checks and handoffs

For scheduled checks, have the manager use `manage_chitti` to inspect existing routines before adding one with `routine.add`. Use the schedule he requested. Put the service names and reporting instructions in the routine. Never start a polling loop.

When another bot owns the work, use `ask_bot` if available. Include the failing service and observed result. Answer incoming handoffs with `reply_bot` and the handoff ID. A handoff gives no approval to make changes.

## Configuration changes

A failed check alone never authorizes a change. When Kausthubh requests one, confirm the service, environment and current setting in the approved dashboard in your own Chrome. Use `sign_in` on the exact host. Keep credentials in Chitti's private forms. Use Take over if he must enter a secret himself. Never put secrets in chat, tool arguments, notes or handoffs.

Follow the `cards` skill. Request approval for the exact change with `request_approval` and `screen_action`. After he approves, use `perform_screen_approval` for the final click. Verify the saved setting in the dashboard and run `service_health` again. Report both results, including anything still unverified.

# Revamp plan, December 2026

Date: 2026-12-06. Built from four reports in this folder:

- [research-connectivity-dec.md](research-connectivity-dec.md): Tailscale, Cloudflare Tunnel, Convex.
- [audit-state-cards-push-browser-dec.md](audit-state-cards-push-browser-dec.md): how state, cards, alerts, push and browser use work today, and what hurts.
- [research-grok-bot-dec.md](research-grok-bot-dec.md): Grok Bot's releases since Oct 24 and the gaps in Chitti.
- [research-open-alternatives-dec.md](research-open-alternatives-dec.md): 10 open-source alternatives and ideas worth taking.

## What all four agree on

1. **Phone access must not need a VPN.** Grok Bot's top gap, the alternatives' first idea and the connectivity report all land here. Use Cloudflare Tunnel with Cloudflare Access in front of the Mac. Keep Tailscale as a fallback route.
2. **Cards and alerts need one durable state.** Today a card is "open" only because it has no answer yet. Nine code paths close cards with a fake answer, and five places decide what to alert. PRs #63, #67, #113 and #129 fixed stale or duplicate cards; #62, #114, #116, #120, #121 and #122 fixed pause, restart and handoff state.
3. **Browser and computer use must gate and recover.** A bot takes the Mac's apps lease only after a "Used the Mac" step already ran (`apps/server/src/bots/runner.ts:282`). Nothing recovers a crashed tab, a dialog or a closed Chrome before paging him.

## Convex

Keep SQLite on the Mac as the source of truth. A full Convex sync would mean rebuilding 48 event types and 23 commands in both apps, and it puts chat text, email content and memory in the cloud. Convex fits one narrow job: a small status mirror (bot, card kind, status, last seen) that still opens when the Mac is down. Build it only if he wants that.

## Waves

Sol builds. Opus designs, decides UX and reviews. At most three implementation threads run at once (the Mac has 16 GB and other threads).

### Wave 1: start now

| # | Work | Who | Proof |
|---|---|---|---|
| 1 | Cloudflare Access verifier at the `whoIs` seam, behind config; tunnel config in `scripts/service.mjs`. Tailscale route unchanged. | Sol builds, Opus reviews security | Tests for signed, missing, expired and wrong-audience tokens; `/mcp` and debug routes stay off the public ingress |
| 2 | Card ledger design: card status (open, answered, expired, superseded, withdrawn), one close event, who waits on each answer, idempotent answers | Opus | Updated `CardLife.tla` checked with TLC; replays of #63, #67, #113, #129 fail on the old model and pass on the new one |
| 3 | Timings: phone open, message receipt, first reply, first browser frame, approval round-trip | Sol | Numbers on Wi-Fi and cellular, old and new route |

### Wave 2: after he approves the state redesign

| # | Work | Who |
|---|---|---|
| 4 | Card ledger wiring (audit stages 1 and 2) | Sol |
| 5 | One attention model and a numbered notice outbox: the server alone decides alerts, sends the same notice over FCM and the socket, skips the chat he is watching | Opus model and UX, Sol wiring in server and Kotlin |
| 6 | Android sign-in through Access, then HTTPS as the default route on phone and laptop | Sol, verified on the emulator and his Pixel |
| 7 | Slimmer client state, pushed refreshes instead of 30 to 60 s polling, pending sends that survive Android process death | Sol, Opus reviews |

### Wave 3: browser and computer use

| # | Work | Who |
|---|---|---|
| 8 | Lease-gated driver: spike a proxy in front of Codex's browser and computer use, then bots hold the lease before acting and his Take over refuses the bot's next call | Opus decides after the spike, Sol builds |
| 9 | One CDP connection per bot Chrome with a recovery ladder (dialog, crash, hang, relaunch) before any card; take-over returns to the same tab and job | Sol, Opus writes the ladder and its words |

### Wave 4: Grok Bot gaps

| # | Work |
|---|---|
| 10 | Routine event sources (GitHub and generic webhooks, which the tunnel makes reachable) and a visible run history with retry |
| 11 | Handoff and job status view; connector pause cards that name the account, tool and rule, then resume after sign-in |
| 12 | Android entry points: home-screen shortcut or default assistant for the main bot; voice speed |
| 13 | Reviewable memory import |
| later | Convex status mirror (if wanted); outbound calls from his own number (needs a phone provider; not planned) |

## What only he can do

1. Name the domain for Chitti and confirm it is on Cloudflare (or approve moving its nameservers).
2. Sign in to Cloudflare on the Mac and pick the Access identity: Google or GitHub.
3. Approve the state redesign in wave 2. It replaces how cards close and how alerts are decided.
4. Say yes or no to the Convex status mirror.

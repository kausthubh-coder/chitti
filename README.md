# Chitti

A self-hosted Grok Bot. A team of AI agents lives on a Mac mini, does real work through Claude and Codex, and asks before it pays, sends or submits anything.

<p align="center">
  <img src="docs/screenshots/01-today.webp" alt="Chitti's web app on Today: the bots' chats down the left, a card that needs me, bots working now and routines coming up" width="77%">
  <img src="docs/screenshots/06-phone-assistant.webp" alt="Chitti on an Android phone: the bot picker over the home screen while I talk to the errands bot" width="21.5%">
</p>

I use it every day from the web app and my Android phone. It's built for one person, me. [Read how it works](https://kausthubh.dev/projects/chitti/).
- Every change is an event in SQLite, and each app rebuilds its state by replaying them
- An approval covers one exact request. If an email changes after my yes, it isn't sent and the bot asks again
- A bot holds a lease on its browser, so I can take over the mouse and hand it back

```
bun run setup   # once per checkout
bun run dev     # server and web app
bun run check   # lint, types, tests
```

- `docs/design/plan.html`: architecture and decisions.
- `docs/design/lab.html`: clickable mockups, desktop and phone.
- `docs/design/logo/`: the logo set.
- `docs/research/`: research notes with sources.

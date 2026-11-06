# State charts

Models of three flows, the charts in `docs/architecture.html` (sections 3.8, 9.2, 12.1), and a replay of each broken rule. Written against `main` at `d74cc70`. The `bot/` model and `Handoff`'s `AnswerReachesAsker` describe the fixed runner: every `BotAtWork` rule holds. When runner, card or handoff behavior changes, change the model in the same PR.

| Folder | Flow | Models this code |
| --- | --- | --- |
| `bot/` | a bot at work, take-overs, Stop, restarts | `apps/server/src/bots/runner.ts`, `app.ts` |
| `card/` | one card from posted to closed | `cards/cards.ts`, `app.ts`, `connections/gatewayTools.ts`, `endedCards()` |
| `handoff/` | one bot asking another | `handoff/handoffTools.ts`, `openHandoffs()` |

Each folder has the TLA+ model and config, `view.ts` (the labels), and the last `chart.mmd` and `report.md`.

## Check a model

Load the `statechart` skill first. Then, from the flow's folder, with a new `--out` folder:

```sh
~/.claude/skills/statechart/scripts/statechart BotAtWork.tla --config BotAtWork.cfg --view view.ts --out /tmp/bot-out
```

## Replay the bugs

`replay.ts` drives the real server with fake models. Each bug test asserts the correct behavior, so it fails until the bug is fixed, and the `CONTROL` test passes. The card bugs are fixed, and so are the `BotAtWork` bugs and `AnswerReachesAsker`; their tests live in `apps/server/src/app.test.ts`, named after their rule. The file isn't named `.test.ts`, so `bun run check` skips it. When you fix a bug, move its test into the server's tests.

Run tests one at a time, because a leftover turn from one test breaks the next:

```sh
bun test ./docs/statecharts/replay.ts -t "CONTROL"
```

The names are in the file: `grep '^test(' docs/statecharts/replay.ts`.

## Update the page

Copy `render.mjs` to a scratch folder outside the repo, run `bun add pele@1.9.0` there, and pass it each `chart.mmd`. It removes self-loops and shortens the legend. Put the SVG in the matching `.chart` div in `docs/architecture.html`, add `data-c="<flow>"` to the `svg` tag, and prefix its ids with `<flow>-`, because three SVGs share the page.

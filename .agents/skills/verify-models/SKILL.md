---

name: verify-models
description: "Keep Chitti's TLA+ models in docs/statecharts true to the code and passing TLC. Use when a change touches a file a model names (runner, cards, commands, signals, routines, handoffs, push, reconnect), and before shipping such a change."
---

# Verify the models

The models in `docs/statecharts/` are a ship gate: every rule passes TLC, and every model still says what the code does. The table in `docs/statecharts/README.md` names the code each model mirrors. That table is the trigger list.

## When a change needs a model update

A diff that changes behavior in a file the table names needs its model updated in the same PR. Behavior means a new way to queue, take, drop, close, retry, restart, resume, pause, notify or approve. A refactor that keeps behavior needs only the run below. A new flow with real concurrency (timers, restarts, retries, two writers) and no model gets one; a simple flow gets none.

## Audit against current code

Use the README table as the checklist. For each model, trace its actions through the code paths that produce and consume them. Record each mismatch with the file and line. Check when decisions are made, what survives a restart, and what a retry recomputes or deduplicates. A passing TLC run only checks the modeled actions.

## Update a model

1. Load the `statechart` skill.
2. Change the action that mirrors the code, and name the code in its comment. A new promise to him is a new INVARIANT. Keep every rule at its strength.
3. Run the model. When a rule breaks, replay its path against the real code as a test named after the rule (in `apps/server/src/**/*.test.ts`). The test fails: the code is wrong; keep the test and fix the code with the smallest change. The test passes: the model is wrong; fix it.
4. Prove each new or changed rule can still fail: break the behavior it guards in a scratch copy and watch the rule break. Add that edit to the README's break table.
5. Update the README: the sync line, the table row, state counts, what the model leaves out.

## Run the models

`docs/statecharts/check-all.sh` runs every checking config, three at a time. It prints one line per run and exits non-zero on any broken rule or error. A model whose spec, config, view and checker are the same as in an earlier passing run, in any checkout, is not run again; its line ends with `(same files passed before)`. So run it as often as you like. `FRESH=1` runs every model again, and `JOBS=1` runs one at a time. Setting `TLA2TOOLS` or `JAVA` bypasses the shared cache.

Done means every line says `holds`. Report each model's state count.

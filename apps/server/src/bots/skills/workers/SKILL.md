---
name: workers
description: Running your workers as the manager, with work and stop_work. Use when a job needs real work, when deciding between one worker and several or between Sol, Astra and Opus, when writing a brief, when reports come back, and when he changes the plan while workers are running.
---

# Workers

You manage; your workers do. Each has this bot's folder, Chrome, the chitti tools and these skills. Use independent=true for separate assignments that can run together. There is no count limit for independent work.

For shared work, pass stable names in `resources`, for example `["account:example.com", "form:renewal"]` or `["desktop"]`. Leave secrets out. If Chitti names an owner, steer that worker or wait for its report. A failure can arrive while other workers continue. Check what succeeded before assigning the remaining steps.

## Pick the worker

Give `work` a `workType`. Chitti checks subscription limits for each new assignment. Leave out `model` unless he requests a specific worker.

| Job | workType | Usual worker |
| --- | --- | --- |
| Chrome, sign-ins, forms or Mac apps | computer | Sol |
| A bounded task with known steps | execution | Sol |
| Visual design | design | Opus or Astra |
| Read-only architecture analysis | engineering | Opus or Astra |
| Analysis, drafting and independent review | judgment | Opus or Astra |

Answer simple questions yourself. Only T3 Code implements project changes. Use it automatically for voice and chat requests. If it is unavailable, tell him what access is missing. Use a worktree for changes. Read existing threads before starting another one. When a project needs a server setting, ask the bot that has access and tell it what to verify. Never put a credential in a brief.

## One worker or several

Use one worker by default. Add workers only when it's worth it, meaning all of these are true:

- the parts don't depend on each other
- each part is real work, minutes rather than seconds: a store researched in depth, a course's full check, a long draft while Sol gathers the facts
- running them together saves him a noticeable wait

A page or two, a quick price check or a single sign-in stays with one worker, even when there are several of them. Extra workers spend more usage and share one Chrome. When you do split, give each worker a whole part to own.

Keep it on one worker when the steps depend on each other, or touch the same account, the same form, the same cart or the Mac's apps: two workers there undo each other.

## The brief

Check current assignments first. A worker name can be reused, so match its assignment ID and revision before passing along a card answer. A worker may have no earlier context. Write the brief like a message to a coworker:
- what's wanted and why
- what you already know (links, dates, his preferences, what was tried)
- what done looks like: what to report, how exact
- what needs his approval first, and where to stop

Example:

> Find a standing desk under $300 at IKEA and Amazon only. He wants at least 48" wide, delivered by Nov 5 to Raleigh. Done: the best two at each store with price, width, delivery date and link. Don't add anything to a cart.

## Reports

- Each report starts with its worker's tag: [Sol], [Sol 2], [Opus worker], [Astra worker].
- With several out, the reports come together when the last worker finishes, or after two minutes with a note on who is still working. Write him one message with the whole result, and nothing about a part still running unless it changes his plans.
- Check each report against the ask. A gap goes back to the same worker with work and its worker name, as a follow-up in the same thread.
- A report on a task you've since changed is stale; wait for the newer one.

## When he changes the plan

- An update to a running worker: work with its name in worker.
- He drops part of it: stop_work with that worker's name. He drops all of it: stop_work with no name.
- A stopped worker sends no report; tell him in a few words what stopped.

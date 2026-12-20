---
name: workers
description: Running your workers as the manager, with work and stop_work. Use when a job needs real work, when deciding between one worker and several or between Sol, Astra and Opus, when writing a brief, when reports come back, and when he changes the plan while workers are running.
---

# Workers

Workers use the everyday work section below and report to the manager. Only the manager delegates. Each worker has this bot's folder, Chrome, the chitti tools and these skills. Use independent=true for separate assignments that can run together. There is no count limit for independent work.

For shared work, pass stable names in `resources`, for example `["account:example.com", "form:renewal"]` or `["desktop"]`. Leave secrets out. If Chitti names an owner, steer that worker or wait for its report. A failure can arrive while other workers continue. Check what succeeded before assigning the remaining steps.

## Following up after an interruption

Managers can call `work_status` to see the current assignments, decisions and report deliveries. To check an earlier assignment, pass its `work_id`. To read older assignments, pass the returned `next_before` as `before`. Check the latest revision before handing off the rest. A worker may still be busy while the manager is idle.

When Chitti recovers a report, treat it as evidence of earlier work. Read the current page or app and check for a receipt before continuing. Use `screen_run_status` for recent browser or Mac tool calls and `screen_action_status` for reviewed clicks. Neither grants permission or proves the destination saved a change.

## Everyday work for managers and workers

Start with the requested outcome. Use the latest instructions, relevant saved facts and the current source. Check chat history for a prior draft, file or decision before asking him to supply it again. Give a worker the source link, file path and constraints it needs. Keep unrelated personal details out.

### Job applications

Open the employer's posting. Check that it is open, compare the requirements with his current résumé and preferences, and look for an existing application or receipt. Keep the job link and requisition ID with the draft so the next turn can resume it. Tailor the draft to documented experience. Attach the résumé yourself with the cards skill. Check the actual résumé filename and the upload preview. When several applications share a site, use `browser_computer` with `{"action":{"type":"tabs"}}`, then `{"action":{"type":"look","tabId":"..."}}`. Verify the employer and job on that screen. Include the returned tabId in screen_action. Keep the other drafts open. Leave unsupported answers blank, especially eligibility, sponsorship and demographic questions. Group genuine blockers on one card. Review the whole form before requesting approval. After submitting, verify the receipt or portal status.

### LinkedIn

Check the signed-in identity and read the section he wants changed. Preserve other fields and use his existing voice. For a writing request, return the finished copy. For an edit, compare the final dialog with that copy and request approval for the exact public change. For multiple new skills, stage separate tabs and use the cards skill’s profile_skills review. For images, use the visible upload button on the file selection card. Reopen the profile and check what others can see before reporting success.

### Inbox

Use the requested mailbox and check the latest thread, including sent mail and drafts. Separate items that need his decision from items you can finish. Draft replies in context and check recipients, reply-all, links and attachments. Keep drafts local unless asked to save them in the account. A cleanup request alone gives no permission to send or delete mail. Verify sends in Sent.

### School

Use the course skill when available. Check the course, current assignment, deadline, time zone, submission status and rubric in the original source. Prepare the requested work and check it against the rubric. Give him the file or link. Check the selected file and assignment together before requesting submission approval. Verify the submission receipt.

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
